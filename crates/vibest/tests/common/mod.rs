use std::collections::BTreeMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

const BIN: &str = env!("CARGO_BIN_EXE_vibest");

pub struct CapturedRequest {
    pub method: String,
    pub route: String,
    pub headers: BTreeMap<String, String>,
    pub body: String,
}

pub struct Harness {
    pub dir: PathBuf,
    pub stub: PathBuf,
    pub sentinel: PathBuf,
}

impl Harness {
    pub fn new(prefix: &str, label: &str, passthrough: bool) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!(
            "/tmp/vb-{prefix}-{}-{label}-{id}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        let stub = dir.join("stub-cli");
        let sentinel = dir.join("cli-invoked");
        let script = if passthrough {
            "#!/bin/sh\nprintf 'ARGC:%s\\n' \"$#\"\nfor a in \"$@\"; do printf 'ARG:%s\\n' \"$a\"; done\n"
                .to_string()
        } else {
            format!("#!/bin/sh\ntouch '{}'\nexit 99\n", sentinel.display())
        };
        write_executable(&stub, &script);
        Self {
            dir,
            stub,
            sentinel,
        }
    }

    pub fn cmd(&self) -> Command {
        let mut cmd = Command::new(BIN);
        cmd.current_dir(&self.dir)
            .env("VIBEST_HOME", &self.dir)
            .env("VIBEST_CLI_EXEC", &self.stub)
            .env_remove("VIBEST_SESSION_ID")
            .env_remove("VIBEST_PROJECT_ID")
            .env_remove("VIBEST_HARNESS")
            .env_remove("VIBEST_RUNTIME")
            .env_remove("VIBEST_PROCESS");
        cmd
    }

    pub fn spawn_server(
        &self,
        status: &'static str,
        body: &'static str,
    ) -> thread::JoinHandle<CapturedRequest> {
        let sock = self.dir.join("vibest.sock");
        let _ = fs::remove_file(&sock);
        let listener = UnixListener::bind(&sock).expect("bind mock daemon socket");
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept connection");
            let req = read_http_request(&mut stream);
            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(resp.as_bytes()).expect("write response");
            req
        })
    }

    pub fn mock(
        &self,
        args: &[&str],
        status: &'static str,
        body: &'static str,
    ) -> (Output, CapturedRequest) {
        let server = self.spawn_server(status, body);
        let out = self.cmd().args(args).output().expect("run vibest");
        (out, server.join().expect("join server"))
    }

    pub fn assert_passthrough(&self, argv: &[&str]) {
        let out = self.cmd().args(argv).output().expect("run passthrough");
        assert!(out.status.success(), "{argv:?} failed: {out:?}");
        let stdout = String::from_utf8_lossy(&out.stdout);
        let lines: Vec<&str> = stdout.lines().collect();
        assert_eq!(lines[0], format!("ARGC:{}", argv.len()));
        for (idx, expected) in argv.iter().enumerate() {
            assert_eq!(lines[1 + idx], format!("ARG:{expected}"));
        }
    }
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn write_executable(path: &Path, content: &str) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).expect("create parent dirs");
    }
    fs::write(path, content).expect("write script");
    let mut perms = fs::metadata(path).expect("stat script").permissions();
    perms.set_mode(0o755);
    fs::set_permissions(path, perms).expect("chmod script");
}

pub fn read_http_request(stream: &mut UnixStream) -> CapturedRequest {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    reader.read_line(&mut request_line).expect("request line");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let route = parts.next().unwrap_or("").to_string();

    let mut headers = BTreeMap::new();
    let mut content_length = 0usize;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).expect("header line");
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((key, value)) = trimmed.split_once(':') {
            let lower = key.trim().to_ascii_lowercase();
            let val = value.trim().to_string();
            if lower == "content-length" {
                content_length = val.parse().unwrap_or(0);
            }
            headers.insert(lower, val);
        }
    }

    let mut raw_body = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut raw_body).expect("read request body");
    }
    CapturedRequest {
        method,
        route,
        headers,
        body: String::from_utf8(raw_body).expect("utf8 body"),
    }
}
