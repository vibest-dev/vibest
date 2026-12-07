use std::env;
use std::path::Path;
use std::time::Duration;

use vibest_api::types::{endpoints, AgentOutdatedResponse, AgentRestartRequest};
use vibest_api::{socket_path_in, vibest_home, CallerHeaders, Client};

use crate::ask::{ask_yes_no, is_interactive};
use crate::rpc::{format_incompatible_server, ping_matches_protocol, write_stdout_line};

const PROMPT_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RestartCaller {
    Update,
    ServerRestart,
}

async fn connected_cli_client(home: &Path) -> Result<Client, String> {
    let socket = socket_path_in(home);
    let cwd = env::current_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| ".".to_string());
    let client = Client::unix_with_headers(&socket, CallerHeaders::cli(cwd))
        .map_err(|error| error.to_string())?;
    let ping = client.ping().await.map_err(|_| {
        format!(
            "ServerUnavailable: vibestd is unreachable on {} (not running, or this process may not connect to its socket); ask the user to check it, or to run: vibest server start",
            socket.display()
        )
    })?;
    if !ping_matches_protocol(&ping) {
        return Err(format_incompatible_server(&socket, &ping));
    }
    Ok(client)
}

pub(crate) async fn restart_agents(
    version: &str,
    yes: bool,
    caller: RestartCaller,
    after_pid: u32,
) -> Result<(), String> {
    let home = vibest_home();
    let client = connected_cli_client(&home).await?;
    let outdated: AgentOutdatedResponse = client
        .get_json(endpoints::AGENT_OUTDATED.path)
        .await
        .map_err(|error| error.to_string())?;

    if outdated.is_empty() {
        if caller == RestartCaller::ServerRestart {
            write_stdout_line("No agent runs an old integration.");
        }
        return Ok(());
    }

    let working: Vec<&str> = outdated
        .iter()
        .filter(|item| item.working)
        .map(|item| item.id.as_str())
        .collect();
    let ids: Vec<&str> = outdated.iter().map(|item| item.id.as_str()).collect();
    let busy = if working.is_empty() {
        String::new()
    } else {
        let verb = if working.len() == 1 { "is" } else { "are" };
        format!("; {} {verb} working", working.join(", "))
    };
    let blocked: Vec<_> = outdated
        .iter()
        .filter(|item| item.blocked.is_some())
        .collect();
    let restartable: Vec<&str> = outdated
        .iter()
        .filter(|item| item.blocked.is_none())
        .map(|item| item.id.as_str())
        .collect();
    let refused = "their calls to vibestd will be refused with a message that names vibest update";
    let lead = match caller {
        RestartCaller::Update => format!("vibest {version} installed."),
        RestartCaller::ServerRestart => format!("vibestd {version} runs now."),
    };
    let noun = if outdated.len() == 1 {
        "agent"
    } else {
        "agents"
    };
    let verb = if outdated.len() == 1 { "runs" } else { "run" };
    let list = format!(
        "{} {noun} still {verb} the old integration ({}{busy})",
        outdated.len(),
        ids.join(", ")
    );

    for item in blocked {
        write_stdout_line(&format!(
            "{} cannot be restarted in place: {}.",
            item.id,
            item.blocked.as_deref().unwrap_or("")
        ));
    }

    if restartable.is_empty() {
        return Ok(());
    }

    let folder = if caller == RestartCaller::Update {
        " Agents started before this version still name the old folder memories/ and should be restarted."
    } else {
        ""
    };

    if !yes {
        if !is_interactive() {
            let how = match caller {
                RestartCaller::Update => "vibest update --yes",
                RestartCaller::ServerRestart => "vibest server restart in a terminal",
            };
            write_stdout_line(&format!(
                "{lead} {list}.{folder} Not restarted without a terminal ({how} restarts them); {refused} until then."
            ));
            return Ok(());
        }

        let target_label = if restartable.len() == 1 {
            "it".to_string()
        } else {
            format!("these {} agents", restartable.len())
        };
        let conv_label = if restartable.len() == 1 {
            "its conversation"
        } else {
            "their conversations"
        };
        let prompt = format!(
            "{lead} {list}. Restart {target_label} in place and continue {conv_label}? [Y/n]: "
        );
        if !ask_yes_no(&prompt, PROMPT_TIMEOUT, true) {
            write_stdout_line(&format!("They keep the old integration; {refused}."));
            return Ok(());
        }
    }

    let request = AgentRestartRequest {
        ids: restartable.iter().map(|id| (*id).to_string()).collect(),
        after: Some(f64::from(after_pid)),
    };
    client
        .post_no_content(endpoints::AGENT_RESTART.path, &request)
        .await
        .map_err(|error| error.to_string())?;
    write_stdout_line(&format!(
        "Restarting {} in place once this command exits (outcomes in {}/vibestd.log).",
        restartable.join(", "),
        home.display()
    ));
    Ok(())
}
