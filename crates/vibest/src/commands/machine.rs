use std::path::Path;
use std::process::ExitCode;
use std::thread;

use serde_json::{Map, Value};
use vibest_api_types::{
    MachineAddRequest, MachineAddResponse, MachineAddResponseNotesItem, endpoints,
};
use vibest_sock::{Method, Response, encode_uri_component, request, socket_path_in, vibest_home};

use crate::caller::{CallerContext, check_user_only};
use crate::commands::api_bridge::run_vibest;
use crate::commands::{build_query, probe_ping_capability, strip_null_fields};
use crate::parse::Values;
use crate::rpc::{
    DEFAULT_TIMEOUT, DispatchOutcome, FallbackPolicy, RpcOutcome, execute_json,
    format_tagged_error_message, request_at, write_json_line, write_stderr_line, write_stdout_line,
};

const NO_LOAD_HERE: &str = "this vibestd cannot read machine load; run vibest daemon restart";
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MachineCommand {
    Add { name: String, target: String },
    Ls,
    Remove { name: String },
}

pub fn from_values(subcommand: &str, values: &Values) -> Option<MachineCommand> {
    match subcommand {
        "add" => Some(MachineCommand::Add {
            name: values.arg_string("name")?,
            target: values.arg_string("target")?,
        }),
        "ls" => Some(MachineCommand::Ls),
        "remove" => Some(MachineCommand::Remove {
            name: values.arg_string("name")?,
        }),
        _ => None,
    }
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
    FallbackToBun,
}

fn classify_load_response(response: Response) -> LoadResult {
    if response.is_success() {
        return match serde_json::from_slice::<Value>(&response.body) {
            Ok(value) if value.is_object() => LoadResult::Load(value),
            _ => LoadResult::FallbackToBun,
        };
    }
    if response.status == 426 {
        return LoadResult::FallbackToBun;
    }
    let Ok(Value::Object(obj)) = serde_json::from_slice::<Value>(&response.body) else {
        return LoadResult::FallbackToBun;
    };
    let Some(tag) = obj.get("_tag").and_then(Value::as_str) else {
        return LoadResult::FallbackToBun;
    };
    if response.status == 409 && tag == "ProtocolRejected" {
        return LoadResult::FallbackToBun;
    }
    match format_tagged_error_message(tag, &obj) {
        Some(message) => LoadResult::LoadError(message),
        None => LoadResult::FallbackToBun,
    }
}

fn fetch_machine_load(socket: &Path, headers: &[(String, String)], name: &str) -> LoadResult {
    let route = build_query("/api/machine/load", &[("machine", Some(name))]);
    match request(socket, Method::Get, &route, headers, &[], DEFAULT_TIMEOUT) {
        Ok(response) => classify_load_response(response),
        Err(_) => LoadResult::FallbackToBun,
    }
}

fn enrich_machines(
    socket: &Path,
    headers: &[(String, String)],
    reads_load: bool,
    machines: Vec<Map<String, Value>>,
) -> Option<Value> {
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
        return Some(Value::Array(out));
    }

    if machines.is_empty() {
        return Some(Value::Array(Vec::new()));
    }

    let load_results: Vec<LoadResult> = if machines.len() == 1 {
        let name = machines[0].get("name")?.as_str()?;
        vec![fetch_machine_load(socket, headers, name)]
    } else {
        let names: Vec<&str> = machines
            .iter()
            .map(|machine| machine.get("name").and_then(Value::as_str))
            .collect::<Option<_>>()?;
        thread::scope(|scope| {
            let handles: Vec<_> = names
                .into_iter()
                .map(|name| scope.spawn(move || fetch_machine_load(socket, headers, name)))
                .collect();
            handles
                .into_iter()
                .map(|handle| handle.join().unwrap_or(LoadResult::FallbackToBun))
                .collect()
        })
    };

    let mut out = Vec::with_capacity(machines.len());
    for (mut machine, result) in machines.into_iter().zip(load_results) {
        match result {
            LoadResult::Load(load) => {
                machine.insert("load".to_string(), load);
            }
            LoadResult::LoadError(message) => {
                machine.insert("loadError".to_string(), Value::String(message));
            }
            LoadResult::FallbackToBun => return None,
        }
        out.push(Value::Object(machine));
    }
    Some(Value::Array(out))
}

fn run_ls() -> DispatchOutcome {
    if let Err(refusal) = check_user_only("machine ls") {
        write_stderr_line(&refusal);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    let Some(caller) = CallerContext::from_env() else {
        return DispatchOutcome::FallbackToBun;
    };
    let socket = socket_path_in(&vibest_home());
    let Some(reads_load) = probe_ping_capability(&socket, "load") else {
        return DispatchOutcome::FallbackToBun;
    };
    let headers = caller.to_headers();
    let list_outcome = request_at(
        &socket,
        Method::Get,
        &headers,
        "/api/machine",
        None,
        DEFAULT_TIMEOUT,
        FallbackPolicy::Read,
    );
    let machines = match list_outcome {
        RpcOutcome::Success(response) => {
            let Ok(Value::Array(items)) = serde_json::from_slice::<Value>(&response.body) else {
                return DispatchOutcome::FallbackToBun;
            };
            let Some(parsed) = items
                .into_iter()
                .map(transform_machine_info)
                .collect::<Option<Vec<_>>>()
            else {
                return DispatchOutcome::FallbackToBun;
            };
            parsed
        }
        RpcOutcome::ApiFailure { stderr_line } => {
            write_stderr_line(&stderr_line);
            return DispatchOutcome::Exit(ExitCode::FAILURE);
        }
        RpcOutcome::FallbackToBun => return DispatchOutcome::FallbackToBun,
    };

    let Some(enriched) = enrich_machines(&socket, &headers, reads_load, machines) else {
        return DispatchOutcome::FallbackToBun;
    };
    match write_json_line(&enriched) {
        Some(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        None => DispatchOutcome::FallbackToBun,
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

fn run_remove(name: &str) -> DispatchOutcome {
    if let Err(refusal) = check_user_only("machine remove") {
        write_stderr_line(&refusal);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    if name.is_empty() {
        return DispatchOutcome::FallbackToBun;
    }
    let route = format!("/api/machine/{}", encode_uri_component(name));
    execute_json(
        Method::Delete,
        &route,
        None,
        FallbackPolicy::Mutating,
        |value| write_json_line(&format_remove_response(name, value)?),
    )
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

fn run_add(name: &str, target: &str) -> DispatchOutcome {
    if let Err(refusal) = check_user_only("machine add") {
        write_stderr_line(&refusal);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }
    if name.is_empty() {
        return DispatchOutcome::FallbackToBun;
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

pub fn run(command: &MachineCommand) -> DispatchOutcome {
    match command {
        MachineCommand::Add { name, target } => run_add(name, target),
        MachineCommand::Ls => run_ls(),
        MachineCommand::Remove { name } => run_remove(name),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::Command;

    fn parse(tail: &[&str]) -> Option<MachineCommand> {
        let mut argv = Vec::with_capacity(tail.len() + 1);
        argv.push("machine");
        argv.extend_from_slice(tail);
        match crate::commands::parse(&argv)? {
            Command::Machine(cmd) => Some(cmd),
            _ => None,
        }
    }

    #[test]
    fn parse_machine_ls_and_remove_variants() {
        assert_eq!(parse(&["ls"]), Some(MachineCommand::Ls));
        assert_eq!(parse(&["ls", "extra"]), None);
        assert_eq!(
            parse(&["remove", "mini"]),
            Some(MachineCommand::Remove {
                name: "mini".to_string(),
            })
        );
        assert_eq!(
            parse(&["rm", "mini"]),
            Some(MachineCommand::Remove {
                name: "mini".to_string(),
            })
        );
        assert_eq!(parse(&["rm"]), None);
        assert_eq!(
            parse(&["add", "mini", "user@host"]),
            Some(MachineCommand::Add {
                name: "mini".to_string(),
                target: "user@host".to_string(),
            })
        );
    }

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
