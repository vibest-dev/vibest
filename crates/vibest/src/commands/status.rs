use std::cmp::Ordering;
use std::env;
use std::fs;
use std::path::Path;
use std::process::ExitCode;
use std::time::Duration;

use serde_json::{Map, Value};
use vibest_sock::{VibestHeaders, get, socket_path_in, vibest_home};

use crate::rpc::{DispatchOutcome, write_json_line, write_stderr_line};

const PING_TIMEOUT: Duration = Duration::from_secs(1);
const LOAD_TIMEOUT: Duration = Duration::from_secs(1);

fn parse_digits(bytes: &[u8], start: usize) -> Option<(u64, usize)> {
    let mut end = start;
    while end < bytes.len() && bytes[end].is_ascii_digit() {
        end += 1;
    }
    if end == start {
        return None;
    }
    let text = std::str::from_utf8(&bytes[start..end]).ok()?;
    let value = text.parse::<u64>().ok()?;
    Some((value, end))
}

fn is_prerelease_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'.' || b == b'-'
}

fn parse_semver(input: &str) -> Option<(u64, u64, u64, Option<&str>)> {
    let bytes = input.as_bytes();
    for start in 0..bytes.len() {
        if !bytes[start].is_ascii_digit() {
            continue;
        }
        let Some((major, pos)) = parse_digits(bytes, start) else {
            continue;
        };
        if bytes.get(pos) != Some(&b'.') {
            continue;
        }
        let Some((minor, pos)) = parse_digits(bytes, pos + 1) else {
            continue;
        };
        if bytes.get(pos) != Some(&b'.') {
            continue;
        }
        let Some((patch, pos)) = parse_digits(bytes, pos + 1) else {
            continue;
        };
        let prerelease = if bytes.get(pos) == Some(&b'-') {
            let pre_start = pos + 1;
            let mut pre_end = pre_start;
            while pre_end < bytes.len() && is_prerelease_byte(bytes[pre_end]) {
                pre_end += 1;
            }
            if pre_end > pre_start {
                std::str::from_utf8(&bytes[pre_start..pre_end]).ok()
            } else {
                None
            }
        } else {
            None
        };
        return Some((major, minor, patch, prerelease));
    }
    None
}

fn is_numeric_identifier(ident: &str) -> bool {
    !ident.is_empty() && ident.bytes().all(|b| b.is_ascii_digit())
}

fn compare_identifiers(left: &str, right: &str) -> Ordering {
    let left_numeric = is_numeric_identifier(left);
    let right_numeric = is_numeric_identifier(right);
    if left_numeric
        && right_numeric
        && let (Ok(a), Ok(b)) = (left.parse::<u128>(), right.parse::<u128>())
    {
        return a.cmp(&b);
    }
    if left_numeric != right_numeric {
        return if left_numeric {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }
    left.cmp(right)
}

fn compare_prerelease(left: Option<&str>, right: Option<&str>) -> Ordering {
    match (left, right) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(a), Some(b)) => {
            if a == b {
                return Ordering::Equal;
            }
            let left_parts: Vec<&str> = a.split('.').collect();
            let right_parts: Vec<&str> = b.split('.').collect();
            for (l, r) in left_parts.iter().zip(right_parts.iter()) {
                let order = compare_identifiers(l, r);
                if order != Ordering::Equal {
                    return order;
                }
            }
            left_parts.len().cmp(&right_parts.len())
        }
    }
}

pub fn compare_versions(left: &str, right: &str) -> Ordering {
    let (Some(a), Some(b)) = (parse_semver(left), parse_semver(right)) else {
        return Ordering::Equal;
    };
    a.0.cmp(&b.0)
        .then_with(|| a.1.cmp(&b.1))
        .then_with(|| a.2.cmp(&b.2))
        .then_with(|| compare_prerelease(a.3, b.3))
}

pub fn update_notice_line(
    ping: Option<&Map<String, Value>>,
    current_version: &str,
    suppress_session: bool,
    suppress_no_update: bool,
) -> Option<String> {
    if suppress_session || suppress_no_update {
        return None;
    }
    let latest = ping?
        .get("update")
        .and_then(Value::as_object)
        .and_then(|update| update.get("latest"))
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())?;
    if compare_versions(current_version, latest) == Ordering::Less {
        Some(format!(
            "vibest {latest} is available (current: {current_version}); update with: vibest update"
        ))
    } else {
        None
    }
}

pub fn read_recorded_pid(path: &Path) -> Option<Value> {
    let text = fs::read_to_string(path).ok()?;
    let Value::Object(obj) = serde_json::from_str::<Value>(&text).ok()? else {
        return None;
    };
    let pid = obj.get("pid")?;
    if !pid.is_number()
        || !obj.get("version").is_some_and(Value::is_string)
        || !obj.get("socket").is_some_and(Value::is_string)
        || !obj.get("startedAt").is_some_and(Value::is_number)
    {
        return None;
    }
    Some(pid.clone())
}

fn probe_ping(socket: &Path) -> Option<Map<String, Value>> {
    let response = get(socket, "/api/daemon/ping", &[], PING_TIMEOUT).ok()?;
    if !response.is_success() {
        return None;
    }
    let Value::Object(obj) = serde_json::from_slice::<Value>(&response.body).ok()? else {
        return None;
    };
    obj.get("version").and_then(Value::as_str)?;
    Some(obj)
}

fn fetch_load(socket: &Path, cwd: &str) -> Option<Value> {
    let headers = VibestHeaders {
        caller: Some("cli".to_string()),
        repository: Some(cwd.to_string()),
        ..Default::default()
    }
    .to_headers();
    let response = get(socket, "/api/machine/load", &headers, LOAD_TIMEOUT).ok()?;
    if !response.is_success() {
        return None;
    }
    let value = serde_json::from_slice::<Value>(&response.body).ok()?;
    let obj = value.as_object()?;
    if !obj.get("sampledAt").is_some_and(Value::is_number)
        || !obj.get("cpu").is_some_and(Value::is_object)
        || !obj.get("memory").is_some_and(Value::is_object)
        || !obj.get("executions").is_some_and(Value::is_object)
    {
        return None;
    }
    Some(value)
}

fn client_command() -> Vec<Value> {
    match crate::canonical_current_exe() {
        Ok(path) => vec![Value::String(path.to_string_lossy().into_owned())],
        Err(_) => vec![Value::String("vibest".to_string())],
    }
}

fn build_status_value(
    socket: &Path,
    version: &str,
    command: Vec<Value>,
    ping: Option<&Map<String, Value>>,
    recorded_pid: Option<Value>,
    load: Option<Value>,
) -> Value {
    let mut client = Map::with_capacity(2);
    client.insert("version".to_string(), Value::String(version.to_string()));
    client.insert("command".to_string(), Value::Array(command));

    let socket_str = socket.to_string_lossy().into_owned();
    let (daemon, runtimes) = match ping {
        None => {
            let mut obj = Map::with_capacity(2);
            obj.insert(
                "status".to_string(),
                Value::String("not running".to_string()),
            );
            obj.insert("socket".to_string(), Value::String(socket_str));
            (Value::Object(obj), Value::Null)
        }
        Some(ping_obj) => {
            let ping_version = ping_obj
                .get("version")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let mut obj = Map::with_capacity(13);
            obj.insert("status".to_string(), Value::String("running".to_string()));
            obj.insert(
                "pid".to_string(),
                ping_obj.get("pid").cloned().unwrap_or(Value::Null),
            );
            obj.insert(
                "instance".to_string(),
                ping_obj.get("instance").cloned().unwrap_or(Value::Null),
            );
            obj.insert(
                "command".to_string(),
                ping_obj.get("command").cloned().unwrap_or(Value::Null),
            );
            obj.insert(
                "startedAt".to_string(),
                ping_obj.get("startedAt").cloned().unwrap_or(Value::Null),
            );
            obj.insert("version".to_string(), Value::String(ping_version.clone()));
            obj.insert(
                "sameVersion".to_string(),
                Value::Bool(ping_version == version),
            );
            obj.insert(
                "protocol".to_string(),
                ping_obj.get("protocol").cloned().unwrap_or(Value::Null),
            );
            obj.insert(
                "machineKind".to_string(),
                ping_obj.get("machineKind").cloned().unwrap_or(Value::Null),
            );
            obj.insert(
                "update".to_string(),
                ping_obj.get("update").cloned().unwrap_or(Value::Null),
            );
            obj.insert("socket".to_string(), Value::String(socket_str));
            obj.insert(
                "recordedPid".to_string(),
                recorded_pid.unwrap_or(Value::Null),
            );
            if let Some(load_value) = load {
                obj.insert("load".to_string(), load_value);
            }
            let runtimes = ping_obj.get("runtimes").cloned().unwrap_or(Value::Null);
            (Value::Object(obj), runtimes)
        }
    };

    let mut root = Map::with_capacity(3);
    root.insert("client".to_string(), Value::Object(client));
    root.insert("daemon".to_string(), daemon);
    root.insert("runtimes".to_string(), runtimes);
    Value::Object(root)
}

pub fn run() -> DispatchOutcome {
    let home = vibest_home();
    let socket = socket_path_in(&home);
    let recorded_pid = read_recorded_pid(&home.join("vibestd.pid"));
    let ping = probe_ping(&socket);

    if let Some(notice) = update_notice_line(
        ping.as_ref(),
        crate::VERSION,
        env::var_os("VIBEST_SESSION_ID").is_some(),
        env::var_os("VIBEST_NO_UPDATE_CHECK").is_some(),
    ) {
        write_stderr_line(&notice);
    }

    let has_load = ping.as_ref().is_some_and(|p| {
        p.get("capabilities")
            .and_then(Value::as_object)
            .and_then(|caps| caps.get("load"))
            .and_then(Value::as_bool)
            == Some(true)
    });
    let load = if has_load {
        env::current_dir()
            .ok()
            .and_then(|cwd| cwd.to_str().map(str::to_owned))
            .and_then(|cwd| fetch_load(&socket, &cwd))
    } else {
        None
    };

    let output = build_status_value(
        &socket,
        crate::VERSION,
        client_command(),
        ping.as_ref(),
        recorded_pid,
        load,
    );
    match write_json_line(&output) {
        Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        None => {
            write_stderr_line("InvalidResponse: failed to encode output");
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compare_versions_matches_typescript_semver_semantics() {
        assert_eq!(compare_versions("0.1.0", "0.2.0"), Ordering::Less);
        assert_eq!(compare_versions("0.2.0", "0.2.0"), Ordering::Equal);
        assert_eq!(compare_versions("0.2.1", "0.2.0"), Ordering::Greater);
        assert_eq!(compare_versions("0.2.0-beta.1", "0.2.0"), Ordering::Less);
        assert_eq!(compare_versions("0.2.0", "0.2.0-beta.1"), Ordering::Greater);
        assert_eq!(
            compare_versions("0.2.0-beta.2", "0.2.0-beta.10"),
            Ordering::Less
        );
        assert_eq!(compare_versions("0.2.0-1", "0.2.0-alpha"), Ordering::Less);
        assert_eq!(compare_versions("v1.0.0", "v1.0.1"), Ordering::Less);
        assert_eq!(compare_versions("not-a-version", "1.0.0"), Ordering::Equal);
    }

    #[test]
    fn update_notice_respects_suppression_and_version_ordering() {
        let ping: Map<String, Value> = serde_json::from_value(json!({
            "version": "0.1.0",
            "update": { "checked": 1, "latest": "0.2.0", "checking": false }
        }))
        .expect("map");
        assert_eq!(
            update_notice_line(Some(&ping), "0.1.0", false, false).as_deref(),
            Some("vibest 0.2.0 is available (current: 0.1.0); update with: vibest update")
        );
        assert_eq!(update_notice_line(Some(&ping), "0.2.0", false, false), None);
        assert_eq!(update_notice_line(Some(&ping), "0.1.0", true, false), None);
        assert_eq!(update_notice_line(Some(&ping), "0.1.0", false, true), None);
    }

    #[test]
    fn build_status_value_preserves_exact_field_order_for_stopped_and_running() {
        let socket = Path::new("/tmp/vb/vibest.sock");
        let stopped = build_status_value(
            socket,
            "0.1.0",
            vec![json!("/usr/local/bin/vibest")],
            None,
            None,
            None,
        );
        assert_eq!(
            serde_json::to_string(&stopped).expect("json"),
            r#"{"client":{"version":"0.1.0","command":["/usr/local/bin/vibest"]},"daemon":{"status":"not running","socket":"/tmp/vb/vibest.sock"},"runtimes":null}"#
        );

        let ping: Map<String, Value> = serde_json::from_value(json!({
            "protocol": 20,
            "version": "0.1.0",
            "machineKind": "mac-mini",
            "runtimes": [{ "kind": "hc", "status": "online" }],
            "update": { "checked": null, "latest": null, "checking": false },
            "pid": 123,
            "instance": "ins_1",
            "command": ["/usr/local/bin/vibest"],
            "startedAt": 1000
        }))
        .expect("ping map");
        let load = json!({
            "sampledAt": 2000,
            "cpu": { "count": 8, "utilization": 0.25 },
            "memory": { "total": 1000, "available": 500 },
            "executions": { "working": 1 }
        });
        let running = build_status_value(
            socket,
            "0.1.0",
            vec![json!("/usr/local/bin/vibest")],
            Some(&ping),
            Some(json!(123)),
            Some(load),
        );
        assert_eq!(
            serde_json::to_string(&running).expect("json"),
            r#"{"client":{"version":"0.1.0","command":["/usr/local/bin/vibest"]},"daemon":{"status":"running","pid":123,"instance":"ins_1","command":["/usr/local/bin/vibest"],"startedAt":1000,"version":"0.1.0","sameVersion":true,"protocol":20,"machineKind":"mac-mini","update":{"checked":null,"latest":null,"checking":false},"socket":"/tmp/vb/vibest.sock","recordedPid":123,"load":{"sampledAt":2000,"cpu":{"count":8,"utilization":0.25},"memory":{"total":1000,"available":500},"executions":{"working":1}}},"runtimes":[{"kind":"hc","status":"online"}]}"#
        );
    }
}
