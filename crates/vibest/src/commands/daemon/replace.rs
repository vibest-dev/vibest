use std::cmp::Ordering;
use std::env;
use std::time::{Duration, Instant};

use vibest_api::{
    ApiError, CallerHeaders, Client, DAEMON_START_TIMEOUT, ensure_daemon, socket_path_in,
    vibest_home,
};
use vibest_api_types::{DaemonStopRequest, DaemonStopResponse, PingResult, endpoints};
use vibest_update::compare_versions;

use crate::commands::daemon::{
    ask_yes_no, daemon_options_for_target, described, import_check_error, is_interactive, ping_pid,
    probe_version_display, quoted_argv, replace_anyway, stop_by_hand,
};
use crate::rpc::write_stdout_line;

const FIRST_VERSION_RESTARTABLE_WITH_AGENTS: &str = "0.0.1-beta.10";
const PROMPT_TIMEOUT: Duration = Duration::from_secs(120);
const OBSERVE_POLL_INTERVAL: Duration = Duration::from_millis(100);
const START_POLL_INTERVAL: Duration = Duration::from_millis(200);

const REFUSAL_TAGS: &[&str] = &[
    "Forbidden",
    "WrongInstance",
    "DaemonBusy",
    "DaemonStopping",
    "ProtocolRejected",
    "InvalidCaller",
    "InvalidRequestError",
    "NoSuchSession",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DaemonTarget {
    pub version: String,
    pub command: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReplaceOutcome {
    Declined,
    Busy,
    Unchanged,
    Unknown,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ReplaceFailed {
    pub outcome: ReplaceOutcome,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ReplaceTiming {
    pub reply: Duration,
    pub observe: Duration,
}

impl Default for ReplaceTiming {
    fn default() -> Self {
        Self {
            reply: Duration::from_secs(55),
            observe: Duration::from_secs(15),
        }
    }
}

pub(crate) fn left_message(outcome: ReplaceOutcome) -> &'static str {
    match outcome {
        ReplaceOutcome::Declined => {
            "vibestd not replaced: you declined; it still runs the vibest it was started with"
        }
        ReplaceOutcome::Busy => {
            "vibestd not replaced: it refused to stop (see above); it still runs the vibest it was started with"
        }
        ReplaceOutcome::Unchanged => {
            "vibestd not replaced: it still runs the vibest it was started with"
        }
        ReplaceOutcome::Unknown => {
            "vibestd was asked to stop; whether it, the new one or none runs now is not known (see vibest status)"
        }
        ReplaceOutcome::Other => {
            "vibestd was asked to stop, and another vibestd answers now, not the vibest asked for"
        }
    }
}

fn format_duration(duration: Duration) -> String {
    let secs = duration.as_secs();
    if secs > 0 && duration.subsec_millis() == 0 {
        format!("{secs}s")
    } else {
        format!("{}ms", duration.as_millis())
    }
}

fn is_refusal_tag(tag: &str) -> bool {
    REFUSAL_TAGS.contains(&tag)
}

fn is_target_ping(ping: &PingResult, old: &PingResult, target: &DaemonTarget) -> bool {
    ping.instance.is_some()
        && ping.instance != old.instance
        && ping.version == target.version
        && ping.command.as_deref() == Some(target.command.as_slice())
}

fn fail_replace(outcome: ReplaceOutcome, message: impl Into<String>) -> ReplaceFailed {
    ReplaceFailed {
        outcome,
        message: message.into(),
    }
}

pub(crate) async fn replace_daemon(
    target: &DaemonTarget,
    timing: ReplaceTiming,
) -> Result<(), ReplaceFailed> {
    let home = vibest_home();
    let socket = socket_path_in(&home);
    let client = Client::unix(&socket).map_err(|error| {
        fail_replace(
            ReplaceOutcome::Unchanged,
            format!("could not create client for {}: {error}", socket.display()),
        )
    })?;

    let old = client.ping().await.ok().ok_or_else(|| {
        fail_replace(
            ReplaceOutcome::Unchanged,
            format!(
                "no vibestd answers on {} (not running, or not reachable); nothing was stopped. To start one: vibest daemon",
                socket.display()
            ),
        )
    })?;

    let old_pid = ping_pid(&old);
    let Some(old_instance) = old.instance.clone().filter(|_| old.protocol.is_some()) else {
        return Err(fail_replace(
            ReplaceOutcome::Unchanged,
            format!(
                "{} cannot be asked to stop by this vibest (it predates Daemon.Stop). {}",
                described(&old),
                stop_by_hand(&socket, old_pid)
            ),
        ));
    };

    let reported = probe_version_display(&target.command).await;
    if reported != target.version {
        return Err(fail_replace(
            ReplaceOutcome::Unchanged,
            format!(
                "`{} --version` reports {reported}, not {}; vibestd was not stopped",
                quoted_argv(&target.command),
                target.version
            ),
        ));
    }

    if let Some(cannot) = import_check_error(&target.command, &home, &target.version).await {
        let extra = if cannot.contains("SchemaMismatch") {
            format!(" {}", replace_anyway(&socket, old_pid, "vibest daemon"))
        } else {
            String::new()
        };
        return Err(fail_replace(
            ReplaceOutcome::Unchanged,
            format!(
                "vibest {} ({}) cannot take over: {cannot}. {} was not stopped and keeps working.{extra}",
                target.version,
                quoted_argv(&target.command),
                described(&old)
            ),
        ));
    }

    let same_path = old
        .command
        .as_deref()
        .is_some_and(|cmd| quoted_argv(cmd) == quoted_argv(&target.command));

    if !same_path {
        let running_cmd = old
            .command
            .as_deref()
            .map(quoted_argv)
            .unwrap_or_else(|| "command unknown".to_string());
        write_stdout_line(&format!(
            "running: {running_cmd}\nnew:     {}",
            quoted_argv(&target.command)
        ));
    }

    if !is_interactive() {
        return Err(fail_replace(
            ReplaceOutcome::Unchanged,
            "replacing vibestd needs a yes on a terminal; nothing was stopped",
        ));
    }

    let quiet_only = old.version.is_empty()
        || compare_versions(&old.version, FIRST_VERSION_RESTARTABLE_WITH_AGENTS) == Ordering::Less;
    let old_ver = if old.version.is_empty() {
        "unknown"
    } else {
        old.version.as_str()
    };
    let old_pid_str = old_pid
        .map(|value| value.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    let question = if quiet_only {
        format!(
            "Replace vibestd {old_ver} (pid {old_pid_str}) with {}? This old vibestd refuses while any agent is open. [y/N]: ",
            target.version
        )
    } else {
        format!(
            "Replace vibestd {old_ver} (pid {old_pid_str}) with {}? Agents keep running. [y/N]: ",
            target.version
        )
    };

    if !ask_yes_no(&question, PROMPT_TIMEOUT, false).await {
        return Err(fail_replace(
            ReplaceOutcome::Declined,
            "not confirmed; nothing was stopped",
        ));
    }

    send_stop_request(&client, &old_instance, timing.reply).await?;

    let Some(after_ping) = wait_for_old_stop(&client, &old_instance, timing.observe).await else {
        return Err(fail_replace(
            ReplaceOutcome::Unknown,
            format!(
                "vibestd instance {old_instance} still answers {} after its Stop was sent; it was not stopped, or is still stopping. Stop was not sent again and nothing else was done; see vibest status",
                format_duration(timing.observe)
            ),
        ));
    };

    let started = after_ping.is_none();
    if started {
        let options = daemon_options_for_target(&home, &target.command)
            .map_err(|error| fail_replace(ReplaceOutcome::Unknown, error.to_string()))?;
        if let Err(error) = ensure_daemon(&options).await {
            let detail = match error {
                ApiError::DaemonUnavailable { message, .. } => message,
                other => other.to_string(),
            };
            let hint = match old.command.as_deref() {
                Some(old_cmd) if !same_path => {
                    format!("To run the old one again: {} daemon", quoted_argv(old_cmd))
                }
                _ => format!(
                    "See {}/vibestd.log; once that is fixed: vibest daemon",
                    home.display()
                ),
            };
            return Err(fail_replace(
                ReplaceOutcome::Unknown,
                format!(
                    "the old vibestd stopped answering, but the new one did not come up: {detail}. {hint}"
                ),
            ));
        }
    }

    let Some(now) = wait_for_new_daemon(&client, &old_instance, DAEMON_START_TIMEOUT).await else {
        return Err(fail_replace(
            ReplaceOutcome::Unknown,
            format!(
                "the old vibestd stopped answering, and nothing answers on {} now",
                socket.display()
            ),
        ));
    };

    if !is_target_ping(&now, &old, target) {
        let started_clause = if started {
            format!(", and vibest started {}", quoted_argv(&target.command))
        } else {
            String::new()
        };
        let not_started_clause = if started {
            ""
        } else {
            " (vibest did not start it)"
        };
        return Err(fail_replace(
            ReplaceOutcome::Other,
            format!(
                "the old vibestd stopped answering{started_clause}; {}, instance {}, answers, not vibest {} ({}) as asked{not_started_clause}. vibest does nothing more",
                described(&now),
                now.instance.as_deref().unwrap_or("unknown"),
                target.version,
                quoted_argv(&target.command)
            ),
        ));
    }

    let pid_text = ping_pid(&now)
        .map(|value| value.to_string())
        .unwrap_or_else(|| "unknown".to_string());
    write_stdout_line(&format!(
        "vibestd {} (pid {pid_text}) is running on {}, instance {}.",
        now.version,
        socket.display(),
        now.instance.as_deref().unwrap_or("unknown")
    ));
    Ok(())
}

async fn send_stop_request(
    client: &Client,
    old_instance: &str,
    reply_timeout: Duration,
) -> Result<(), ReplaceFailed> {
    let cwd = env::current_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| ".".to_string());
    let stop_client = client
        .with_headers(CallerHeaders::cli(cwd))
        .with_timeout(reply_timeout);
    let stop_body = DaemonStopRequest {
        instance: old_instance.to_string(),
    };
    let stop_result = tokio::time::timeout(
        reply_timeout,
        stop_client.post_json::<DaemonStopRequest, DaemonStopResponse>(
            endpoints::DAEMON_STOP.path,
            &stop_body,
        ),
    )
    .await;

    match stop_result {
        Err(_) => {
            write_stdout_line(&format!(
                "No reply to Stop within {}; watching vibestd instead.",
                format_duration(reply_timeout)
            ));
            Ok(())
        }
        Ok(Err(ApiError::Tagged(tagged))) if is_refusal_tag(&tagged.tag) => {
            let outcome = if tagged.tag == "DaemonBusy" {
                ReplaceOutcome::Busy
            } else {
                ReplaceOutcome::Unchanged
            };
            Err(fail_replace(outcome, tagged.message))
        }
        Ok(Err(error)) => {
            let tag = match &error {
                ApiError::Tagged(tagged) => tagged.tag.as_str(),
                ApiError::Http(_) | ApiError::Status { .. } => "HttpClientError",
                ApiError::Timeout(_) => "Timeout",
                _ => "defect",
            };
            write_stdout_line(&format!(
                "The reply to Stop was lost or could not be read ({tag}); watching vibestd instead."
            ));
            Ok(())
        }
        Ok(Ok(_)) => Ok(()),
    }
}

async fn wait_for_old_stop(
    client: &Client,
    old_instance: &str,
    timeout: Duration,
) -> Option<Option<PingResult>> {
    let deadline = Instant::now() + timeout;
    loop {
        match client.ping().await.ok() {
            None => return Some(None),
            Some(ping) if ping.instance.as_deref() != Some(old_instance) => {
                return Some(Some(ping));
            }
            Some(_) => {}
        }
        let now = Instant::now();
        if now >= deadline {
            return None;
        }
        let remaining = deadline.saturating_duration_since(now);
        tokio::time::sleep(OBSERVE_POLL_INTERVAL.min(remaining)).await;
    }
}

async fn wait_for_new_daemon(
    client: &Client,
    old_instance: &str,
    timeout: Duration,
) -> Option<PingResult> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(ping) = client.ping().await
            && ping.instance.as_deref() != Some(old_instance)
        {
            return Some(ping);
        }
        let now = Instant::now();
        if now >= deadline {
            return None;
        }
        let remaining = deadline.saturating_duration_since(now);
        tokio::time::sleep(START_POLL_INTERVAL.min(remaining)).await;
    }
}
