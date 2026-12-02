use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixListener;
use tokio::task::JoinHandle;
use vibest::ask::{self, Ui};
use vibest::commands::onboard::OnboardEnv;
use vibest_api::{CallerHeaders, Client};

pub const BIN: &str = env!("CARGO_BIN_EXE_vibest");

pub struct TempDir(pub PathBuf);

impl TempDir {
    pub fn new(label: &str) -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = PathBuf::from(format!("/tmp/vb-52b-{}-{label}-{id}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub struct MockUi {
    interactive: bool,
    input: Cursor<Vec<u8>>,
    prompts: Vec<u8>,
    pub stdout: Vec<String>,
    pub stderr: Vec<String>,
}

impl MockUi {
    pub fn new(interactive: bool, input: &str) -> Self {
        Self {
            interactive,
            input: Cursor::new(input.as_bytes().to_vec()),
            prompts: Vec::new(),
            stdout: Vec::new(),
            stderr: Vec::new(),
        }
    }
}

impl Ui for MockUi {
    fn is_interactive(&self) -> bool {
        self.interactive
    }

    fn ask_choice(&mut self, prompt: &str, choices: &[String]) -> Option<usize> {
        ask::ask_choice_with(prompt, choices, &mut self.input, &mut self.prompts)
    }

    fn ask_confirm(&mut self, prompt: &str, default_yes: bool) -> bool {
        ask::ask_confirm_with(prompt, default_yes, &mut self.input, &mut self.prompts)
    }

    fn write_stdout(&mut self, line: &str) {
        self.stdout.push(line.to_string());
    }

    fn write_stderr(&mut self, line: &str) {
        self.stderr.push(line.to_string());
    }
}

pub type Handler = Arc<dyn Fn(&str, &str, &[u8]) -> (u16, String) + Send + Sync>;

pub struct MockDaemon {
    pub socket: PathBuf,
    task: JoinHandle<()>,
}

impl Drop for MockDaemon {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl MockDaemon {
    pub async fn start(dir: &Path, handler: Handler) -> Self {
        let socket = dir.join("vibest.sock");
        let _ = fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket).expect("bind mock daemon");
        let task = tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let handler = Arc::clone(&handler);
                tokio::spawn(async move {
                    let mut reader = BufReader::new(stream);
                    let mut request_line = String::new();
                    if reader.read_line(&mut request_line).await.unwrap_or(0) == 0 {
                        return;
                    }
                    let mut parts = request_line.split_whitespace();
                    let method = parts.next().unwrap_or("GET").to_string();
                    let target = parts.next().unwrap_or("/").to_string();
                    let mut content_length = 0usize;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).await.unwrap_or(0) == 0 {
                            return;
                        }
                        let trimmed = line.trim_end_matches(['\r', '\n']);
                        if trimmed.is_empty() {
                            break;
                        }
                        if let Some((key, val)) = trimmed.split_once(':')
                            && key.eq_ignore_ascii_case("content-length")
                        {
                            content_length = val.trim().parse().unwrap_or(0);
                        }
                    }
                    let mut body = vec![0u8; content_length];
                    if content_length > 0 && reader.read_exact(&mut body).await.is_err() {
                        return;
                    }
                    let (status, payload) = handler(&method, &target, &body);
                    let reason = match status {
                        200 => "OK",
                        204 => "No Content",
                        404 => "Not Found",
                        _ => "Error",
                    };
                    let response = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                        payload.len()
                    );
                    let mut stream = reader.into_inner();
                    let _ = stream.write_all(response.as_bytes()).await;
                    let _ = stream.shutdown().await;
                });
            }
        });
        Self { socket, task }
    }

    pub fn client(&self) -> Client {
        Client::unix_with_headers(&self.socket, CallerHeaders::cli("/tmp/repo")).expect("client")
    }
}

pub fn env_in(dir: &Path, releases_url: &str) -> OnboardEnv {
    OnboardEnv {
        home: dir.join(".vibest"),
        path_env: Some("/usr/bin:/bin".to_string()),
        bin_dir: dir.join(".local/bin"),
        hc_version: "0.1.22".to_string(),
        releases_url: releases_url.to_string(),
    }
}
