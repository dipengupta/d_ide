//! Cmd+Q, Quit in the Dock and logging out end a macOS app without closing its
//! window first, so the questions about unsaved edits and running agents would
//! never be asked.
//! macOS asks the app's delegate before quitting, but tao doesn't answer, so
//! the answer is added here.

use std::sync::atomic::{AtomicBool, Ordering};

static UNSAVED: AtomicBool = AtomicBool::new(false);

/// The interface reports whether any open file has unsaved edits.
#[tauri::command]
pub fn set_unsaved(unsaved: bool) {
    UNSAVED.store(unsaved, Ordering::SeqCst);
}

#[cfg(target_os = "macos")]
pub use macos::ask_before_quitting;

#[cfg(target_os = "macos")]
mod macos {
    use std::sync::atomic::Ordering;
    use std::sync::OnceLock;

    use anyhow::{ensure, Context};
    use objc2::ffi::class_addMethod;
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
    use tauri::{AppHandle, Manager};

    use crate::terminal::Terminals;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    /// Call once, on the main thread, after the app has started.
    pub fn ask_before_quitting(app: &AppHandle) -> anyhow::Result<()> {
        let mtm = MainThreadMarker::new().context("not on the main thread")?;
        let ns_app = NSApplication::sharedApplication(mtm);
        let delegate = ns_app.delegate().context("the app has no delegate")?;
        ensure!(APP.set(app.clone()).is_ok(), "already set up");

        let object: &AnyObject = delegate.as_ref();
        let handler: extern "C-unwind" fn(
            &AnyObject,
            Sel,
            &AnyObject,
        ) -> NSApplicationTerminateReply = should_quit;
        // SAFETY: the function matches applicationShouldTerminate:, which takes
        // an object and returns an NSUInteger ("Q@:@").
        let added = unsafe {
            class_addMethod(
                std::ptr::from_ref(object.class()).cast_mut(),
                sel!(applicationShouldTerminate:),
                std::mem::transmute::<
                    extern "C-unwind" fn(
                        &AnyObject,
                        Sel,
                        &AnyObject,
                    ) -> NSApplicationTerminateReply,
                    Imp,
                >(handler),
                c"Q@:@".as_ptr(),
            )
        };
        ensure!(added.as_bool(), "the delegate already answers");
        // Set again, in case AppKit remembers which methods it had.
        ns_app.setDelegate(Some(&delegate));
        Ok(())
    }

    extern "C-unwind" fn should_quit(
        _: &AnyObject,
        _: Sel,
        _: &AnyObject,
    ) -> NSApplicationTerminateReply {
        let window = APP.get().and_then(|app| app.get_webview_window("main"));
        match window {
            // Closing asks what to do, and the app ends with its last window.
            Some(window)
                if super::UNSAVED.load(Ordering::SeqCst)
                    || !window.state::<Terminals>().busy().is_empty() =>
            {
                let _ = window.unminimize();
                let _ = window.set_focus();
                match window.close() {
                    Ok(()) => NSApplicationTerminateReply::TerminateCancel,
                    Err(_) => NSApplicationTerminateReply::TerminateNow,
                }
            }
            _ => NSApplicationTerminateReply::TerminateNow,
        }
    }
}
