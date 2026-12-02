use std::env;
use std::path::Path;
use std::time::Duration;

use vibest_api::{CallerHeaders, Client, socket_path_in, vibest_home};
use vibest_api_types::{
    AgentOutdatedResponse, AgentRestartRequest, PROTOCOL, PingResult, endpoints,
};

use crate::commands::daemon::{
    ask_yes_no, described, is_interactive, ping_pid, ping_protocol, quoted_argv, self_command,
    stop_by_hand,
};
use crate::rpc::write_stdout_line;

const MISMATCH_ACTION: &str = "vibest update";
const PROMPT_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RestartCaller {
    Update,
    DaemonRestart,
}

pub(crate) fn incompatible_daemon_message(
    socket: &Path,
    ping: &PingResult,
    client_version: &str,
    client_command: &[String],
) -> Option<String> {
    let daemon_protocol = ping_protocol(ping);
    if daemon_protocol == Some(PROTOCOL) {
        return None;
    }
    let got = daemon_protocol
        .map(|proto| format!("protocol {proto}"))
        .unwrap_or_else(|| "no protocol".to_string());
    let self_desc = format!("vibest {client_version} ({})", quoted_argv(client_command));
    let by_hand = stop_by_hand(socket, ping_pid(ping));
    let by_hand_tail = by_hand.strip_prefix("To replace it, ").unwrap_or(&by_hand);
    let daemon_desc = described(ping);
    let daemon_ver = if ping.version.is_empty() {
        "unknown"
    } else {
        ping.version.as_str()
    };

    if let Some(proto) = daemon_protocol
        && proto > PROTOCOL
    {
        return Some(format!(
            "IncompatibleDaemon: {self_desc} speaks protocol {PROTOCOL}, older than {daemon_desc} on {}, which speaks {got}. Run {MISMATCH_ACTION} (again, if this was {MISMATCH_ACTION}): the newest vibest finishes the update and restarts the agents still on the old integration. To keep vibest {client_version} instead (`vibest daemon restart` cannot, as vibestd refuses this older protocol): {by_hand_tail}.",
            socket.display()
        ));
    }

    let server_proto = daemon_protocol.unwrap_or(0);
    let mismatch = if PROTOCOL > server_proto {
        format!("vibestd is older ({daemon_ver}); run {MISMATCH_ACTION}")
    } else {
        format!(
            "this agent runs vibest {client_version} (protocol {PROTOCOL}), vibestd runs {daemon_ver} (protocol {server_proto}); run {MISMATCH_ACTION} to restart this agent on it"
        )
    };
    Some(format!(
        "IncompatibleDaemon: {mismatch}. {daemon_desc} on {} speaks {got}; {self_desc} speaks protocol {PROTOCOL}. If `vibest daemon restart` cannot replace it: {by_hand_tail}. A package-version difference alone does not require a restart.",
        socket.display()
    ))
}

async fn connected_cli_client(home: &Path, version: &str) -> Result<Client, String> {
    let socket = socket_path_in(home);
    let cwd = env::current_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| ".".to_string());
    let client = Client::unix_with_headers(&socket, CallerHeaders::cli(cwd))
        .map_err(|error| error.to_string())?;
    let ping = client.ping().await.map_err(|_| {
        format!(
            "DaemonUnavailable: vibestd is unreachable on {} (not running, or this process may not connect to its socket); ask the user to check it, or to run: vibest daemon",
            socket.display()
        )
    })?;
    let self_cmd = self_command().unwrap_or_else(|_| vec!["vibest".to_string()]);
    if let Some(message) = incompatible_daemon_message(&socket, &ping, version, &self_cmd) {
        return Err(message);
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
    let client = connected_cli_client(&home, version).await?;
    let outdated: AgentOutdatedResponse = client
        .get_json(endpoints::AGENT_OUTDATED.path)
        .await
        .map_err(|error| error.to_string())?;

    if outdated.is_empty() {
        if caller == RestartCaller::DaemonRestart {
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
        RestartCaller::DaemonRestart => format!("vibestd {version} runs now."),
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

    if !yes {
        if !is_interactive() {
            let how = match caller {
                RestartCaller::Update => "vibest update --yes",
                RestartCaller::DaemonRestart => "vibest daemon restart in a terminal",
            };
            write_stdout_line(&format!(
                "{lead} {list}. Not restarted without a terminal ({how} restarts them); {refused} until then."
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
        if !ask_yes_no(&prompt, PROMPT_TIMEOUT, true).await {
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
