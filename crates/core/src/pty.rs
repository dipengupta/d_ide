//! Pseudo-terminals running the user's login shell, with batched output and
//! flow control so a noisy process cannot flood the UI.

use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

use anyhow::{Context, Result};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};

/// Most output held back while the UI is busy. Past this we stop reading,
/// which makes the process itself wait, as a real terminal would.
const MAX_BUFFER: usize = 256 * 1024;

/// Batches the UI may have received but not yet drawn. Handing a batch over
/// returns at once, so without this limit every few bytes a process prints
/// would become a message of their own and swamp the webview.
const MAX_UNDRAWN: usize = 4;

/// Largest batch, small enough for the UI to stay responsive between two.
const MAX_BATCH: usize = 64 * 1024;

pub struct PtyOptions {
    pub cwd: PathBuf,
    /// Usually [`default_shell`].
    pub shell: String,
    /// Run through the login shell; `None` gives an interactive shell.
    pub command: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Default)]
struct FlowState {
    buffer: Vec<u8>,
    undrawn: usize,
    eof: bool,
    drained: bool,
    closed: bool,
}

#[derive(Default)]
struct Flow {
    state: Mutex<FlowState>,
    changed: Condvar,
}

pub struct Pty {
    input: Sender<Vec<u8>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    flow: Arc<Flow>,
    process: Option<u32>,
    /// Started for one command, such as an agent, and not as a shell.
    single: bool,
    exited: Arc<AtomicBool>,
}

pub fn default_shell() -> String {
    std::env::var("SHELL")
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "/bin/sh".into())
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.max(2),
        rows: rows.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl Pty {
    /// `on_output` gets batches of raw bytes; each must be acknowledged with
    /// [`Pty::ack`] once drawn. `on_exit` runs once, after the last output.
    pub fn spawn(
        opts: PtyOptions,
        on_output: impl Fn(Vec<u8>) + Send + 'static,
        on_exit: impl FnOnce(u32) + Send + 'static,
    ) -> Result<Pty> {
        let pair = native_pty_system().openpty(size(opts.cols, opts.rows))?;

        // A login + interactive shell, so PATH, aliases and version managers
        // load even when the app was opened from the Dock or a launcher.
        let mut cmd = CommandBuilder::new(&opts.shell);
        cmd.args(["-l", "-i"]);
        if let Some(command) = &opts.command {
            cmd.args(["-c", command]);
        }
        cmd.cwd(&opts.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("TERM_PROGRAM", "d_ide");
        // If d_ide was itself started inside an agent or another terminal,
        // don't let the new session believe it is nested in it.
        for (key, _) in std::env::vars() {
            if key == "CLAUDECODE" || key.starts_with("CLAUDE_CODE_") || key == "NO_COLOR" {
                cmd.env_remove(key);
            }
        }

        let mut child = pair
            .slave
            .spawn_command(cmd)
            .with_context(|| format!("could not start a shell in {}", opts.cwd.display()))?;
        drop(pair.slave);

        let killer = child.clone_killer();
        let process = child.process_id();
        let exited = Arc::new(AtomicBool::new(false));
        let mut reader = pair.master.try_clone_reader()?;
        let mut writer = pair.master.take_writer()?;
        let flow = Arc::new(Flow::default());

        // Input has its own thread: a write blocks when the process is not
        // reading, and that must never hold up the UI or reorder keystrokes.
        let (input, input_rx) = mpsc::channel::<Vec<u8>>();
        thread::spawn(move || {
            for data in input_rx {
                if writer
                    .write_all(&data)
                    .and_then(|_| writer.flush())
                    .is_err()
                {
                    break;
                }
            }
        });

        let f = flow.clone();
        thread::spawn(move || {
            let mut chunk = [0u8; 16 * 1024];
            loop {
                let n = match reader.read(&mut chunk) {
                    Ok(0) => break,
                    Ok(n) => n,
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break, // Linux reports EIO when the last process exits
                };
                let mut s = f.state.lock().unwrap();
                while !s.closed && s.buffer.len() >= MAX_BUFFER {
                    s = f.changed.wait(s).unwrap();
                }
                if !s.closed {
                    s.buffer.extend_from_slice(&chunk[..n]);
                    f.changed.notify_all();
                }
            }
            f.state.lock().unwrap().eof = true;
            f.changed.notify_all();
        });

        // Output goes out at once while the UI keeps up. When it falls behind,
        // output gathers in the buffer and leaves as fewer, larger batches.
        let f = flow.clone();
        thread::spawn(move || loop {
            let batch = {
                let mut s = f.state.lock().unwrap();
                while !s.closed && (s.undrawn >= MAX_UNDRAWN || (s.buffer.is_empty() && !s.eof)) {
                    s = f.changed.wait(s).unwrap();
                }
                if s.buffer.is_empty() || s.closed {
                    s.drained = true;
                    f.changed.notify_all();
                    return;
                }
                s.undrawn += 1;
                let size = s.buffer.len().min(MAX_BATCH);
                let rest = s.buffer.split_off(size);
                let batch = std::mem::replace(&mut s.buffer, rest);
                f.changed.notify_all(); // there is room to read again
                batch
            };
            on_output(batch);
        });

        let f = flow.clone();
        let ended = exited.clone();
        thread::spawn(move || {
            let code = child.wait().map(|s| s.exit_code()).unwrap_or(1);
            ended.store(true, Ordering::SeqCst);
            // A background process may keep the terminal open after the shell
            // has gone, so wait for remaining output only briefly.
            let s = f.state.lock().unwrap();
            let _unused = f
                .changed
                .wait_timeout_while(s, Duration::from_millis(500), |s| !s.drained)
                .unwrap();
            drop(_unused);
            on_exit(code);
        });

        Ok(Pty {
            input,
            master: Mutex::new(pair.master),
            killer: Mutex::new(killer),
            flow,
            process,
            single: opts.command.is_some(),
            exited,
        })
    }

    pub fn write(&self, data: impl Into<Vec<u8>>) -> Result<()> {
        self.input
            .send(data.into())
            .context("the terminal has closed")
    }

    /// The UI has drawn one batch.
    pub fn ack(&self) {
        let mut s = self.flow.state.lock().unwrap();
        s.undrawn = s.undrawn.saturating_sub(1);
        self.flow.changed.notify_all();
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        self.master.lock().unwrap().resize(size(cols, rows))
    }

    /// Whether closing would stop something: the command it was started for,
    /// or whatever is running in the foreground of a shell.
    pub fn is_busy(&self) -> bool {
        if self.exited.load(Ordering::SeqCst) {
            return false;
        }
        let foreground = self.master.lock().unwrap().process_group_leader();
        self.single || foreground.is_some_and(|group| u32::try_from(group).ok() != self.process)
    }

    pub fn kill(&self) {
        self.flow.state.lock().unwrap().closed = true;
        self.flow.changed.notify_all();
        let _ = self.killer.lock().unwrap().kill();
    }
}

impl Drop for Pty {
    fn drop(&mut self) {
        self.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::Receiver;
    use std::time::Instant;

    struct Session {
        pty: Arc<Pty>,
        output: Receiver<Vec<u8>>,
        exit: Receiver<u32>,
    }

    fn start(command: &str) -> Session {
        let (out_tx, output) = mpsc::channel();
        let (exit_tx, exit) = mpsc::channel();
        let pty = Pty::spawn(
            PtyOptions {
                cwd: std::env::temp_dir(),
                shell: "/bin/sh".into(), // not the developer's own dotfiles
                command: Some(command.into()),
                cols: 80,
                rows: 24,
            },
            move |b| drop(out_tx.send(b)),
            move |c| {
                let _ = exit_tx.send(c);
            },
        )
        .unwrap();
        Session {
            pty: Arc::new(pty),
            output,
            exit,
        }
    }

    impl Session {
        fn read_until(&self, needle: &str) -> String {
            let end = Instant::now() + Duration::from_secs(15);
            let mut all = Vec::new();
            while let Ok(b) = self
                .output
                .recv_timeout(end.saturating_duration_since(Instant::now()))
            {
                self.pty.ack();
                let new_from = all.len().saturating_sub(needle.len());
                all.extend(b);
                if all[new_from..]
                    .windows(needle.len())
                    .any(|w| w == needle.as_bytes())
                {
                    return String::from_utf8_lossy(&all).into_owned();
                }
            }
            panic!("never saw {needle:?} in {} bytes", all.len());
        }
    }

    #[test]
    fn echoes_input_and_reports_exit_code() {
        let s = start("read line; echo \"got:$line\"; exit 7");
        s.pty.write("héllo\r").unwrap();
        s.read_until("got:héllo");
        assert_eq!(s.exit.recv_timeout(Duration::from_secs(5)).unwrap(), 7);
    }

    #[test]
    fn keeps_input_in_order() {
        let s = start("read line; echo \"got:$line\"");
        let expected: String = ('a'..='z').cycle().take(500).collect();
        for c in expected.chars() {
            s.pty.write(c.to_string()).unwrap();
        }
        s.pty.write("\r").unwrap();
        let text = s.read_until("got:").replace(['\r', '\n'], "");
        let rest = if text.contains(&format!("got:{expected}")) {
            String::new()
        } else {
            s.read_until(&expected[480..]).replace(['\r', '\n'], "")
        };
        assert!(format!("{text}{rest}").contains(&format!("got:{expected}")));
    }

    #[test]
    fn passes_on_size_changes() {
        let s = start("read x; stty size");
        s.pty.resize(132, 43).unwrap();
        s.pty.write("\r").unwrap();
        s.read_until("43 132");
    }

    #[test]
    fn offers_truecolor() {
        start("echo \"[$TERM/$COLORTERM]\"").read_until("[xterm-256color/truecolor]");
    }

    #[test]
    fn pauses_when_output_is_not_acknowledged() {
        let s = start("head -c 8000000 /dev/zero | tr '\\0' x; echo; echo finished");
        let first = s.output.recv_timeout(Duration::from_secs(10)).unwrap();
        thread::sleep(Duration::from_millis(1000));
        let held: Vec<_> = std::iter::once(first).chain(s.output.try_iter()).collect();
        assert_eq!(held.len(), MAX_UNDRAWN);
        held.iter().for_each(|_| s.pty.ack());
        s.read_until("finished");
    }

    #[test]
    fn merges_many_tiny_writes_when_the_ui_is_slow() {
        let s = start("i=0; while [ $i -lt 20000 ]; do echo $i; i=$((i+1)); done; echo finished");
        // Nothing is drawn until the process has printed everything, which is
        // as slow as a UI can be, however busy the computer is.
        s.exit.recv_timeout(Duration::from_secs(30)).unwrap();
        let (mut batches, mut all) = (0, Vec::new());
        while let Ok(batch) = s.output.recv_timeout(Duration::from_secs(10)) {
            all.extend(batch);
            batches += 1;
            s.pty.ack();
        }
        assert!(batches < 20, "{batches} batches for 20001 writes");
        // A busy macOS sometimes ends a line with \r\r\n. That looks the same.
        let text = String::from_utf8(all).unwrap().replace('\r', "");
        let expected: String = (0..20000).map(|i| format!("{i}\n")).collect();
        assert!(
            text == format!("{expected}finished\n"),
            "output lost or reordered, ending in {:?}",
            &text[text.len().saturating_sub(40)..]
        );
    }

    #[test]
    fn a_command_is_busy_until_it_ends() {
        let s = start("read line");
        assert!(s.pty.is_busy());
        s.pty.write("\r").unwrap();
        s.exit.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(!s.pty.is_busy());
    }

    #[test]
    fn a_shell_is_busy_while_something_runs_in_it() {
        let wait_until = |pty: &Pty, busy: bool| {
            let end = Instant::now() + Duration::from_secs(5);
            while pty.is_busy() != busy {
                assert!(Instant::now() < end, "still {}", !busy);
                thread::sleep(Duration::from_millis(20));
            }
        };
        let pty = Pty::spawn(
            PtyOptions {
                cwd: std::env::temp_dir(),
                shell: "/bin/sh".into(),
                command: None,
                cols: 80,
                rows: 24,
            },
            |_| {},
            |_| {},
        )
        .unwrap();
        wait_until(&pty, false);
        pty.write("cat\r").unwrap();
        wait_until(&pty, true);
        // Not Ctrl+C: that is lost if it arrives before the program has started.
        pty.write("\x04").unwrap();
        wait_until(&pty, false);
    }

    #[test]
    fn kill_ends_the_process_even_when_paused() {
        let s = start("yes");
        s.output.recv_timeout(Duration::from_secs(10)).unwrap();
        thread::sleep(Duration::from_millis(300));
        s.pty.kill();
        s.exit.recv_timeout(Duration::from_secs(5)).unwrap();
    }
}
