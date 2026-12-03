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
    ask_yes_no, daemon_options_for_target, described, is_interactive, ping_pid,
    probe_version_display, quoted_argv, stop_by_hand,
};
use crate::rpc::write_stdout_line;

const FIRST_VERSION_RESTARTABLE_WITH_AGENTS: &str = "0.0.1-beta.10";
const PROMPT_TIMEOUT: Duration = Duration::from_secs(120);
const STOP_REPLY_TIMEOUT: Duration = Duration::from_secs(55);
const STOP_OBSERVE_TIMEOUT: Duration = Duration::from_secs(15);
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
    NotStarted,
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ReplaceFailed {
    pub outcome: ReplaceOutcome,
    pub message: String,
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
        ReplaceOutcome::NotStarted => "the old vibestd stopped, and the new one did not start",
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

fn start_failure_outcome(error: &ApiError) -> ReplaceOutcome {
    match error {
        ApiError::DaemonUnavailable { exited: true, .. } => ReplaceOutcome::NotStarted,
        _ => ReplaceOutcome::Unknown,
    }
}

fn is_target_ping(ping: &PingResult, old: &PingResult, target: &DaemonTarget) -> bool {
    ping.instance.is_some()
        && ping.instance != old.instance
        && ping.version == target.version
        && ping.command.as_deref() == Some(target.command.as_slice())
}

pub(crate) async fn replace_daemon(
    target: &DaemonTarget,
    confirm: bool,
) -> Result<(), ReplaceFailed> {
    let home = vibest_home();
    let socket = socket_path_in(&home);
    let client = Client::unix(&socket).map_err(|error| ReplaceFailed {
        outcome: ReplaceOutcome::Unchanged,
        message: format!("could not create client for {}: {error}", socket.display()),
    })?;

    let old = client.ping().await.ok().ok_or_else(|| ReplaceFailed {
        outcome: ReplaceOutcome::Unchanged,
        message: format!(
            "no vibestd answers on {} (not running, or not reachable); nothing was stopped. To start one: vibest daemon",
            socket.display()
        ),
    })?;

    let old_pid = ping_pid(&old);
    let Some(old_instance) = old.instance.clone().filter(|_| old.protocol.is_some()) else {
        return Err(ReplaceFailed {
            outcome: ReplaceOutcome::Unchanged,
            message: format!(
                "{} cannot be asked to stop by this vibest (it predates Daemon.Stop). {}",
                described(&old),
                stop_by_hand(&socket, old_pid)
            ),
        });
    };

    let reported = probe_version_display(&target.command).await;
    if reported != target.version {
        return Err(ReplaceFailed {
            outcome: ReplaceOutcome::Unchanged,
            message: format!(
                "`{} --version` reports {reported}, not {}; vibestd was not stopped",
                quoted_argv(&target.command),
                target.version
            ),
        });
    }

    let same_path = old.command.as_deref() == Some(target.command.as_slice());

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

    if confirm {
        confirm_replace(&old, old_pid, target).await?;
    }

    if let Some(note) = send_stop_request(&client, &old_instance, STOP_REPLY_TIMEOUT).await? {
        write_stdout_line(&note);
    }

    let Some(after_ping) = wait_for_old_stop(&client, &old_instance, STOP_OBSERVE_TIMEOUT).await
    else {
        return Err(ReplaceFailed {
            outcome: ReplaceOutcome::Unknown,
            message: format!(
                "vibestd instance {old_instance} still answers {} after its Stop was sent; it was not stopped, or is still stopping. Stop was not sent again and nothing else was done; see vibest status",
                format_duration(STOP_OBSERVE_TIMEOUT)
            ),
        });
    };

    let started = after_ping.is_none();
    if started {
        let options =
            daemon_options_for_target(&home, &target.command).map_err(|error| ReplaceFailed {
                outcome: ReplaceOutcome::NotStarted,
                message: error.to_string(),
            })?;
        if let Err(error) = ensure_daemon(&options).await {
            let outcome = start_failure_outcome(&error);
            let detail = match error {
                ApiError::DaemonUnavailable { message, .. } => message,
                other => other.to_string(),
            };
            let state = if outcome == ReplaceOutcome::NotStarted {
                "the new one exited without coming up"
            } else {
                "the new one did not come up in time and may still be starting"
            };
            return Err(ReplaceFailed {
                outcome,
                message: format!("the old vibestd stopped answering, but {state}: {detail}"),
            });
        }
    }

    let Some(now) = wait_for_new_daemon(&client, &old_instance, DAEMON_START_TIMEOUT).await else {
        return Err(ReplaceFailed {
            outcome: ReplaceOutcome::Unknown,
            message: format!(
                "the old vibestd stopped answering, and nothing answers on {} now",
                socket.display()
            ),
        });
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
        return Err(ReplaceFailed {
            outcome: ReplaceOutcome::Other,
            message: format!(
                "the old vibestd stopped answering{started_clause}; {}, instance {}, answers, not vibest {} ({}) as asked{not_started_clause}. vibest does nothing more",
                described(&now),
                now.instance.as_deref().unwrap_or("unknown"),
                target.version,
                quoted_argv(&target.command)
            ),
        });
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

async fn confirm_replace(
    old: &PingResult,
    old_pid: Option<u64>,
    target: &DaemonTarget,
) -> Result<(), ReplaceFailed> {
    if !is_interactive() {
        return Err(ReplaceFailed {
            outcome: ReplaceOutcome::Unchanged,
            message: "replacing vibestd needs a yes on a terminal; nothing was stopped".to_string(),
        });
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
        return Err(ReplaceFailed {
            outcome: ReplaceOutcome::Declined,
            message: "not confirmed; nothing was stopped".to_string(),
        });
    }

    Ok(())
}

fn classify_stop_reply(
    result: Result<DaemonStopResponse, ApiError>,
    reply_timeout: Duration,
) -> Result<Option<String>, ReplaceFailed> {
    match result {
        Ok(_) => Ok(None),
        Err(error) if error.is_timeout() => Ok(Some(format!(
            "No reply to Stop within {}; watching vibestd instead.",
            format_duration(reply_timeout)
        ))),
        Err(ApiError::Tagged(tagged)) if REFUSAL_TAGS.contains(&tagged.tag.as_str()) => {
            Err(ReplaceFailed {
                outcome: if tagged.tag == "DaemonBusy" {
                    ReplaceOutcome::Busy
                } else {
                    ReplaceOutcome::Unchanged
                },
                message: tagged.message,
            })
        }
        Err(error) => {
            let tag = match &error {
                ApiError::Tagged(tagged) => tagged.tag.as_str(),
                ApiError::Http(_) | ApiError::Status { .. } => "HttpClientError",
                _ => "defect",
            };
            Ok(Some(format!(
                "The reply to Stop was lost or could not be read ({tag}); watching vibestd instead."
            )))
        }
    }
}

async fn send_stop_request(
    client: &Client,
    old_instance: &str,
    reply_timeout: Duration,
) -> Result<Option<String>, ReplaceFailed> {
    let cwd = env::current_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| ".".to_string());
    let stop_client = client
        .with_headers(CallerHeaders::cli(cwd))
        .with_timeout(reply_timeout);
    let stop_body = DaemonStopRequest {
        instance: old_instance.to_string(),
    };
    let result = stop_client
        .post_json::<DaemonStopRequest, DaemonStopResponse>(endpoints::DAEMON_STOP.path, &stop_body)
        .await;
    classify_stop_reply(result, reply_timeout)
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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::os::unix::net::UnixListener;
    use std::path::PathBuf;
    use std::thread;

    use super::*;

    #[test]
    fn only_a_new_vibestd_that_exited_counts_as_not_started() {
        let failed = |exited| ApiError::DaemonUnavailable {
            socket: PathBuf::from("/tmp/vb.sock"),
            message: "vibestd did not come up".to_string(),
            exited,
        };
        assert_eq!(
            start_failure_outcome(&failed(true)),
            ReplaceOutcome::NotStarted
        );
        assert_eq!(
            start_failure_outcome(&failed(false)),
            ReplaceOutcome::Unknown
        );
        assert_eq!(
            start_failure_outcome(&ApiError::Timeout("slow".to_string())),
            ReplaceOutcome::Unknown
        );
    }

    #[test]
    fn stop_reply_timeout_reports_no_reply_message_without_race() {
        assert_eq!(
            classify_stop_reply(
                Err(ApiError::Timeout("request timed out".to_string())),
                STOP_REPLY_TIMEOUT,
            ),
            Ok(Some(
                "No reply to Stop within 55s; watching vibestd instead.".to_string()
            ))
        );

        let socket = PathBuf::from(format!("/tmp/vb-stop-timeout-{}.sock", std::process::id()));
        let _ = fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket).expect("bind stalled unix socket");
        let server = thread::spawn(move || {
            let Ok((stream, _)) = listener.accept() else {
                return;
            };
            thread::sleep(Duration::from_millis(250));
            drop(stream);
        });

        let note = crate::commands::daemon::block_on(async {
            let client = Client::unix(&socket).expect("build unix client");
            send_stop_request(&client, "inst_stalled", Duration::from_millis(50)).await
        });

        let _ = server.join();
        let _ = fs::remove_file(&socket);

        assert_eq!(
            note,
            Ok(Some(
                "No reply to Stop within 50ms; watching vibestd instead.".to_string()
            ))
        );
    }
}
