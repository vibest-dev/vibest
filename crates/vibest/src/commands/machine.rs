use std::process::ExitCode;

use futures_util::future::join_all;

use serde_json::{Map, Value};
use vibest_api::{ApiError, Client, Method, encode_uri_component};
use vibest_api_types::{
    MachineAddRequest, MachineAddResponse, MachineAddResponseNotesItem, capabilities, endpoints,
};

use crate::caller::{CallerContext, require_user};
use crate::commands::strip_null_fields;
use crate::rpc::{
    api_error_line, block_on, connect_api_async, execute_json, ping_has_capability, run_vibest,
    write_json_line, write_serialized_json, write_stderr_line, write_stdout_line,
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

async fn fetch_machine_load(client: &Client, name: &str) -> LoadResult {
    let query = [("machine".to_string(), name.to_string())];
    match client
        .call(Method::GET, "/api/machine/load", &query, None)
        .await
    {
        Ok(Some(value)) if value.is_object() => LoadResult::Load(value),
        Ok(_) => LoadResult::LoadError("malformed load response".to_string()),
        Err(error) if error.is_protocol_rejected() => LoadResult::Fatal(api_error_line(error)),
        Err(ApiError::Tagged(tagged)) => LoadResult::LoadError(tagged.message),
        Err(ApiError::Status { status, .. }) => LoadResult::LoadError(format!("HTTP {status}")),
        Err(error) => LoadResult::LoadError(error.to_string()),
    }
}

async fn enrich_machines(
    client: &Client,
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
    let loads = join_all(
        names
            .into_iter()
            .map(|name| fetch_machine_load(client, name)),
    )
    .await;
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

const MALFORMED_LIST: &str = "InvalidResponse: malformed machine list";

async fn list_machines(caller: &CallerContext) -> Result<Value, String> {
    let (client, ping) = connect_api_async(caller).await.map_err(|error| error.0)?;
    let listed = client
        .call(Method::GET, "/api/machine", &[], None)
        .await
        .map_err(|error| match error {
            vibest_api::ApiError::Decode { .. } => MALFORMED_LIST.to_string(),
            other => api_error_line(other),
        })?;
    let Some(Value::Array(items)) = listed else {
        return Err(MALFORMED_LIST.to_string());
    };
    let machines = items
        .into_iter()
        .map(transform_machine_info)
        .collect::<Option<Vec<_>>>()
        .ok_or_else(|| "InvalidResponse: unexpected machine payload".to_string())?;
    enrich_machines(
        &client,
        ping_has_capability(&ping, capabilities::LOAD),
        machines,
    )
    .await
}

fn run_ls() -> ExitCode {
    if let Some(outcome) = require_user("machine ls") {
        return outcome;
    }
    let Some(caller) = CallerContext::from_env() else {
        write_stderr_line("IoError: could not determine current directory");
        return ExitCode::FAILURE;
    };
    match block_on(list_machines(&caller)) {
        Ok(machines) => write_serialized_json(&machines),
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
