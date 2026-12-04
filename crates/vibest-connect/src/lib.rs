mod frame;
mod http;
mod json;

use std::collections::HashMap;
use std::env;
use std::fmt;
use std::io::{self, ErrorKind, Read, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;

use frame::{
    FRAME_PING, FRAME_PONG, FRAME_REQ_DATA, FRAME_REQ_END, FRAME_REQ_HEAD, FRAME_RES_DATA,
    FRAME_RES_END, FRAME_RES_HEAD, FRAME_RST, Frame, FrameParser, MagicStatus, PIPE_MAGIC,
    encode_frame,
};
use http::{RequestWriter, SharedStream, ValidatedRequestHead, stream_response};
use json::{decode_req_head, encode_res_head};

const STDIN_BUFFER_BYTES: usize = 16_384;
const MALFORMED_REQ_HEAD: &[u8] = b"malformed request head";

#[derive(Debug)]
pub enum ConnectError {
    AgentForbidden { session_id: String },
    ServerUnavailable(io::Error),
    IncompatiblePeerMagic,
    Io(io::Error),
}

impl fmt::Display for ConnectError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AgentForbidden { session_id } => write!(
                f,
                "Forbidden: an agent may not run vibest connect; ask the user to. This shell carries agent session {session_id}. If you are the user, run it as env -u VIBEST_SESSION_ID vibest connect, or open a terminal that was not started from an agent."
            ),
            Self::ServerUnavailable(error) => write!(f, "vibestd unavailable: {error}"),
            Self::IncompatiblePeerMagic => write!(f, "incompatible peer magic"),
            Self::Io(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for ConnectError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::ServerUnavailable(error) | Self::Io(error) => Some(error),
            Self::AgentForbidden { .. } | Self::IncompatiblePeerMagic => None,
        }
    }
}

pub fn resolve_socket_path() -> PathBuf {
    let vibest_home = match env::var_os("VIBEST_HOME") {
        Some(value) if !value.is_empty() => PathBuf::from(value),
        _ => {
            let user_home = env::var_os("HOME").unwrap_or_default();
            PathBuf::from(user_home).join(".vibest")
        }
    };
    vibest_home.join("vibest.sock")
}

fn agent_session_from_env() -> Option<String> {
    env::var("VIBEST_SESSION_ID")
        .ok()
        .filter(|value| !value.is_empty())
}

fn probe_socket(socket_path: &Path) -> Result<(), ConnectError> {
    match UnixStream::connect(socket_path) {
        Ok(stream) => {
            drop(stream);
            Ok(())
        }
        Err(error)
            if matches!(
                error.kind(),
                ErrorKind::NotFound | ErrorKind::ConnectionRefused
            ) =>
        {
            Err(ConnectError::ServerUnavailable(error))
        }
        Err(error) => Err(ConnectError::Io(error)),
    }
}

enum LoopEvent {
    StdinChunk(Vec<u8>),
    StdinEof,
    StdinError(io::Error),
    StdoutClosed,
}

enum ReqWrite {
    Data(Vec<u8>),
    End,
}

struct ActiveStream {
    token: u64,
    stream: Arc<UnixStream>,
    cancelled: Arc<AtomicBool>,
    writer: Option<mpsc::Sender<ReqWrite>>,
}

impl ActiveStream {
    fn abort(mut self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.writer.take();
        let _ = self.stream.shutdown(Shutdown::Both);
    }
}

struct StdoutState<W> {
    writer: W,
    fatal_error: Option<io::Error>,
}

struct PipeState<W> {
    stdout: Mutex<StdoutState<W>>,
    active: Mutex<HashMap<u32, ActiveStream>>,
    stopped: AtomicBool,
    events_tx: mpsc::Sender<LoopEvent>,
}

impl<W: Write> PipeState<W> {
    fn new(writer: W, events_tx: mpsc::Sender<LoopEvent>) -> Self {
        Self {
            stdout: Mutex::new(StdoutState {
                writer,
                fatal_error: None,
            }),
            active: Mutex::new(HashMap::new()),
            stopped: AtomicBool::new(false),
            events_tx,
        }
    }

    fn write_bytes(&self, bytes: &[u8]) -> bool {
        if self.stopped.load(Ordering::SeqCst) {
            return false;
        }
        let mut guard = self.stdout.lock().expect("stdout mutex poisoned");
        if self.stopped.load(Ordering::SeqCst) {
            return false;
        }
        let write_result = guard.writer.write_all(bytes).and_then(|()| {
            loop {
                match guard.writer.flush() {
                    Ok(()) => return Ok(()),
                    Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                    Err(error) => return Err(error),
                }
            }
        });

        match write_result {
            Ok(()) => true,
            Err(error) => {
                if error.kind() != ErrorKind::BrokenPipe && guard.fatal_error.is_none() {
                    guard.fatal_error = Some(error);
                }
                drop(guard);
                self.abort_all();
                false
            }
        }
    }

    fn write_frame(&self, kind: u8, stream_id: u32, payload: &[u8]) -> bool {
        let encoded = encode_frame(kind, stream_id, payload);
        self.write_bytes(&encoded)
    }

    fn is_stopped(&self) -> bool {
        self.stopped.load(Ordering::SeqCst)
    }

    fn register_stream(&self, stream_id: u32, entry: ActiveStream) {
        let replaced = {
            let mut active = self.active.lock().expect("active mutex poisoned");
            if self.stopped.load(Ordering::SeqCst) {
                Some(entry)
            } else {
                active.insert(stream_id, entry)
            }
        };
        if let Some(previous) = replaced {
            previous.abort();
        }
    }

    fn send_req_data(&self, stream_id: u32, payload: Vec<u8>) {
        let active = self.active.lock().expect("active mutex poisoned");
        if let Some(tx) = active
            .get(&stream_id)
            .and_then(|entry| entry.writer.as_ref())
        {
            let _ = tx.send(ReqWrite::Data(payload));
        }
    }

    fn end_req_stream(&self, stream_id: u32) {
        let writer = {
            let mut active = self.active.lock().expect("active mutex poisoned");
            active
                .get_mut(&stream_id)
                .and_then(|entry| entry.writer.take())
        };
        if let Some(tx) = writer {
            let _ = tx.send(ReqWrite::End);
        }
    }

    fn cancel_stream(&self, stream_id: u32) {
        let removed = {
            let mut active = self.active.lock().expect("active mutex poisoned");
            active.remove(&stream_id)
        };
        if let Some(entry) = removed {
            entry.abort();
        }
    }

    fn unregister_stream(&self, stream_id: u32, token: u64) {
        let removed = {
            let mut active = self.active.lock().expect("active mutex poisoned");
            if active
                .get(&stream_id)
                .is_some_and(|entry| entry.token == token)
            {
                active.remove(&stream_id)
            } else {
                None
            }
        };
        if let Some(entry) = removed {
            entry.abort();
        }
    }

    fn abort_all(&self) {
        let already_stopped = {
            let _guard = self.stdout.lock().expect("stdout mutex poisoned");
            self.stopped.swap(true, Ordering::SeqCst)
        };
        if !already_stopped {
            let _ = self.events_tx.send(LoopEvent::StdoutClosed);
        }
        let entries: Vec<ActiveStream> = {
            let mut active = self.active.lock().expect("active mutex poisoned");
            active.drain().map(|(_, entry)| entry).collect()
        };
        for entry in entries {
            entry.abort();
        }
    }

    fn take_fatal_error(&self) -> Option<io::Error> {
        self.stdout
            .lock()
            .expect("stdout mutex poisoned")
            .fatal_error
            .take()
    }
}

fn spawn_request_writer<'scope>(
    scope: &'scope thread::Scope<'scope, '_>,
    stream: SharedStream,
    head: ValidatedRequestHead,
    rx: mpsc::Receiver<ReqWrite>,
    cancelled: Arc<AtomicBool>,
) {
    scope.spawn(move || {
        let mut writer = RequestWriter::new(stream, head);
        while let Ok(message) = rx.recv() {
            if cancelled.load(Ordering::SeqCst) {
                return;
            }
            match message {
                ReqWrite::Data(chunk) => writer.write_data(&chunk),
                ReqWrite::End => {
                    writer.finish();
                    return;
                }
            }
        }
    });
}

fn spawn_response_reader<'scope, W: Write + Send>(
    scope: &'scope thread::Scope<'scope, '_>,
    state: &'scope PipeState<W>,
    stream_id: u32,
    token: u64,
    read_stream: SharedStream,
    is_head_request: bool,
    cancelled: Arc<AtomicBool>,
) {
    scope.spawn(move || {
        let result = stream_response(
            read_stream,
            is_head_request,
            &cancelled,
            |status, headers| {
                if cancelled.load(Ordering::SeqCst) {
                    return false;
                }
                let payload = encode_res_head(status, headers);
                state.write_frame(FRAME_RES_HEAD, stream_id, &payload)
            },
            |chunk| {
                if cancelled.load(Ordering::SeqCst) {
                    return false;
                }
                state.write_frame(FRAME_RES_DATA, stream_id, chunk)
            },
            || {
                if !cancelled.load(Ordering::SeqCst) {
                    let _ = state.write_frame(FRAME_RES_END, stream_id, &[]);
                }
            },
        );

        if let Err(message) = result
            && !cancelled.load(Ordering::SeqCst)
            && !state.is_stopped()
        {
            let _ = state.write_frame(FRAME_RST, stream_id, message.as_bytes());
        }

        state.unregister_stream(stream_id, token);
    });
}

fn spawn_stdin_reader<R: Read + Send + 'static>(mut stdin: R, events_tx: mpsc::Sender<LoopEvent>) {
    thread::spawn(move || {
        let mut buffer = [0u8; STDIN_BUFFER_BYTES];
        loop {
            match stdin.read(&mut buffer) {
                Ok(0) => {
                    let _ = events_tx.send(LoopEvent::StdinEof);
                    return;
                }
                Ok(count) => {
                    if events_tx
                        .send(LoopEvent::StdinChunk(buffer[..count].to_vec()))
                        .is_err()
                    {
                        return;
                    }
                }
                Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                Err(error) => {
                    let _ = events_tx.send(LoopEvent::StdinError(error));
                    return;
                }
            }
        }
    });
}

fn handle_frame<'scope, W: Write + Send>(
    frame: Frame,
    socket_path: &Path,
    scope: &'scope thread::Scope<'scope, '_>,
    state: &'scope PipeState<W>,
    next_token: &mut u64,
) {
    match frame.kind {
        FRAME_PING => {
            let _ = state.write_frame(FRAME_PONG, 0, &[]);
        }
        FRAME_PONG => {}
        FRAME_REQ_HEAD => {
            let Some(head) = decode_req_head(&frame.payload).and_then(ValidatedRequestHead::parse)
            else {
                let _ = state.write_frame(FRAME_RST, frame.stream_id, MALFORMED_REQ_HEAD);
                return;
            };

            let stream = match UnixStream::connect(socket_path) {
                Ok(stream) => Arc::new(stream),
                Err(error) => {
                    let msg = error.to_string();
                    let _ = state.write_frame(FRAME_RST, frame.stream_id, msg.as_bytes());
                    return;
                }
            };

            let is_head_request = head.is_head_request();
            let token = *next_token;
            *next_token = next_token.wrapping_add(1);
            let cancelled = Arc::new(AtomicBool::new(false));
            let (req_tx, req_rx) = mpsc::channel();

            state.register_stream(
                frame.stream_id,
                ActiveStream {
                    token,
                    stream: Arc::clone(&stream),
                    cancelled: Arc::clone(&cancelled),
                    writer: Some(req_tx),
                },
            );

            spawn_request_writer(
                scope,
                SharedStream(Arc::clone(&stream)),
                head,
                req_rx,
                Arc::clone(&cancelled),
            );
            spawn_response_reader(
                scope,
                state,
                frame.stream_id,
                token,
                SharedStream(stream),
                is_head_request,
                cancelled,
            );
        }
        FRAME_REQ_DATA => {
            state.send_req_data(frame.stream_id, frame.payload);
        }
        FRAME_REQ_END => {
            state.end_req_stream(frame.stream_id);
        }
        FRAME_RST => {
            state.cancel_stream(frame.stream_id);
        }
        _ => {}
    }
}

pub fn serve_pipe<R, W>(socket_path: &Path, stdin: R, stdout: W) -> Result<(), ConnectError>
where
    R: Read + Send + 'static,
    W: Write + Send,
{
    probe_socket(socket_path)?;

    let (events_tx, events_rx) = mpsc::channel();
    let state = PipeState::new(stdout, events_tx.clone());
    if !state.write_bytes(PIPE_MAGIC) {
        return match state.take_fatal_error() {
            Some(error) => Err(ConnectError::Io(error)),
            None => Ok(()),
        };
    }

    spawn_stdin_reader(stdin, events_tx);

    let mut outcome: Result<(), ConnectError> = Ok(());

    thread::scope(|scope| {
        let mut parser = FrameParser::new();
        let mut next_token: u64 = 1;

        while let Ok(event) = events_rx.recv() {
            if state.is_stopped() {
                break;
            }
            match event {
                LoopEvent::StdoutClosed | LoopEvent::StdinEof => break,
                LoopEvent::StdinError(error) => {
                    outcome = Err(ConnectError::Io(error));
                    break;
                }
                LoopEvent::StdinChunk(chunk) => {
                    let parsed = parser.push(&chunk);
                    if parsed.magic == MagicStatus::Mismatch {
                        outcome = Err(ConnectError::IncompatiblePeerMagic);
                        break;
                    }
                    for frame in parsed.frames {
                        if state.is_stopped() {
                            break;
                        }
                        handle_frame(frame, socket_path, scope, &state, &mut next_token);
                    }
                }
            }
        }

        state.abort_all();
    });

    if outcome.is_ok()
        && let Some(error) = state.take_fatal_error()
    {
        return Err(ConnectError::Io(error));
    }

    outcome
}

pub fn run_from_stdio() -> Result<(), ConnectError> {
    if let Some(session_id) = agent_session_from_env() {
        return Err(ConnectError::AgentForbidden { session_id });
    }
    let socket_path = resolve_socket_path();
    serve_pipe(&socket_path, io::stdin(), io::stdout())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn early_upstream_close_releases_writer_thread_and_stream_without_req_end() {
        let (client_stream, server_stream) = UnixStream::pair().expect("pair");
        let stream = Arc::new(client_stream);
        let weak = Arc::downgrade(&stream);
        let (events_tx, _events_rx) = mpsc::channel();
        let state = PipeState::new(Vec::new(), events_tx);
        let cancelled = Arc::new(AtomicBool::new(false));
        let (req_tx, req_rx) = mpsc::channel();

        let head = decode_req_head(br#"{"method":"POST","path":"/early","headers":[]}"#)
            .and_then(ValidatedRequestHead::parse)
            .expect("valid head");

        state.register_stream(
            1,
            ActiveStream {
                token: 1,
                stream: Arc::clone(&stream),
                cancelled: Arc::clone(&cancelled),
                writer: Some(req_tx),
            },
        );

        thread::scope(|scope| {
            spawn_request_writer(
                scope,
                SharedStream(Arc::clone(&stream)),
                head,
                req_rx,
                Arc::clone(&cancelled),
            );
            spawn_response_reader(scope, &state, 1, 1, SharedStream(stream), false, cancelled);

            drop(server_stream);

            let deadline = Instant::now() + Duration::from_secs(2);
            while weak.strong_count() > 0 && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(5));
            }
            assert_eq!(weak.strong_count(), 0);
            assert!(state.active.lock().expect("active").is_empty());
        });
    }
}
