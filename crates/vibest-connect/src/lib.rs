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
use std::sync::{Arc, Mutex};
use std::thread;

use frame::{
    FRAME_PING, FRAME_PONG, FRAME_REQ_DATA, FRAME_REQ_END, FRAME_REQ_HEAD, FRAME_RES_DATA,
    FRAME_RES_END, FRAME_RES_HEAD, FRAME_RST, Frame, FrameParser, MagicStatus, PIPE_MAGIC,
    encode_frame,
};
use http::{RequestWriter, is_valid_method, is_valid_path, stream_response};
use json::{decode_req_head, encode_res_head};

const STDIN_BUFFER_BYTES: usize = 16_384;
const MALFORMED_REQ_HEAD: &[u8] = b"malformed request head";

#[derive(Debug)]
pub enum ConnectError {
    AgentForbidden { session_id: String },
    DaemonUnavailable(io::Error),
    IncompatiblePeerMagic,
    Io(io::Error),
}

impl fmt::Display for ConnectError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::AgentForbidden { session_id } => write!(
                f,
                "an agent may not run vibest connect; ask the user to. This shell carries agent session {session_id}. If you are the user, run it as env -u VIBEST_SESSION_ID vibest connect, or open a terminal that was not started from an agent."
            ),
            Self::DaemonUnavailable(error) => write!(f, "vibestd unavailable: {error}"),
            Self::IncompatiblePeerMagic => write!(f, "incompatible peer magic"),
            Self::Io(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for ConnectError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::DaemonUnavailable(error) | Self::Io(error) => Some(error),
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
            Err(ConnectError::DaemonUnavailable(error))
        }
        Err(error) => Err(ConnectError::Io(error)),
    }
}

struct CancelHandle {
    token: u64,
    stream: UnixStream,
    cancelled: Arc<AtomicBool>,
}

impl CancelHandle {
    fn abort(self) {
        self.cancelled.store(true, Ordering::SeqCst);
        let _ = self.stream.shutdown(Shutdown::Both);
    }
}

struct StdoutState<W> {
    writer: W,
    closed: bool,
    fatal_error: Option<io::Error>,
}

struct PipeState<W> {
    stdout: Mutex<StdoutState<W>>,
    active: Mutex<HashMap<u32, CancelHandle>>,
    stopped: AtomicBool,
}

impl<W: Write> PipeState<W> {
    fn new(writer: W) -> Self {
        Self {
            stdout: Mutex::new(StdoutState {
                writer,
                closed: false,
                fatal_error: None,
            }),
            active: Mutex::new(HashMap::new()),
            stopped: AtomicBool::new(false),
        }
    }

    fn write_bytes(&self, bytes: &[u8]) -> bool {
        if self.stopped.load(Ordering::SeqCst) {
            return false;
        }
        let mut guard = self.stdout.lock().expect("stdout mutex poisoned");
        if guard.closed {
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
                guard.closed = true;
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

    fn register_stream(&self, stream_id: u32, handle: CancelHandle) {
        let replaced = {
            let mut active = self.active.lock().expect("active mutex poisoned");
            if self.stopped.load(Ordering::SeqCst) {
                Some(handle)
            } else {
                active.insert(stream_id, handle)
            }
        };
        if let Some(previous) = replaced {
            previous.abort();
        }
    }

    fn cancel_stream(&self, stream_id: u32) {
        let removed = {
            let mut active = self.active.lock().expect("active mutex poisoned");
            active.remove(&stream_id)
        };
        if let Some(handle) = removed {
            handle.abort();
        }
    }

    fn unregister_stream(&self, stream_id: u32, token: u64) {
        let mut active = self.active.lock().expect("active mutex poisoned");
        if active
            .get(&stream_id)
            .is_some_and(|handle| handle.token == token)
        {
            active.remove(&stream_id);
        }
    }

    fn abort_all(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        {
            let mut guard = self.stdout.lock().expect("stdout mutex poisoned");
            guard.closed = true;
        }
        let handles: Vec<CancelHandle> = {
            let mut active = self.active.lock().expect("active mutex poisoned");
            active.drain().map(|(_, handle)| handle).collect()
        };
        for handle in handles {
            handle.abort();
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

fn spawn_response_reader<'scope, W: Write + Send>(
    scope: &'scope thread::Scope<'scope, '_>,
    state: &'scope PipeState<W>,
    stream_id: u32,
    token: u64,
    read_stream: UnixStream,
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

        state.unregister_stream(stream_id, token);

        if let Err(message) = result
            && !cancelled.load(Ordering::SeqCst)
            && !state.is_stopped()
        {
            let _ = state.write_frame(FRAME_RST, stream_id, message.as_bytes());
        }
    });
}

fn handle_frame<'scope, W: Write + Send>(
    frame: Frame,
    socket_path: &Path,
    scope: &'scope thread::Scope<'scope, '_>,
    state: &'scope PipeState<W>,
    writers: &mut HashMap<u32, RequestWriter>,
    next_token: &mut u64,
) {
    match frame.kind {
        FRAME_PING => {
            let _ = state.write_frame(FRAME_PONG, 0, &[]);
        }
        FRAME_PONG => {}
        FRAME_REQ_HEAD => {
            let Some(head) = decode_req_head(&frame.payload) else {
                let _ = state.write_frame(FRAME_RST, frame.stream_id, MALFORMED_REQ_HEAD);
                return;
            };
            if !is_valid_method(&head.method) || !is_valid_path(&head.path) {
                let _ = state.write_frame(FRAME_RST, frame.stream_id, MALFORMED_REQ_HEAD);
                return;
            }

            let write_stream = match UnixStream::connect(socket_path) {
                Ok(stream) => stream,
                Err(error) => {
                    let msg = error.to_string();
                    let _ = state.write_frame(FRAME_RST, frame.stream_id, msg.as_bytes());
                    return;
                }
            };
            let read_stream = match write_stream.try_clone() {
                Ok(stream) => stream,
                Err(error) => {
                    let msg = error.to_string();
                    let _ = state.write_frame(FRAME_RST, frame.stream_id, msg.as_bytes());
                    return;
                }
            };
            let cancel_stream = match write_stream.try_clone() {
                Ok(stream) => stream,
                Err(error) => {
                    let msg = error.to_string();
                    let _ = state.write_frame(FRAME_RST, frame.stream_id, msg.as_bytes());
                    return;
                }
            };

            let is_head_request = head.method.eq_ignore_ascii_case("HEAD");
            let token = *next_token;
            *next_token = next_token.wrapping_add(1);
            let cancelled = Arc::new(AtomicBool::new(false));

            writers.remove(&frame.stream_id);
            state.register_stream(
                frame.stream_id,
                CancelHandle {
                    token,
                    stream: cancel_stream,
                    cancelled: Arc::clone(&cancelled),
                },
            );
            writers.insert(frame.stream_id, RequestWriter::new(write_stream, head));

            spawn_response_reader(
                scope,
                state,
                frame.stream_id,
                token,
                read_stream,
                is_head_request,
                cancelled,
            );
        }
        FRAME_REQ_DATA => {
            if let Some(writer) = writers.get_mut(&frame.stream_id) {
                writer.write_data(&frame.payload);
            }
        }
        FRAME_REQ_END => {
            if let Some(writer) = writers.remove(&frame.stream_id) {
                writer.finish();
            }
        }
        FRAME_RST => {
            writers.remove(&frame.stream_id);
            state.cancel_stream(frame.stream_id);
        }
        _ => {}
    }
}

pub fn serve_pipe<R, W>(socket_path: &Path, mut stdin: R, stdout: W) -> Result<(), ConnectError>
where
    R: Read,
    W: Write + Send,
{
    probe_socket(socket_path)?;

    let state = PipeState::new(stdout);
    if !state.write_bytes(PIPE_MAGIC) {
        return match state.take_fatal_error() {
            Some(error) => Err(ConnectError::Io(error)),
            None => Ok(()),
        };
    }

    let mut outcome: Result<(), ConnectError> = Ok(());

    thread::scope(|scope| {
        let mut parser = FrameParser::new();
        let mut writers: HashMap<u32, RequestWriter> = HashMap::new();
        let mut next_token: u64 = 1;
        let mut buffer = [0u8; STDIN_BUFFER_BYTES];

        loop {
            if state.is_stopped() {
                break;
            }
            let count = match stdin.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => n,
                Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                Err(error) => {
                    outcome = Err(ConnectError::Io(error));
                    break;
                }
            };

            let parsed = parser.push(&buffer[..count]);
            if parsed.magic == MagicStatus::Mismatch {
                outcome = Err(ConnectError::IncompatiblePeerMagic);
                break;
            }

            for frame in parsed.frames {
                if state.is_stopped() {
                    break;
                }
                handle_frame(
                    frame,
                    socket_path,
                    scope,
                    &state,
                    &mut writers,
                    &mut next_token,
                );
            }
        }

        writers.clear();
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
    serve_pipe(&socket_path, io::stdin().lock(), io::stdout())
}
