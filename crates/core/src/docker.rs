//! Reads compose projects through the installed `docker`, so the user's own
//! version and active context apply. Only looks: nothing here changes anything.
//!
//! `docker compose config` prints every environment value. Those, and commands,
//! which often carry passwords, must not leave this file.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use ignore::WalkBuilder;
use serde::Serialize;
use serde_json::Value;

/// A context on another machine may never answer.
const PATIENCE: Duration = Duration::from_secs(20);

/// How deep to look for compose files.
const MAX_DEPTH: usize = 4;

/// The names `docker compose` looks for, in its order.
const DEFAULT: [&str; 4] = [
    "compose.yaml",
    "compose.yml",
    "docker-compose.yml",
    "docker-compose.yaml",
];
const OVERRIDE: [&str; 4] = [
    "compose.override.yml",
    "compose.override.yaml",
    "docker-compose.override.yml",
    "docker-compose.override.yaml",
];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub name: String,
    /// The files it was read from, relative to the open project.
    pub files: Vec<String>,
    pub services: Vec<Service>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    pub name: String,
    pub image: Option<String>,
    /// The folder it is built from.
    pub build: Option<String>,
    pub about: Option<String>,
    /// `about` was worked out here and not written by the project's author.
    pub guessed: bool,
    pub ports: Vec<Port>,
    pub needs: Vec<Need>,
    pub networks: Vec<String>,
    /// Set when it uses the host's or another container's network.
    pub network_mode: Option<String>,
    pub mounts: Vec<Mount>,
    /// Names only.
    pub environment: Vec<String>,
    /// It only starts when one of these is asked for.
    pub profiles: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Port {
    /// Missing when Docker picks one.
    pub published: Option<String>,
    pub target: String,
    pub protocol: String,
    /// Set when only reachable through this address.
    pub address: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Need {
    pub service: String,
    /// It waits for more than the other one having started.
    pub until: Option<&'static str>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mount {
    /// A named volume, which other services may share, and not a folder.
    pub volume: bool,
    pub source: Option<String>,
    pub target: String,
    pub read_only: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Container {
    pub service: String,
    pub name: String,
    /// `running`, `exited`, `paused`, `restarting`, `created` or `dead`.
    pub state: String,
    /// In Docker's words, for example "Up 2 hours (healthy)".
    pub status: String,
}

/// Compose files in the project that git does not ignore, nearest first.
pub fn find(root: &Path) -> Vec<String> {
    let mut found: Vec<PathBuf> = WalkBuilder::new(root)
        .hidden(false)
        .require_git(false)
        .max_depth(Some(MAX_DEPTH))
        .filter_entry(|e| e.file_name() != ".git" && e.file_name() != "node_modules")
        .build()
        .flatten()
        .filter(|e| e.file_type().is_some_and(|t| t.is_file()))
        .filter(|e| is_compose(&e.file_name().to_string_lossy()))
        .filter_map(|e| Some(e.path().strip_prefix(root).ok()?.to_path_buf()))
        .collect();
    let rank = |p: &Path| {
        let name = p.file_name().unwrap_or_default().to_string_lossy();
        let standard = DEFAULT.iter().position(|d| *d == name);
        standard.unwrap_or(DEFAULT.len())
    };
    found.sort_by_key(|p| (p.components().count(), rank(p), p.clone()));
    found
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// Override files only make sense together with the file they change.
fn is_compose(name: &str) -> bool {
    let stem = name
        .strip_suffix(".yml")
        .or_else(|| name.strip_suffix(".yaml"));
    stem.map(|s| s.strip_prefix("docker-").unwrap_or(s))
        .and_then(|s| s.strip_prefix("compose"))
        .is_some_and(|rest| rest.is_empty() || rest.starts_with(['.', '-', '_']))
        && !OVERRIDE.contains(&name)
}

pub fn load(root: &Path, file: &str) -> Result<Project> {
    let path = crate::files::resolve(root, file)?;
    let dir = path.parent().unwrap_or(root);
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let existing = |names: &[&str]| names.iter().map(|n| dir.join(n)).find(|p| p.is_file());

    let mut attempts = Vec::new();
    if DEFAULT.contains(&&*name) {
        // What plain `docker compose up` does.
        attempts.push([Some(path.clone()), existing(&OVERRIDE)]);
    } else {
        attempts.push([Some(path.clone()), None]);
        // compose.prod.yaml and the like are often only changes to the main file.
        if let Some(main) = existing(&DEFAULT) {
            attempts.push([Some(main), Some(path.clone())]);
        }
    }
    let mut first_error = None;
    for files in attempts {
        let files: Vec<PathBuf> = files.into_iter().flatten().collect();
        match config(dir, &files) {
            Ok(config) => {
                let mut project = parse(&config, root)?;
                project.files = files.iter().map(|f| shorten(f, root)).collect();
                return Ok(project);
            }
            Err(e) => first_error = first_error.or(Some(e)),
        }
    }
    Err(first_error.expect("there is always one attempt"))
}

fn config(dir: &Path, files: &[PathBuf]) -> Result<Value> {
    let run = |extra: &[&str]| {
        let mut args: Vec<OsString> = vec!["compose".into()];
        for file in files {
            args.extend(["-f".into(), file.into()]);
        }
        args.extend(["--profile", "*", "config", "--format", "json"].map(OsString::from));
        args.extend(extra.iter().map(OsString::from));
        docker(dir, &args)
    };
    // A fresh clone often lacks its .env files. The map does not need them,
    // but older versions do not know this option, so it comes second.
    let out = run(&[]).or_else(|e| run(&["--no-env-resolution"]).map_err(|_| e))?;
    serde_json::from_slice(&out).context("docker compose gave an answer that could not be read")
}

/// Containers of a compose project, running or not.
pub fn containers(project: &str) -> Result<Vec<Container>> {
    let out = docker(
        Path::new("/"),
        &[
            "ps".into(),
            "--all".into(),
            "--no-trunc".into(),
            "--filter".into(),
            format!("label=com.docker.compose.project={project}").into(),
            "--filter".into(),
            "label=com.docker.compose.oneoff=False".into(),
            "--format".into(),
            "{{.Label \"com.docker.compose.service\"}}\t{{.Names}}\t{{.State}}\t{{.Status}}".into(),
        ],
    )?;
    Ok(parse_containers(&String::from_utf8_lossy(&out)))
}

fn parse_containers(output: &str) -> Vec<Container> {
    let read = |line: &str| {
        let mut fields = line.split('\t').map(String::from);
        Some(Container {
            service: fields.next()?,
            name: fields.next()?,
            state: fields.next()?,
            status: fields.next()?,
        })
    };
    output.lines().filter_map(read).collect()
}

/// An app opened from the Dock or a launcher does not get the shell's PATH.
fn search_path() -> OsString {
    let mut dirs: Vec<PathBuf> =
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    dirs.extend(["/usr/local/bin", "/opt/homebrew/bin"].map(PathBuf::from));
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(Path::new(&home).join(".docker/bin"));
    }
    std::env::join_paths(dirs).unwrap_or_default()
}

fn docker(dir: &Path, args: &[OsString]) -> Result<Vec<u8>> {
    let path = search_path();
    let program = std::env::split_paths(&path)
        .map(|d| d.join("docker"))
        .find(|p| p.is_file())
        .context("Docker is not installed")?;
    let mut child = Command::new(program)
        .args(args)
        .current_dir(dir)
        .env("PATH", &path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .context("could not run docker")?;
    let out = read_all(child.stdout.take());
    let err = read_all(child.stderr.take());
    let end = Instant::now() + PATIENCE;
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            bail!("Docker did not answer in {} seconds", PATIENCE.as_secs());
        }
        thread::sleep(Duration::from_millis(15));
    };
    let brief = Duration::from_secs(2);
    if !status.success() {
        let text = err.recv_timeout(brief).unwrap_or_default();
        bail!("{}", explain(&String::from_utf8_lossy(&text)));
    }
    out.recv_timeout(brief)
        .context("docker's answer was cut off")
}

fn read_all(pipe: Option<impl Read + Send + 'static>) -> mpsc::Receiver<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        if let Some(mut pipe) = pipe {
            let _ = pipe.read_to_end(&mut bytes);
        }
        let _ = tx.send(bytes);
    });
    rx
}

fn explain(error: &str) -> String {
    let lower = error.to_lowercase();
    if lower.contains("docker daemon") || lower.contains("docker api") {
        return "Docker is not running".into();
    }
    let useful: Vec<&str> = error
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.contains("level=warning"))
        .collect();
    if useful.is_empty() {
        return "docker failed without saying why".into();
    }
    useful.join("\n")
}

fn shorten(path: &Path, root: &Path) -> String {
    match path.strip_prefix(root) {
        Ok(inside) if inside.as_os_str().is_empty() => ".".into(),
        Ok(inside) => inside.to_string_lossy().into_owned(),
        Err(_) => path.to_string_lossy().into_owned(),
    }
}

fn parse(config: &Value, root: &Path) -> Result<Project> {
    let services = config["services"]
        .as_object()
        .context("this file has no services")?;
    Ok(Project {
        name: text(&config["name"]).unwrap_or_default(),
        files: Vec::new(),
        services: services
            .iter()
            .map(|(name, s)| service(name, s, root))
            .collect(),
    })
}

fn service(name: &str, s: &Value, root: &Path) -> Service {
    let image = text(&s["image"]);
    let build = text(&s["build"]["context"]).map(|c| shorten(Path::new(&c), root));
    let written = labels(&s["labels"])
        .into_iter()
        .find(|(k, v)| (k == "description" || k.ends_with(".description")) && !v.is_empty())
        .map(|(_, v)| v);
    let guessed = written.is_none();
    let about = written.or_else(|| guess(name, image.as_deref(), &words(s)));
    Service {
        name: name.into(),
        image,
        build,
        guessed: guessed && about.is_some(),
        about,
        ports: list(&s["ports"]).iter().map(port).collect(),
        needs: s["depends_on"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(service, how)| Need {
                service: service.clone(),
                until: match how["condition"].as_str() {
                    Some("service_healthy") => Some("healthy"),
                    Some("service_completed_successfully") => Some("finished"),
                    _ => None,
                },
            })
            .collect(),
        networks: keys(&s["networks"]),
        network_mode: text(&s["network_mode"]),
        mounts: list(&s["volumes"]).iter().map(|v| mount(v, root)).collect(),
        environment: keys(&s["environment"]),
        profiles: list(&s["profiles"]).iter().filter_map(text).collect(),
    }
}

fn port(p: &Value) -> Port {
    Port {
        published: text(&p["published"]).filter(|p| !p.is_empty() && p != "0"),
        target: text(&p["target"]).unwrap_or_default(),
        protocol: text(&p["protocol"]).unwrap_or_else(|| "tcp".into()),
        address: text(&p["host_ip"]).filter(|a| a != "0.0.0.0" && a != "::"),
    }
}

fn mount(v: &Value, root: &Path) -> Mount {
    let volume = v["type"] == "volume";
    let source = text(&v["source"]);
    Mount {
        volume,
        source: if volume {
            source
        } else {
            source.map(|s| shorten(Path::new(&s), root))
        },
        target: text(&v["target"]).unwrap_or_default(),
        read_only: v["read_only"] == true,
    }
}

/// Numbers are sometimes written as text, and the other way round.
fn text(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
}

fn keys(v: &Value) -> Vec<String> {
    v.as_object()
        .map(|o| o.keys().cloned().collect())
        .unwrap_or_default()
}

fn labels(v: &Value) -> BTreeMap<String, String> {
    v.as_object()
        .into_iter()
        .flatten()
        .filter_map(|(k, v)| Some((k.clone(), text(v)?)))
        .collect()
}

/// What it runs, as lower-case words without paths and quotes.
fn words(s: &Value) -> Vec<String> {
    let mut all = Vec::new();
    for part in [&s["entrypoint"], &s["command"]] {
        match part {
            Value::String(line) => all.push(line.clone()),
            other => all.extend(list(other).iter().filter_map(text)),
        }
    }
    all.join(" ")
        .split(|c: char| c.is_whitespace() || "\"';&|()".contains(c))
        .filter(|w| !w.is_empty())
        .map(|w| w.rsplit('/').next().unwrap_or(w).to_lowercase())
        .collect()
}

/// Says what a service is for in fixed phrases, so nothing from its command
/// can show up on screen.
fn guess(service: &str, image: Option<&str>, words: &[String]) -> Option<String> {
    let has = |word: &str| words.iter().any(|w| w == word);
    const COMMANDS: &[(&[&str], &str)] = &[
        (&["celery", "worker"], "Background worker (Celery)"),
        (&["celery", "beat"], "Scheduled jobs (Celery)"),
        (&["celery", "flower"], "Celery dashboard"),
        (&["sidekiq"], "Background worker (Sidekiq)"),
        (&["rq", "worker"], "Background worker (RQ)"),
        (&["queue:work"], "Background worker (Laravel)"),
        (&["pg_dump"], "Database backup"),
        (&["mysqldump"], "Database backup"),
        (&["migrate"], "Database migrations"),
        (&["alembic"], "Database migrations"),
        (&["db:migrate"], "Database migrations"),
        (&["crond"], "Scheduled jobs"),
        (&["cron"], "Scheduled jobs"),
        (&["gunicorn"], "Web server (Python)"),
        (&["uvicorn"], "Web server (Python)"),
        (&["runserver"], "Web server (Django)"),
        (&["flask", "run"], "Web server (Flask)"),
        (&["puma"], "Web server (Ruby)"),
        (&["rails", "server"], "Web server (Rails)"),
        (&["vite"], "Frontend development server"),
        (&["next", "dev"], "Frontend development server"),
        (&["storybook"], "Component gallery (Storybook)"),
        (&["worker"], "Background worker"),
        (&["scheduler"], "Scheduled jobs"),
    ];
    if let Some((_, about)) = COMMANDS.iter().find(|(all, _)| all.iter().all(|w| has(w))) {
        return Some((*about).into());
    }

    const IMAGES: &[(&[&str], &str)] = &[
        (
            &["postgres", "postgresql", "postgis"],
            "PostgreSQL database",
        ),
        (&["pgvector"], "PostgreSQL database with vectors"),
        (&["timescaledb"], "Time series database"),
        (&["mysql"], "MySQL database"),
        (&["mariadb"], "MariaDB database"),
        (&["mongo", "mongodb"], "MongoDB database"),
        (
            &["redis", "valkey", "keydb", "dragonfly"],
            "Cache and data store",
        ),
        (&["memcached"], "Cache"),
        (&["clickhouse", "clickhouse-server"], "Analytics database"),
        (&["influxdb"], "Time series database"),
        (&["neo4j"], "Graph database"),
        (&["cassandra", "scylla"], "Wide-column database"),
        (
            &["qdrant", "weaviate", "chroma", "milvus"],
            "Vector database",
        ),
        (
            &[
                "elasticsearch",
                "opensearch",
                "meilisearch",
                "typesense",
                "solr",
            ],
            "Search engine",
        ),
        (&["kibana", "opensearch-dashboards"], "Search dashboard"),
        (
            &[
                "rabbitmq",
                "nats",
                "activemq",
                "mosquitto",
                "eclipse-mosquitto",
            ],
            "Message broker",
        ),
        (&["kafka", "cp-kafka", "redpanda"], "Event stream"),
        (
            &["zookeeper", "cp-zookeeper", "etcd", "consul"],
            "Coordination service",
        ),
        (
            &["nginx", "nginx-unprivileged", "httpd", "caddy"],
            "Web server and proxy",
        ),
        (&["traefik", "haproxy", "envoy", "kong"], "Reverse proxy"),
        (&["grafana"], "Monitoring dashboards"),
        (&["prometheus"], "Metrics collection"),
        (
            &["loki", "promtail", "fluentd", "fluent-bit", "logstash"],
            "Log collection",
        ),
        (
            &["jaeger", "all-in-one", "tempo", "zipkin"],
            "Request tracing",
        ),
        (
            &["opentelemetry-collector", "opentelemetry-collector-contrib"],
            "Telemetry collection",
        ),
        (&["minio"], "File storage (S3-compatible)"),
        (&["localstack"], "Stand-in for AWS"),
        (
            &["mailhog", "mailpit", "maildev", "mailcatcher"],
            "Catches outgoing email",
        ),
        (
            &["adminer", "pgadmin4", "phpmyadmin", "mongo-express"],
            "Database admin page",
        ),
        (&["keycloak"], "Sign-in server"),
        (&["vault"], "Secret storage"),
        (&["ollama", "vllm-openai"], "Runs language models"),
        (&["temporal", "auto-setup"], "Workflow engine"),
        (&["watchtower"], "Updates containers"),
        (&["portainer", "portainer-ce"], "Docker admin page"),
        (&["cloudflared"], "Tunnel to the internet"),
        (&["wordpress"], "WordPress site"),
    ];
    let image = image.unwrap_or_default().to_lowercase();
    let name = image.rsplit('/').next().unwrap_or_default();
    let name = name.split([':', '@']).next().unwrap_or_default();
    if let Some((_, about)) = IMAGES.iter().find(|(names, _)| names.contains(&name)) {
        return Some((*about).into());
    }

    // Less certain: parts of names such as `run_worker`, in the command first.
    const PARTS: &[(&[&str], &str)] = &[
        (&["worker", "workers", "consumer"], "Background worker"),
        (&["scheduler", "cron", "beat"], "Scheduled jobs"),
        (
            &["migrate", "migrations", "migration"],
            "Database migrations",
        ),
        (&["backup", "backups"], "Backup"),
        (&["test", "tests", "e2e"], "Tests"),
    ];
    const NAMES: &[(&[&str], &str)] = &[
        (&["frontend", "web", "ui", "client"], "Web frontend"),
        (&["backend", "api", "server"], "Backend"),
        (&["proxy", "gateway"], "Proxy"),
        (&["db", "database"], "Database"),
    ];
    let find = |list: &[(&[&str], &str)], text: &str| {
        let text = text.to_lowercase();
        let parts: Vec<&str> = text.split(|c: char| !c.is_alphanumeric()).collect();
        let hit = |(names, _): &&(&[&str], &str)| names.iter().any(|n| parts.contains(n));
        list.iter().find(hit).map(|(_, about)| (*about).into())
    };
    // Options and their values say little, so only what comes before them.
    let command = words.iter().take_while(|w| !w.starts_with('-'));
    let command = command.cloned().collect::<Vec<_>>().join(" ");
    find(PARTS, &command)
        .or_else(|| find(PARTS, service))
        .or_else(|| find(NAMES, service))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// Shortened output of `docker compose config --format json`.
    const CONFIG: &str = r#"{
      "name": "shop",
      "networks": {"back": {"name": "shop_back"}, "front": {"name": "shop_front"}},
      "services": {
        "db": {
          "command": ["postgres", "-c", "password=hunter2"], "entrypoint": null,
          "environment": {"POSTGRES_PASSWORD": "hunter2"},
          "healthcheck": {"test": ["CMD", "pg_isready", "-p", "hunter2"]},
          "image": "docker.io/library/postgres:16", "networks": {"back": null},
          "volumes": [
            {"type": "volume", "source": "data", "target": "/var/lib/postgresql/data", "volume": {}},
            {"type": "bind", "source": "/code/shop/init", "target": "/init", "read_only": true},
            {"type": "bind", "source": "/etc/hosts", "target": "/etc/hosts"}
          ]
        },
        "web": {
          "build": {"context": "/code/shop/web", "args": {"TOKEN": "hunter2"}},
          "command": ["sh", "-c", "/venv/bin/gunicorn app --token hunter2"],
          "depends_on": {"db": {"condition": "service_healthy"}, "mail": {"condition": "service_started"}},
          "environment": {"SECRET": "hunter2", "EMPTY": null},
          "networks": {"back": null, "front": null},
          "ports": [
            {"target": 80, "published": "8080", "protocol": "tcp"},
            {"target": 53, "published": "53", "protocol": "udp", "host_ip": "127.0.0.1"},
            {"target": 9000, "protocol": "tcp"}
          ],
          "profiles": ["full"]
        },
        "mail": {"image": "axllent/mailpit", "labels": {"com.shop.description": "Shows test email", "token": "hunter2"}},
        "odd": {"image": "ghcr.io/shop/odd@sha256:abc", "network_mode": "host"}
      }
    }"#;

    fn project() -> Project {
        parse(
            &serde_json::from_str(CONFIG).unwrap(),
            Path::new("/code/shop"),
        )
        .unwrap()
    }

    fn get<'a>(p: &'a Project, name: &str) -> &'a Service {
        p.services.iter().find(|s| s.name == name).unwrap()
    }

    #[test]
    fn secrets_never_leave() {
        let sent = serde_json::to_string(&project()).unwrap();
        assert!(!sent.contains("hunter2"), "{sent}");
        assert_eq!(get(&project(), "web").environment, ["EMPTY", "SECRET"]);
    }

    #[test]
    fn reads_what_the_map_shows() {
        let p = project();
        let web = get(&p, "web");
        assert_eq!(p.name, "shop");
        assert_eq!(web.build.as_deref(), Some("web"));
        assert_eq!(web.networks, ["back", "front"]);
        assert_eq!(web.profiles, ["full"]);
        let needs: Vec<_> = web.needs.iter().map(|n| (&*n.service, n.until)).collect();
        assert_eq!(needs, [("db", Some("healthy")), ("mail", None)]);
        let ports: Vec<_> = web
            .ports
            .iter()
            .map(|p| {
                (
                    p.published.as_deref(),
                    &*p.target,
                    &*p.protocol,
                    p.address.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            ports,
            [
                (Some("8080"), "80", "tcp", None),
                (Some("53"), "53", "udp", Some("127.0.0.1")),
                (None, "9000", "tcp", None)
            ]
        );
        let mounts: Vec<_> = get(&p, "db")
            .mounts
            .iter()
            .map(|m| (m.volume, m.source.as_deref().unwrap(), m.read_only))
            .collect();
        assert_eq!(
            mounts,
            [
                (true, "data", false),
                (false, "init", true),
                (false, "/etc/hosts", false)
            ]
        );
        assert_eq!(get(&p, "odd").network_mode.as_deref(), Some("host"));
    }

    #[test]
    fn says_what_services_do() {
        let p = project();
        let about = |name| {
            let s = get(&p, name);
            (s.about.as_deref(), s.guessed)
        };
        assert_eq!(about("db"), (Some("PostgreSQL database"), true));
        assert_eq!(about("web"), (Some("Web server (Python)"), true));
        assert_eq!(about("mail"), (Some("Shows test email"), false));
        assert_eq!(about("odd"), (None, false));

        let guess = |service, command: &str| {
            guess(
                service,
                None,
                &words(&serde_json::json!({ "command": command })),
            )
        };
        let worker = guess("mailer", "python manage.py run_worker --queue api");
        assert_eq!(worker.as_deref(), Some("Background worker"));
        assert_eq!(
            guess("sync-scheduler", "").as_deref(),
            Some("Scheduled jobs")
        );
        assert_eq!(guess("backend", "").as_deref(), Some("Backend"));
        assert_eq!(
            guess("operator", "python manage.py copy_database check"),
            None
        );
    }

    #[test]
    fn finds_compose_files_nearest_first() {
        let d = tempfile::tempdir().unwrap();
        for f in [
            "docker-compose.yml",
            "docker-compose.prod.yml",
            "docker-compose.override.yml",
            "deploy/compose.yaml",
            "ignored/compose.yaml",
            "composer.yml",
            "docker-compose.txt",
        ] {
            fs::create_dir_all(d.path().join(f).parent().unwrap()).unwrap();
            fs::write(d.path().join(f), "").unwrap();
        }
        fs::write(d.path().join(".gitignore"), "ignored/\n").unwrap();
        assert_eq!(
            find(d.path()),
            [
                "docker-compose.yml",
                "docker-compose.prod.yml",
                "deploy/compose.yaml"
            ]
        );
    }

    #[test]
    fn reads_containers_and_errors() {
        let c = parse_containers("web\tshop-web-1\trunning\tUp 2 hours (healthy)\n\n");
        assert_eq!(c.len(), 1);
        assert_eq!((&*c[0].service, &*c[0].state), ("web", "running"));
        assert_eq!(
            explain("failed to connect to the docker API at unix:///x.sock"),
            "Docker is not running"
        );
        assert_eq!(
            explain("Cannot connect to the Docker daemon at unix:///x.sock"),
            "Docker is not running"
        );
        assert_eq!(
            explain("time=\"x\" level=warning msg=\"y\"\nservice \"a\" has no image\n"),
            "service \"a\" has no image"
        );
    }
}
