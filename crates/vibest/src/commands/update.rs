pub mod handoff;
mod support;

use std::cmp::Ordering;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use vibest_api::{Client, socket_path_in, vibest_home};
use vibest_update::{
    Channel, DownloadProgress, FindingMark, InstallMethod, ReleaseConfig, ResolvedRelease,
    UpdateError, build_http_client, channel_of, compare_versions, detect_install_method,
    detect_platform_target, download_and_verify, download_file, extra_vibests, extract_tar_gz,
    format_megabytes, install_versioned_layout, resolve_latest, shell_quote, stage_command,
    upgrade_command,
};

pub use self::handoff::{DaemonPlan, DaemonPlanAction, daemon_plan};
use self::handoff::{handoff_daemon, replace_for_update};
use self::support::{ProgressLine, TempUpdateDir, resolve_curl_bin_dir, run_captured, run_inherit};
use crate::VERSION;
use crate::caller::check_user_only;
use crate::commands::daemon::replace::DaemonTarget;
use crate::commands::daemon::restart_agents::{RestartCaller, restart_agents};
use crate::commands::daemon::{
    block_on, described, import_check_error, ping_pid, probe_version_display, replace_anyway,
    self_command,
};
use crate::parse::Values;
use crate::rpc::{DispatchOutcome, write_stderr_line, write_stdout_line};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdateCommand {
    pub beta: bool,
    pub stable: bool,
    pub yes: bool,
    pub restart_agents_after: Option<u32>,
}

pub fn from_values(values: &Values) -> Option<UpdateCommand> {
    let restart_agents_after = match values.flag_int("restart-agents-after") {
        Some(raw) => Some(u32::try_from(raw).ok()?),
        None => None,
    };
    Some(UpdateCommand {
        beta: values.flag_bool("beta"),
        stable: values.flag_bool("stable"),
        yes: values.flag_bool("yes"),
        restart_agents_after,
    })
}

async fn stage_and_install(
    method: &InstallMethod,
    self_cmd: &[String],
    self_exe: &Path,
    channel: Channel,
    home: &Path,
    client: &Client,
    progress: &mut ProgressLine,
) -> Result<Option<(DaemonTarget, String)>, String> {
    let socket = socket_path_in(home);
    progress.stage("Checking for a newer vibest…");
    let platform = detect_platform_target().map_err(|err| format!("UpdateError: {err}"))?;
    let config = ReleaseConfig::from_env();
    let http = build_http_client(config.timeout).map_err(|err| format!("UpdateError: {err}"))?;
    let found = resolve_latest(&http, method, channel, &config, platform)
        .await
        .map_err(|err| format!("UpdateError: {err}"))?;
    let latest = found.version().to_string();

    if compare_versions(VERSION, &latest) != Ordering::Less {
        let detail = if latest == VERSION {
            String::new()
        } else {
            let label = match channel {
                Channel::Stable => "stable release",
                Channel::Beta => "release",
            };
            format!(" (the newest {label} is {latest})")
        };
        progress.say(&format!("vibest {VERSION} is up to date{detail}"));
        return Ok(None);
    }

    let temp_dir = TempUpdateDir::create()
        .map_err(|err| format!("UpdateError: could not create temp dir: {err}"))?;
    let stage_dir = temp_dir.path().join("stage");
    progress.stage(&format!("Downloading vibest {latest}…"));

    let stage_err = match &found {
        ResolvedRelease::Npm { version } => {
            let argv = stage_command(self_exe, temp_dir.path(), version, platform);
            run_captured(&argv)
                .await
                .err()
                .map(|detail| format!("it could not be fetched ({}: {detail})", argv.join(" ")))
        }
        ResolvedRelease::Curl(info) => {
            let archive_path = temp_dir.path().join(&info.archive_name);
            let version = info.version.clone();
            let mut last_percent: Option<u64> = None;
            let mut report_progress = |state: DownloadProgress| {
                if let Some(total) = state.total_bytes.filter(|size| *size > 0) {
                    let percent = (state.downloaded_bytes * 100) / total;
                    if last_percent != Some(percent) {
                        last_percent = Some(percent);
                        progress.detail(&format!(
                            "Downloading vibest {version}… {percent}% of {}",
                            format_megabytes(total)
                        ));
                    }
                }
            };
            let downloaded = download_and_verify(
                &http,
                &info.archive_url,
                &info.checksums_url,
                &info.archive_name,
                &archive_path,
                &mut report_progress,
            )
            .await;
            let fetch_result = match downloaded {
                Ok(_) => Ok(()),
                Err(UpdateError::Http {
                    ref url,
                    ref message,
                }) if url == &info.checksums_url
                    && message == "no vibest release is published there yet" =>
                {
                    download_file(
                        &http,
                        &info.archive_url,
                        &archive_path,
                        &mut report_progress,
                    )
                    .await
                    .map(|_| ())
                }
                Err(error) => Err(error),
            };
            fetch_result
                .and_then(|()| extract_tar_gz(&archive_path, &stage_dir).map(|_| ()))
                .err()
                .map(|error| format!("it could not be fetched ({error})"))
        }
    };

    let staged_bin = match &found {
        ResolvedRelease::Npm { .. } => temp_dir.path().join("node_modules/.bin/vibest"),
        ResolvedRelease::Curl(_) => stage_dir.join("bin/vibest"),
    };
    let staged_cmd = vec![staged_bin.to_string_lossy().into_owned()];

    let cannot = match stage_err {
        Some(err) => Some(err),
        None => {
            progress.stage(&format!("Verifying vibest {latest}…"));
            let reported = probe_version_display(&staged_cmd).await;
            if reported != latest {
                Some(format!(
                    "the vibest fetched reports {reported}, not {latest}"
                ))
            } else {
                import_check_error(&staged_cmd, home, &latest).await
            }
        }
    };

    if let Some(reason) = cannot {
        let running = client.ping().await.ok();
        let kept = match &running {
            Some(info) => format!("{} was not stopped and keeps working", described(info)),
            None => "no vibestd was running, and none was started".to_string(),
        };
        let next = if let Some(ref info) = running
            && reason.contains("SchemaMismatch")
        {
            replace_anyway(&socket, ping_pid(info), "vibest update")
        } else {
            "Once that is fixed, run vibest update again".to_string()
        };
        return Err(format!(
            "UpdateError: vibest {latest} cannot take over: {reason}. Nothing was installed: vibest {VERSION} stays, and {kept}. {next}"
        ));
    }

    progress.stage(&format!("Installing vibest {latest}…"));
    match method {
        InstallMethod::Curl { share_dir } => {
            let bin_dir = resolve_curl_bin_dir(share_dir);
            install_versioned_layout(&stage_dir, &latest, share_dir, &bin_dir, true)
                .await
                .map_err(|err| {
                    format!(
                        "UpdateError: installing vibest {latest} failed ({err}); vibestd not touched"
                    )
                })?;
            progress.say(&format!("vibest {latest} installed (was {VERSION})"));
            let target = DaemonTarget {
                version: latest.clone(),
                command: vec![
                    share_dir
                        .join("versions")
                        .join(&latest)
                        .join("bin")
                        .join("vibest")
                        .to_string_lossy()
                        .into_owned(),
                ],
            };
            let back = format!(
                "ln -sfn {} \"$(cat {} 2>/dev/null || echo ~/.local/bin)/vibest\"",
                shell_quote(&self_cmd[0]),
                shell_quote(&share_dir.join("bin").to_string_lossy())
            );
            Ok(Some((target, back)))
        }
        InstallMethod::Npm(_) => {
            let argv = upgrade_command(self_exe, &latest, platform);
            if let Err(detail) = run_captured(&argv).await {
                return Err(format!(
                    "UpdateError: installing vibest {latest} failed ({}: {detail}); vibestd not touched",
                    argv.join(" ")
                ));
            }
            progress.say(&format!("vibest {latest} installed (was {VERSION})"));
            let target = DaemonTarget {
                version: latest,
                command: self_cmd.to_vec(),
            };
            let back = upgrade_command(self_exe, VERSION, platform)
                .iter()
                .map(|arg| shell_quote(arg))
                .collect::<Vec<_>>()
                .join(" ");
            Ok(Some((target, back)))
        }
        InstallMethod::DevCheckout => Ok(None),
    }
}

async fn run_async(command: &UpdateCommand) -> Result<(), String> {
    check_user_only("update")?;

    if command.beta && command.stable {
        return Err(
            "UpdateError: --beta and --stable choose opposite channels; pass one".to_string(),
        );
    }

    if let Some(after_pid) = command.restart_agents_after {
        return restart_agents(VERSION, command.yes, RestartCaller::Update, after_pid).await;
    }

    let mut progress = ProgressLine::new();
    let self_cmd = self_command()?;
    let self_exe = PathBuf::from(&self_cmd[0]);
    let method = detect_install_method(&self_cmd, Some(&self_exe));
    let home = vibest_home();
    let socket = socket_path_in(&home);
    let client = Client::unix(&socket).map_err(|err| err.to_string())?;

    let mut target = DaemonTarget {
        version: VERSION.to_string(),
        command: self_cmd.clone(),
    };
    let mut back: Option<String> = None;

    if method == InstallMethod::DevCheckout {
        write_stdout_line(&format!(
            "this vibest ({}) was not installed by npm or install.sh; nothing to install.",
            self_cmd.join(" ")
        ));
    } else {
        let channel = if command.beta {
            Channel::Beta
        } else if command.stable {
            Channel::Stable
        } else {
            channel_of(VERSION)
        };
        if let Some((installed_target, rollback_cmd)) = stage_and_install(
            &method,
            &self_cmd,
            &self_exe,
            channel,
            &home,
            &client,
            &mut progress,
        )
        .await?
        {
            target = installed_target;
            back = Some(rollback_cmd);
        }
    }

    for finding in extra_vibests().await {
        if finding.mark == FindingMark::Problem {
            progress.say(&format!(
                "warning: {}; remove it with: {}",
                finding.text,
                finding.fix.as_deref().unwrap_or("")
            ));
        }
    }

    let running = client.ping().await.ok();
    let plan = daemon_plan(running.as_ref(), &target.version, &target.command);
    if plan.action == DaemonPlanAction::None {
        return Ok(());
    }

    let daemon_failure = match plan.action {
        DaemonPlanAction::Handoff => {
            progress.stage("Handing over vibestd…");
            let running_ping = running.as_ref().expect("running ping for handoff");
            match handoff_daemon(&home, &client, running_ping, &target).await {
                Ok(()) => {
                    progress.say("vibestd handed over; agents kept running");
                    None
                }
                Err(message) => Some(message),
            }
        }
        DaemonPlanAction::Restart => {
            progress.clear();
            replace_for_update(&target).await.err()
        }
        DaemonPlanAction::Keep | DaemonPlanAction::None => None,
    };

    if let Some(failed) = daemon_failure {
        let rollback = back
            .map(|cmd| format!(". To go back to vibest {VERSION} instead: {cmd}"))
            .unwrap_or_default();
        return Err(format!(
            "UpdateError: vibest {}: {failed}{rollback}",
            target.version
        ));
    }

    let serving = client.ping().await.ok();
    progress.clear();

    if target.version != VERSION
        && serving
            .as_ref()
            .is_some_and(|info| info.version == target.version)
    {
        let mut child_argv = target.command.clone();
        child_argv.push("update".to_string());
        child_argv.push("--restart-agents-after".to_string());
        child_argv.push(std::process::id().to_string());
        if command.yes {
            child_argv.push("--yes".to_string());
        }
        return run_inherit(&child_argv).await.map_err(|err| {
            format!(
                "UpdateError: {err}. vibest {} is installed and vibestd runs it; to restart the agents still on the old integration, run vibest update again",
                target.version
            )
        });
    }

    restart_agents(
        &target.version,
        command.yes,
        RestartCaller::Update,
        std::process::id(),
    )
    .await
}

pub fn run(command: &UpdateCommand) -> DispatchOutcome {
    match block_on(run_async(command)) {
        Ok(()) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        Err(message) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}
