use std::process::ExitCode;
use std::thread;

use serde_json::{Map, Value};
use vibest_api::types::{
    MachineAddRequest, MachineAddResponse, MachineAddResponseNotesItem, capabilities, endpoints,
};
use vibest_api::{ApiError, Method, encode_uri_component, socket_path_in, vibest_home};
use vibest_sock::Response as SockResponse;

use crate::caller::{CallerContext, require_user};
use crate::commands::{build_query, strip_null_fields};
use crate::rpc::{
    api_error_line, block_on, ensure_server_async, execute_json, ping_has_capability, request_at,
    run_vibest, socket_request, write_json_line, write_stderr_line, write_stdout_line,
};

const NO_LOAD_HERE: &str = "this vibestd cannot read machine load; run vibest server restart";
const MACHINE_INFO_OPTIONAL_FIELDS: [&str; 7] = [
    "reason",
    "vibestd",
    "version",
    "kind",
    "runtimes",
    "runtimesAt",
    "notes",
];
const RUNTIME_VIEW_OPTIONAL_FIELDS: [&str; 1] = ["reason"];
const RUNTIME_HERE_OPTIONAL_FIELDS: [&str; 2] = ["as", "note"];
const MACHINE_NOTE_OPTIONAL_FIELDS: [&str; 2] = ["plugin", "fix"];

#[derive(Debug, Clone, PartialEq, Eq, clap::Subcommand)]
pub enum MachineCommand {
    #[command(about = "Connect to a machine's vibestd over ssh and keep it")]
    Add {
        #[arg(help = "The name --machine uses")]
        name: String,
        #[arg(help = "An ssh target: user@host, user@host:port, or a Host from the ssh config")]
        target: String,
    },
    #[command(
        about = "The machines this vibestd connects to: connection, runtimes, whether this machine shows their terminals, and their load (cores, CPU in use, memory, working executions; loadError when it cannot be read). JSON"
    )]
    Ls,
    #[command(
        visible_alias = "rm",
        about = "Forget a machine and stop its connection. Agents there keep running; adding it again delivers their results"
    )]
    Remove { name: String },
}

fn strip_machine_note_nulls(note: &mut Map<String, Value>) {
    strip_null_fields(note, &MACHINE_NOTE_OPTIONAL_FIELDS);
}

fn transform_machine_info(mut value: Value) -> Option<Map<String, Value>> {
    let Value::Object(mut obj) = value.take() else {
        return None;
    };
    strip_null_fields(&mut obj, &MACHINE_INFO_OPTIONAL_FIELDS);
    if let Some(runtimes) = obj.get_mut("runtimes").and_then(Value::as_array_mut) {
        for runtime in runtimes {
            let rt_obj = runtime.as_object_mut()?;
            strip_null_fields(rt_obj, &RUNTIME_VIEW_OPTIONAL_FIELDS);
            if let Some(here) = rt_obj.get_mut("here").and_then(Value::as_object_mut) {
                strip_null_fields(here, &RUNTIME_HERE_OPTIONAL_FIELDS);
            }
        }
    }
    if let Some(notes) = obj.get_mut("notes").and_then(Value::as_array_mut) {
        for note in notes {
            strip_machine_note_nulls(note.as_object_mut()?);
        }
    }
    Some(obj)
}

enum LoadResult {
    Load(Value),
    LoadError(String),
    Fatal(String),
}

fn classify_load_response(response: SockResponse) -> LoadResult {
    if response.is_success() {
        return match serde_json::from_slice::<Value>(&response.body) {
            Ok(value) if value.is_object() => LoadResult::Load(value),
            _ => LoadResult::LoadError("malformed load response".to_string()),
        };
    }
    match ApiError::from_error_response(response.status, &response.body) {
        error if error.is_protocol_rejected() => LoadResult::Fatal(api_error_line(error)),
        ApiError::Tagged(tagged) => LoadResult::LoadError(tagged.message),
        _ => LoadResult::LoadError(format!("HTTP {}", response.status)),
    }
}

fn fetch_machine_load(caller: &CallerContext, name: &str) -> LoadResult {
    let route = build_query("/api/machine/load", &[("machine", Some(name))]);
    match socket_request(caller, &Method::GET, &route) {
        Ok(response) => classify_load_response(response),
        Err(error) => LoadResult::LoadError(error.to_string()),
    }
}

fn enrich_machines(
    caller: &CallerContext,
    reads_load: bool,
    machines: Vec<Map<String, Value>>,
) -> Result<Value, String> {
    if !reads_load {
        let out = machines
            .into_iter()
            .map(|mut machine| {
                machine.insert(
                    "loadError".to_string(),
                    Value::String(NO_LOAD_HERE.to_string()),
                );
                Value::Object(machine)
            })
            .collect();
        return Ok(Value::Array(out));
    }
    let Some(names): Option<Vec<&str>> = machines
        .iter()
        .map(|machine| machine.get("name").and_then(Value::as_str))
        .collect()
    else {
        return Err("InvalidResponse: machine entry missing name".to_string());
    };
    let loads: Vec<LoadResult> = thread::scope(|scope| {
        let handles: Vec<_> = names
            .into_iter()
            .map(|name| scope.spawn(move || fetch_machine_load(caller, name)))
            .collect();
        handles
            .into_iter()
            .map(|handle| {
                handle
                    .join()
                    .unwrap_or_else(|_| LoadResult::LoadError("load worker failed".to_string()))
            })
            .collect()
    });
    let mut out = Vec::with_capacity(machines.len());
    for (mut machine, result) in machines.into_iter().zip(loads) {
        match result {
            LoadResult::Load(load) => {
                machine.insert("load".to_string(), load);
            }
            LoadResult::LoadError(message) => {
                machine.insert("loadError".to_string(), Value::String(message));
            }
            LoadResult::Fatal(message) => return Err(message),
        }
        out.push(Value::Object(machine));
    }
    Ok(Value::Array(out))
}

fn list_machines(caller: &CallerContext) -> Result<Value, String> {
    let socket = socket_path_in(&vibest_home());
    let ping = block_on(ensure_server_async(&socket, false)).map_err(|error| error.0)?;
    let body = request_at(caller, Method::GET, "/api/machine")?;
    let Ok(Value::Array(items)) = serde_json::from_slice::<Value>(&body) else {
        return Err("InvalidResponse: malformed machine list".to_string());
    };
    let machines = items
        .into_iter()
        .map(transform_machine_info)
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| "InvalidResponse: unexpected machine payload".to_string())?;
    enrich_machines(
        caller,
        ping_has_capability(&ping, capabilities::LOAD),
        machines,
    )
}

fn run_ls() -> ExitCode {
    if let Some(outcome) = require_user("machine ls") {
        return outcome;
    }
    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };
    let listed = list_machines(&caller).and_then(|machines| {
        write_json_line(&machines)
            .ok_or_else(|| "InvalidResponse: failed to encode output".to_string())
    });
    match listed {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}

fn format_remove_response(name: &str, mut value: Value) -> Option<Value> {
    let Value::Object(ref mut obj) = value else {
        return None;
    };
    let Value::Array(mut notes) = obj.shift_remove("notes")? else {
        return None;
    };
    for note in &mut notes {
        strip_machine_note_nulls(note.as_object_mut()?);
    }
    let mut out = Map::with_capacity(2);
    out.insert("removed".to_string(), Value::String(name.to_string()));
    out.insert("notes".to_string(), Value::Array(notes));
    Some(Value::Object(out))
}

fn run_remove(name: &str) -> ExitCode {
    if let Some(outcome) = require_user("machine remove") {
        return outcome;
    }
    if name.is_empty() {
        write_stderr_line("InvalidInput: machine name must not be empty");
        return ExitCode::FAILURE;
    }
    let route = format!("/api/machine/{}", encode_uri_component(name));
    execute_json(Method::DELETE, &route, None, |value| {
        write_json_line(&format_remove_response(name, value)?)
    })
}

fn format_machine_added_line(added: &MachineAddResponse) -> String {
    let prefix: String = added.id.chars().take(8).collect();
    format!(
        "added {}: vibestd {} ({prefix}), vibest {}; connected",
        added.name, added.vibestd, added.version
    )
}

fn format_machine_note_line(note: &MachineAddResponseNotesItem) -> String {
    let plugin = match note.plugin.as_deref() {
        Some(name) => format!(" ({name})"),
        None => String::new(),
    };
    let fix = match note.fix.as_deref() {
        Some(text) => format!("; fix: {text}"),
        None => String::new(),
    };
    format!("note{plugin}: {}{fix}", note.message)
}

fn run_add(name: &str, target: &str) -> ExitCode {
    if let Some(outcome) = require_user("machine add") {
        return outcome;
    }
    if name.is_empty() {
        write_stderr_line("InvalidInput: machine name must not be empty");
        return ExitCode::FAILURE;
    }
    let payload = MachineAddRequest {
        name: name.to_string(),
        target: target.to_string(),
    };
    run_vibest(|client, _| async move {
        let added: MachineAddResponse = client
            .post_json(endpoints::MACHINE_ADD.path, &payload)
            .await?;
        write_stdout_line(&format_machine_added_line(&added));
        for note in &added.notes {
            write_stdout_line(&format_machine_note_line(note));
        }
        Ok(ExitCode::SUCCESS)
    })
}

pub fn run(command: &MachineCommand) -> ExitCode {
    match command {
        MachineCommand::Add { name, target } => run_add(name, target),
        MachineCommand::Ls => run_ls(),
        MachineCommand::Remove { name } => run_remove(name),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_machine_add_output_and_notes_match_typescript() {
        let added = MachineAddResponse {
            name: "mini".to_string(),
            id: "123456789abcdef0".to_string(),
            vibestd: "0.2.0".to_string(),
            version: "0.2.0".to_string(),
            kind: None,
            notes: vec![
                MachineAddResponseNotesItem {
                    plugin: None,
                    message: "using ssh config".to_string(),
                    fix: None,
                },
                MachineAddResponseNotesItem {
                    plugin: Some("vibest.hc".to_string()),
                    message: "hc outdated".to_string(),
                    fix: Some("upgrade hc".to_string()),
                },
            ],
        };
        assert_eq!(
            format_machine_added_line(&added),
            "added mini: vibestd 0.2.0 (12345678), vibest 0.2.0; connected"
        );
        assert_eq!(
            format_machine_note_line(&added.notes[0]),
            "note: using ssh config"
        );
        assert_eq!(
            format_machine_note_line(&added.notes[1]),
            "note (vibest.hc): hc outdated; fix: upgrade hc"
        );
    }

    #[test]
    fn transform_machine_info_and_remove_notes_strip_optional_nulls() {
        let raw: Value = serde_json::from_str(
            r#"{"name":"mini","target":"u@h","id":"m1","state":"connected","since":1,"reason":null,"connectedAt":2,"vibestd":null,"version":"0.1","kind":null,"runtimes":[{"kind":"hc","status":"online","reason":null,"here":{"visible":true,"as":null,"note":"ok"}}],"runtimesAt":null,"notes":[{"plugin":null,"message":"m","fix":null,"at":3}]}"#,
        )
        .expect("parse machine");
        let transformed = Value::Object(transform_machine_info(raw).expect("transform"));
        assert_eq!(
            serde_json::to_string(&transformed).expect("json"),
            r#"{"name":"mini","target":"u@h","id":"m1","state":"connected","since":1,"connectedAt":2,"version":"0.1","runtimes":[{"kind":"hc","status":"online","here":{"visible":true,"note":"ok"}}],"notes":[{"message":"m","at":3}]}"#
        );

        let removed_raw: Value =
            serde_json::from_str(r#"{"notes":[{"plugin":null,"message":"stopped","fix":"none"}]}"#)
                .expect("parse removed");
        let formatted = format_remove_response("mini", removed_raw).expect("format removed");
        assert_eq!(
            serde_json::to_string(&formatted).expect("json"),
            r#"{"removed":"mini","notes":[{"message":"stopped","fix":"none"}]}"#
        );
    }
}
