use std::env;
use std::path::Path;
use std::time::{Duration, Instant};

use vibest_api::{ApiError, CallerHeaders, Client, socket_path_in};
use vibest_api_types::{
    DaemonHandoffRequest, DaemonHandoffResponse, PROTOCOL, PingResult, capabilities, endpoints,
};

use crate::commands::daemon::replace::{
    DaemonTarget, ReplaceOutcome, left_message, replace_daemon,
};
use crate::commands::daemon::{daemon_exec_for, ping_protocol, probe_version_display};
use crate::rpc::{write_stderr_line, write_stdout_line};

const HANDOFF_WATCH_TIMEOUT: Duration = Duration::from_secs(45);
const HANDOFF_POLL_INTERVAL: Duration = Duration::from_millis(200);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DaemonPlanAction {
    None,
    Keep,
    Handoff,
    Restart,
}

pub fn daemon_plan(
    ping: Option<&PingResult>,
    target_version: &str,
    target_command: &[String],
) -> DaemonPlanAction {
    let Some(info) = ping else {
        return DaemonPlanAction::None;
    };
    if ping_protocol(info) == Some(PROTOCOL)
        && info.version == target_version
        && info.command.as_deref() == Some(target_command)
    {
        return DaemonPlanAction::Keep;
    }
    let can_handoff = info
        .capabilities
        .as_ref()
        .and_then(|caps| caps.get(capabilities::HANDOFF))
        .copied()
        == Some(true);
    if can_handoff {
        DaemonPlanAction::Handoff
    } else {
        DaemonPlanAction::Restart
    }
}

pub(crate) async fn handoff_daemon(
    home: &Path,
    client: &Client,
    old: &PingResult,
    target: &DaemonTarget,
) -> Result<(), String> {
    let socket = socket_path_in(home);
    let reported = probe_version_display(&target.command).await;
    if reported != target.version {
        return Err(format!(
            "`{} --version` reports {reported}, not {}; the old vibestd still runs. Next: vibest update",
            target.command.join(" "),
            target.version
        ));
    }

    let daemon = daemon_exec_for(&target.command)?;
    let old_instance = old.instance.as_deref();
    let cwd = env::current_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| ".".to_string());
    let handoff_client = client.with_headers(CallerHeaders::cli(cwd));
    let payload = DaemonHandoffRequest {
        instance: old.instance.clone().unwrap_or_default(),
        command: vec![daemon],
    };
    let reply = handoff_client
        .post_json::<DaemonHandoffRequest, DaemonHandoffResponse>(
            endpoints::DAEMON_HANDOFF.path,
            &payload,
        )
        .await;

    if let Err(error) = reply {
        let still = client.ping().await.ok();
        if still.as_ref().and_then(|p| p.instance.as_deref()) == old_instance {
            let detail = match error {
                ApiError::Tagged(tagged) => tagged.message,
                other => other.to_string(),
            };
            return Err(format!(
                "the handoff did not happen ({detail}); the old vibestd {} still runs. Next: vibest update",
                old.version
            ));
        }
    }

    let deadline = Instant::now() + HANDOFF_WATCH_TIMEOUT;
    loop {
        if let Ok(ping) = client.ping().await
            && ping.instance.as_deref() != old_instance
            && ping.version == target.version
        {
            return Ok(());
        }
        let now = Instant::now();
        if now >= deadline {
            break;
        }
        let remaining = deadline.saturating_duration_since(now);
        tokio::time::sleep(HANDOFF_POLL_INTERVAL.min(remaining)).await;
    }

    match client.ping().await.ok() {
        None => Err(format!(
            "no vibestd answers on {}. Next: vibest daemon (see {}/vibestd.log)",
            socket.display(),
            home.display()
        )),
        Some(after) => Err(format!(
            "vibestd {} (instance {}) answers, not the new {}. Next: vibest update",
            after.version,
            after.instance.as_deref().unwrap_or("unknown"),
            target.version
        )),
    }
}

pub(crate) async fn replace_for_update(target: &DaemonTarget) -> Result<(), String> {
    match replace_daemon(target).await {
        Ok(()) => Ok(()),
        Err(err) if err.outcome == ReplaceOutcome::Declined => {
            write_stdout_line(&format!(
                "{}. To replace it later: vibest daemon restart",
                left_message(ReplaceOutcome::Declined)
            ));
            Ok(())
        }
        Err(err) => {
            let summary = left_message(err.outcome);
            write_stderr_line(&format!("{summary}. {}", err.message));
            Err(summary.to_string())
        }
    }
}
