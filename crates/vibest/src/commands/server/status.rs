use std::path::Path;
use std::process::ExitCode;

use serde_json::{Map, Value, json};
use vibest_sock::{log_path_in, socket_path_in, vibest_home};

use crate::rpc::{write_json_line, write_stderr_line};

fn server_status(socket: &Path, log: &Path, ping: Option<&Map<String, Value>>) -> Value {
    let socket = socket.to_string_lossy();
    let log = log.to_string_lossy();
    match ping {
        None => json!({ "status": "not running", "socket": socket, "log": log }),
        Some(ping) => {
            let field = |key: &str| ping.get(key).cloned().unwrap_or(Value::Null);
            json!({
                "status": "running",
                "pid": field("pid"),
                "version": field("version"),
                "socket": socket,
                "log": log,
            })
        }
    }
}

pub fn run() -> ExitCode {
    let home = vibest_home();
    let socket = socket_path_in(&home);
    let ping = crate::commands::probe_ping(&socket);
    let output = server_status(&socket, &log_path_in(&home), ping.as_ref());
    match write_json_line(&output) {
        Some(()) => ExitCode::SUCCESS,
        None => {
            write_stderr_line("InvalidResponse: failed to encode output");
            ExitCode::FAILURE
        }
    }
}
