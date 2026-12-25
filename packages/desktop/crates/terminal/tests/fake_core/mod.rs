//! The core's end of a connection: answers each call with `answer` and hands over every other frame that arrives.

use std::io::{BufRead, BufReader, Write};
use std::net::Shutdown;
use std::os::unix::net::UnixStream;
use std::sync::{Arc, OnceLock, mpsc};
use std::time::Duration;

use serde_json::{Value, json};
use vibest_terminal::hc;

pub type Frame = (u32, u8, Vec<u8>);

pub struct FakeCore {
    socket: UnixStream,
    frames: mpsc::Receiver<Frame>,
    /// Set once the first call is answered: before that the client knows no channel.
    answered: Arc<OnceLock<()>>,
}

impl FakeCore {
    pub fn serve(
        socket: UnixStream,
        features: &[&str],
        mut answer: impl FnMut(&Value) -> Result<Value, Value> + Send + 'static,
    ) -> FakeCore {
        let hello = json!({"generation": 1, "version": "9.9.9", "methods": ["terminal.attach"], "features": features});
        let (sender, frames) = mpsc::channel();
        let mut writer = socket.try_clone().unwrap();
        let mut reader = BufReader::new(socket.try_clone().unwrap());
        let answered = Arc::new(OnceLock::new());
        let first = answered.clone();
        std::thread::spawn(move || {
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let request: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(request["method"], "hello");
            assert_eq!(request["params"]["framed"], true);
            writeln!(
                writer,
                "{}",
                json!({"jsonrpc": "2.0", "id": request["id"], "result": hello})
            )
            .unwrap();
            while let Some((channel, kind, payload)) = hc::read_frame(&mut reader) {
                if channel != 0 {
                    sender.send((channel, kind, payload)).ok();
                    continue;
                }
                let request: Value = serde_json::from_slice(&payload).unwrap();
                let mut reply = json!({"jsonrpc": "2.0", "id": request["id"]});
                match answer(&request) {
                    Ok(result) => reply["result"] = result,
                    Err(error) => reply["error"] = error,
                }
                writer
                    .write_all(&hc::encode(0, hc::DATA, reply.to_string().as_bytes()))
                    .ok();
                first.set(()).ok();
            }
        });
        FakeCore {
            socket,
            frames,
            answered,
        }
    }

    #[allow(dead_code, reason = "not every test lets the program write")]
    pub fn send(&self, channel: u32, kind: u8, payload: &[u8]) {
        self.answered.wait();
        (&self.socket).write_all(&hc::encode(channel, kind, payload)).unwrap();
    }

    /// The frames that are here already.
    #[allow(dead_code, reason = "not every test that has a core asks")]
    pub fn arrived(&self) -> Vec<Frame> {
        self.frames.try_iter().collect()
    }

    pub fn received(&self) -> Frame {
        self.frames
            .recv_timeout(Duration::from_secs(10))
            .expect("a frame from the client")
    }
}

impl Drop for FakeCore {
    fn drop(&mut self) {
        self.socket.shutdown(Shutdown::Both).ok();
    }
}
