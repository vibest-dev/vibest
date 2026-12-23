//! One framed connection to herdr-core through its socket: JSON-RPC on
//! channel 0, terminal byte streams on their own channels.
//!
//! From https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef (src/hc.rs), Apache-2.0.
//! Changed by vibest: connects to the core's Unix socket instead of through `hc connect`, so no hc binary is needed and
//! no core is started; `put` is the call `hc put` makes; the oldest core is the one vibest itself works with; Windows and
//! starting terminals are left out, and the event stream only hears the terminals with given labels; an attach nobody
//! waits for any more detaches (`Unclaimed`).

use anyhow::{Context as _, Result, anyhow, bail};
use base64::Engine as _;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const HEADER: usize = 9;
/// What one `terminal.put` may carry; the core refuses more.
const MAX_PUT: u64 = 8 << 20;
/// The core gives each piece of a put to another machine its own deadline; the whole takes what the link needs.
const PUT_TIMEOUT: Duration = Duration::from_secs(600);
pub const DATA: u8 = 0;
pub const CREDIT: u8 = 1;
pub const CLOSE: u8 = 2;
pub const RESIZE: u8 = 3;
pub const FOCUS: u8 = 4;
pub const FACTS: u8 = 5;
pub const AUTOMATIC_INPUT: u8 = 6;
const SIZE_CONTROL: u8 = 7;

pub enum Stream {
    Data(Vec<u8>),
    SizeControl { cols: u16, rows: u16, leads: bool },
    /// The core ended the stream; the payload says why (e.g. the program exited).
    Closed(Value),
    /// The connection to the core dropped. The program is most likely still
    /// running (cores restart and their programs survive), so reattach later.
    Lost,
}

#[derive(Default)]
struct Routes {
    closed: bool,
    automatic_input: HashSet<u32>,
    replies: HashMap<u64, mpsc::Sender<Result<Value, Value>>>,
    streams: HashMap<u32, async_channel::Sender<Stream>>,
    /// Frames for a channel whose attach reply hasn't been handled yet.
    early: HashMap<u32, Vec<Stream>>,
}

/// The supported core API generation; a generation change requires a matching app update.
pub const GENERATION: u64 = 1;
/// What the app calls on the core: a core without one of them can't run it.
pub const USES: &[&str] = &["terminal.attach"];

#[derive(Debug)]
pub struct RpcError(pub Value);

impl RpcError {
    pub fn kind(&self) -> Option<&str> { self.0.pointer("/data/kind").and_then(Value::as_str) }
}
impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0.get("message").and_then(Value::as_str).unwrap_or("core call failed"))?;
        if let Some(hint) = self.0.pointer("/data/hint").and_then(Value::as_str) { write!(f, " ({hint})")?; }
        Ok(())
    }
}
impl std::error::Error for RpcError {}

pub fn error_kind(error: &anyhow::Error) -> Option<&str> {
    error.downcast_ref::<RpcError>().and_then(RpcError::kind)
}

/// Why a running core can't serve this app.
#[derive(Debug, Clone, PartialEq)]
pub enum Mismatch {
    /// Older than the oldest core this app works with: update the core.
    TooOld { have: String, need: String },
    /// A newer generation than this app speaks: update the app.
    Newer { generation: u64 },
    /// It lacks methods the app calls (an unusual build): update the core.
    Missing(Vec<String>),
}

/// The oldest core this app works with: vibest's own minimum.
pub fn core_min() -> String {
    let pin: Value = serde_json::from_str(include_str!("../../../../../packages/herdr-core-sdk/schema/hc-version.json")).expect("hc-version.json is JSON");
    pin["minimum"].as_str().expect("hc-version.json names a minimum").to_owned()
}

fn semver(v: &str) -> (u64, u64, u64) {
    let mut p = v.trim().trim_start_matches("hc ").split(['.', '-']).map(|n| n.parse::<u64>().unwrap_or(0));
    (p.next().unwrap_or(0), p.next().unwrap_or(0), p.next().unwrap_or(0))
}

/// Whether a core's hello says it can serve this app.
pub fn check(hello: &Value) -> Result<(), Mismatch> {
    let generation = hello.get("generation").and_then(Value::as_u64).unwrap_or(0);
    if generation > GENERATION {
        return Err(Mismatch::Newer { generation });
    }
    let have = hello.get("version").and_then(Value::as_str).unwrap_or("0.0.0").to_owned();
    if generation < GENERATION || semver(&have) < semver(&core_min()) {
        return Err(Mismatch::TooOld { have, need: core_min() });
    }
    let methods: Vec<&str> = hello.get("methods").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
    let missing: Vec<String> = USES.iter().filter(|m| !methods.contains(m)).map(|m| m.to_string()).collect();
    if missing.is_empty() { Ok(()) } else { Err(Mismatch::Missing(missing)) }
}

pub struct Core {
    /// What the core said when we connected (generation, version, methods).
    pub hello: Value,
    /// Frames for the writer thread: a core that stops reading never blocks the caller (the UI).
    writer: mpsc::Sender<Vec<u8>>,
    routes: Arc<Mutex<Routes>>,
    next_id: AtomicU64,
    /// Closes when the connection to the core drops.
    lost: async_channel::Receiver<()>,
}

pub struct Attached {
    pub size_control: bool,
    pub channel: u32,
    pub stream: async_channel::Receiver<Stream>,
    pub terminal: Value,
}

/// An event stream: `Data` carries lines of JSON, cut anywhere.
pub struct Events {
    pub channel: u32,
    pub stream: async_channel::Receiver<Stream>,
    pub snapshot: Value,
}

/// An attach on its way to whoever asked for it. Dropped unclaimed, it leaves no viewer behind.
pub struct Unclaimed {
    core: Arc<Core>,
    attached: Option<Attached>,
}

impl Unclaimed {
    pub fn new(core: Arc<Core>, attached: Attached) -> Self {
        Self { core, attached: Some(attached) }
    }

    pub fn claim(mut self) -> Attached {
        self.attached.take().expect("an attach is claimed once")
    }
}

impl Drop for Unclaimed {
    fn drop(&mut self) {
        if let Some(attached) = &self.attached {
            self.core.detach(attached.channel);
        }
    }
}

pub fn encode(channel: u32, kind: u8, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(HEADER + payload.len());
    out.extend_from_slice(&channel.to_le_bytes());
    out.push(kind);
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    out.extend_from_slice(payload);
    out
}

pub fn read_frame(r: &mut impl Read) -> Option<(u32, u8, Vec<u8>)> {
    let mut h = [0u8; HEADER];
    r.read_exact(&mut h).ok()?;
    let channel = u32::from_le_bytes(h[0..4].try_into().unwrap());
    let len = u32::from_le_bytes(h[5..9].try_into().unwrap()) as usize;
    let mut payload = vec![0; len];
    r.read_exact(&mut payload).ok()?;
    Some((channel, h[4], payload))
}

fn read_hello(stdin: &mut impl Write, stdout: &mut impl BufRead) -> Result<Value> {
    stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":0,\"method\":\"hello\",\"params\":{\"framed\":true}}\n")?;
    let mut line = String::new();
    stdout.read_line(&mut line)?;
    serde_json::from_str(&line).context("bad hello reply from core")
}

impl Core {
    /// Connects to the core listening on `socket` and switches to framed mode.
    pub fn connect(socket: &Path) -> Result<Arc<Core>> {
        Core::open(UnixStream::connect(socket).with_context(|| format!("no herdr-core answers at {}", socket.display()))?)
    }

    /// As `connect`, on a stream that is already open.
    pub fn open(socket: UnixStream) -> Result<Arc<Core>> {
        let mut reader = BufReader::new(socket.try_clone()?);
        let mut stdin = socket;
        let hello = read_hello(&mut stdin, &mut reader)?;
        if let Some(err) = hello.get("error") {
            bail!("core refused hello: {err}");
        }

        let (writer, frames) = mpsc::channel::<Vec<u8>>();
        std::thread::Builder::new().name("hc-writer".into()).spawn(move || {
            while let Ok(frame) = frames.recv() {
                if stdin.write_all(&frame).is_err() {
                    break;
                }
            }
            // The core is dropped and everything it sent is out, such as the detach of the last terminal.
            let _ = stdin.shutdown(Shutdown::Both);
        })?;

        let routes = Arc::new(Mutex::new(Routes::default()));
        let (lost_tx, lost) = async_channel::bounded::<()>(1);
        let core = Arc::new(Core {
            hello: hello.get("result").cloned().unwrap_or(Value::Null),
            writer,
            routes: routes.clone(),
            next_id: AtomicU64::new(1),
            lost,
        });
        std::thread::Builder::new().name("hc-reader".into()).spawn(move || {
            let _lost_tx = lost_tx;
            while let Some((channel, kind, payload)) = read_frame(&mut reader) {
                let mut r = routes.lock().unwrap();
                if channel == 0 {
                    let Ok(msg) = serde_json::from_slice::<Value>(&payload) else { continue };
                    let Some(id) = msg.get("id").and_then(Value::as_u64) else { continue };
                    if let Some(tx) = r.replies.remove(&id) {
                        let _ = tx.send(match msg.get("error") {
                            Some(e) => Err(e.clone()),
                            None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
                        });
                    }
                    continue;
                }
                let item = match kind {
                    DATA => Stream::Data(payload),
                    SIZE_CONTROL if let [c0, c1, r0, r1, flags] = payload.as_slice() => Stream::SizeControl {
                        cols: u16::from_le_bytes([*c0, *c1]),
                        rows: u16::from_le_bytes([*r0, *r1]),
                        leads: flags & 1 != 0,
                    },
                    CLOSE => Stream::Closed(serde_json::from_slice(&payload).unwrap_or(Value::Null)),
                    _ => continue,
                };
                let closing = matches!(item, Stream::Closed(_));
                match r.streams.get(&channel) {
                    Some(tx) => {
                        let _ = tx.try_send(item);
                    }
                    None => r.early.entry(channel).or_default().push(item),
                }
                if closing {
                    r.automatic_input.remove(&channel);
                    r.streams.remove(&channel);
                }
            }
            // The core went away: tell every pane, and fail calls still waiting.
            let mut r = routes.lock().unwrap();
            r.closed = true;
            r.automatic_input.clear();
            for (_, tx) in r.streams.drain() {
                let _ = tx.try_send(Stream::Lost);
            }
            for (_, tx) in r.replies.drain() {
                let _ = tx.send(Err(json!({"message": "lost the core"})));
            }
        })?;
        Ok(core)
    }

    /// Resolves once the connection to the core is gone.
    pub async fn closed(&self) {
        let _ = self.lost.recv().await;
    }

    pub fn is_closed(&self) -> bool {
        self.lost.is_closed()
    }

    fn send(&self, channel: u32, kind: u8, payload: &[u8]) {
        let _ = self.writer.send(encode(channel, kind, payload));
    }

    pub fn call(&self, method: &str, params: Value) -> Result<Value> {
        self.call_timeout(method, params, Duration::from_secs(10))
    }

    pub fn call_timeout(&self, method: &str, params: Value, timeout: Duration) -> Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        {
            let mut routes = self.routes.lock().unwrap();
            if routes.closed { bail!("{method}: lost the core"); }
            routes.replies.insert(id, tx);
        }
        let req = json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params});
        self.send(0, DATA, req.to_string().as_bytes());
        match rx.recv_timeout(timeout) {
            Ok(Ok(v)) => Ok(v),
            Ok(Err(e)) => Err(anyhow::Error::new(RpcError(e)).context(method.to_owned())),
            Err(_) => {
                self.routes.lock().unwrap().replies.remove(&id);
                Err(anyhow!("{method}: no reply from core"))
            },
        }
    }

    /// Copies a local file beside a terminal, on the terminal's machine, and returns its path there.
    pub fn put(&self, terminal: &str, file: &Path) -> Result<String> {
        let cannot_read = || format!("cannot read {}", file.display());
        if std::fs::metadata(file).with_context(cannot_read)?.len() > MAX_PUT { bail!("at most {} MB per file", MAX_PUT >> 20); }
        let data = base64::engine::general_purpose::STANDARD.encode(std::fs::read(file).with_context(cannot_read)?);
        let name = file.file_name().unwrap_or_default().to_string_lossy();
        let result = self.call_timeout("terminal.put", json!({"terminal": terminal, "name": name, "data": data}), PUT_TIMEOUT)?;
        result["path"].as_str().map(str::to_owned).ok_or_else(|| anyhow!("terminal.put returned no path: {result}"))
    }

    /// Follows the terminals with these labels, forwarded remote ones too: the events and the terminals there are now.
    pub fn subscribe(&self, labels: Value) -> Result<Events> {
        let snapshot = self.call("events.subscribe", json!({"labels": labels}))?;
        let channel = snapshot["channel"].as_u64().ok_or_else(|| anyhow!("subscription returned no channel"))? as u32;
        let (tx, stream) = async_channel::unbounded();
        let mut r = self.routes.lock().unwrap();
        for item in r.early.remove(&channel).unwrap_or_default() { let _ = tx.try_send(item); }
        if !r.closed { r.streams.insert(channel, tx); }
        drop(r);
        self.credit(channel, 1024 * 1024);
        Ok(Events { channel, stream, snapshot })
    }

    pub fn supports_size_control(&self) -> bool {
        self.hello["features"].as_array().is_some_and(|features| features.iter().any(|f| f == "size_control"))
    }

    pub fn attach(&self, terminal: &str, cols: u16, rows: u16, display: Value, resumed: bool) -> Result<Attached> {
        let size_control = self.supports_size_control();
        let mut params = json!({"terminal": terminal, "cols": cols, "rows": rows, "history": 2000, "display": display});
        if size_control {
            params["size_control"] = true.into();
            params["resumed"] = resumed.into();
        }
        let channel_of = |result: &Value| {
            result["channel"].as_u64().map(|ch| ch as u32).ok_or_else(|| anyhow!("attach returned no channel"))
        };
        let mut result = self.call("terminal.attach", params.clone())?;
        let mut channel = channel_of(&result)?;
        if size_control && resumed && result["size_control"] != true {
            // The fallback paint may use another viewer's grid. Claim before
            // replay and keep a viewer attached while making the switch.
            params["resumed"] = false.into();
            params["size_control"] = false.into();
            let active = self.call("terminal.attach", params.clone());
            self.detach(channel);
            result = active?;
            channel = channel_of(&result)?;
        }
        let (tx, rx) = async_channel::unbounded();
        let mut r = self.routes.lock().unwrap();
        let mut closed = r.closed;
        for item in r.early.remove(&channel).unwrap_or_default() {
            closed |= matches!(item, Stream::Closed(_));
            let _ = tx.try_send(item);
        }
        if !closed {
            r.streams.insert(channel, tx);
        }
        if !closed && self.hello["features"].as_array().is_some_and(|features| features.iter().any(|f| f == "automatic_input")) && result["automatic_input"] == true {
            r.automatic_input.insert(channel);
        }
        Ok(Attached { channel, stream: rx, terminal: result["terminal"].clone(), size_control: params["size_control"] == true && result["size_control"] == true })
    }

    pub fn input(&self, channel: u32, bytes: &[u8]) {
        if !bytes.is_empty() {
            self.send(channel, DATA, bytes);
        }
    }

    /// Terminal-engine replies are not typing. Older paths require legacy DATA.
    pub fn automatic_input(&self, channel: u32, bytes: &[u8]) {
        if !bytes.is_empty() {
            let kind = if self.routes.lock().unwrap().automatic_input.contains(&channel) { AUTOMATIC_INPUT } else { DATA };
            self.send(channel, kind, bytes);
        }
    }

    pub fn credit(&self, channel: u32, n: usize) {
        self.send(channel, CREDIT, &(n as u32).to_le_bytes());
    }

    pub fn resize(&self, channel: u32, cols: u16, rows: u16) {
        let mut p = cols.to_le_bytes().to_vec();
        p.extend(rows.to_le_bytes());
        self.send(channel, RESIZE, &p);
    }

    /// This viewer's display facts changed (colors, cell size): the core
    /// answers the program's queries with them.
    pub fn facts(&self, channel: u32, display: &Value) {
        self.send(channel, FACTS, display.to_string().as_bytes());
    }

    pub fn focus(&self, channel: u32, focused: bool) {
        self.send(channel, FOCUS, &[focused as u8]);
    }

    pub fn detach(&self, channel: u32) {
        let mut routes = self.routes.lock().unwrap();
        if let Some(stream) = routes.streams.get(&channel) {
            stream.close();
        } else if !routes.closed && !routes.early.remove(&channel).is_some_and(|items| items.iter().any(|item| matches!(item, Stream::Closed(_)))) {
            // Discard frames already on the wire until CLOSE acknowledges the detach.
            let (discard, _) = async_channel::bounded(1);
            routes.streams.insert(channel, discard);
        }
        routes.automatic_input.remove(&channel);
        drop(routes);
        self.send(channel, CLOSE, &[]);
    }
}
