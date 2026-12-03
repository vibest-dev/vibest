mod support;

use std::cmp::Ordering;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use vibest_api::{Client, ensure_server, socket_path_in, vibest_home};
use vibest_api_types::{PROTOCOL, PingResult};
use vibest_update::{
    Channel, DownloadProgress, FindingMark, InstallMethod, PlatformTarget, ReleaseConfig,
    ResolvedRelease, build_http_client, channel_of, compare_versions, detect_install_method,
    detect_platform_target, download_and_verify, extra_vibests, extract_tar_gz, format_megabytes,
    install_versioned_layout, link_version, resolve_latest, shell_quote, update_command,
};

use self::support::{
    ProgressLine, TempUpdateDir, check_writable, resolve_curl_bin_dir, run_inherit,
    take_update_lock,
};
use crate::VERSION;
use crate::caller::check_user_only;
use crate::commands::server::ping_protocol;
use crate::commands::server::replace::{
    ReplaceOutcome, ServerTarget, left_message, replace_server,
};
use crate::commands::server::restart_agents::{RestartCaller, restart_agents};
use crate::commands::server::{
    block_on, described, probe_version_display, self_command, server_options_for_target,
};
use crate::parse::Values;
use crate::rpc::{write_stderr_line, write_stdout_line};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ServerPlanAction {
    None,
    Keep,
    Replace,
}

pub fn server_plan(
    ping: Option<&PingResult>,
    target_version: &str,
    target_command: &[String],
) -> ServerPlanAction {
    let Some(info) = ping else {
        return ServerPlanAction::None;
    };
    if ping_protocol(info) == Some(PROTOCOL)
        && info.version == target_version
        && info.command.as_deref() == Some(target_command)
    {
        ServerPlanAction::Keep
    } else {
        ServerPlanAction::Replace
    }
}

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

async fn newer_release(
    method: &InstallMethod,
    platform: &PlatformTarget,
    channel: Channel,
    progress: &mut ProgressLine,
) -> Result<Option<ResolvedRelease>, String> {
    progress.stage("Checking for a newer vibest…");
    let config = ReleaseConfig::from_env();
    let http = build_http_client(config.timeout).map_err(|err| format!("UpdateError: {err}"))?;
    let found = resolve_latest(&http, method, channel, &config, platform)
        .await
        .map_err(|err| format!("UpdateError: {err}"))?;
    let latest = found.version().to_string();

    if compare_versions(VERSION, &latest) == Ordering::Less {
        return Ok(Some(found));
    }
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
    Ok(None)
}

async fn refuse_package_manager_update(
    method: &InstallMethod,
    platform: &PlatformTarget,
    self_exe: &Path,
    channel: Channel,
    progress: &mut ProgressLine,
) -> Result<(), String> {
    let Some(found) = newer_release(method, platform, channel, progress).await? else {
        return Ok(());
    };
    let latest = found.version();
    Err(format!(
        "UpdateError: vibest {latest} is out, and this vibest ({}) belongs to a package manager, so vibest does not replace it. Update it with: {}, then run vibest update again to move vibestd and the agents onto it. Nothing was installed",
        self_exe.display(),
        update_command(self_exe, latest, platform)
    ))
}

async fn install_curl(
    method: &InstallMethod,
    platform: &PlatformTarget,
    share_dir: &Path,
    self_cmd: &[String],
    channel: Channel,
    client: &Client,
    progress: &mut ProgressLine,
) -> Result<Option<(ServerTarget, Rollback)>, String> {
    let Some(ResolvedRelease::Curl(info)) =
        newer_release(method, platform, channel, progress).await?
    else {
        return Ok(None);
    };
    let latest = info.version.clone();
    let config = ReleaseConfig::from_env();
    let http = build_http_client(config.timeout).map_err(|err| format!("UpdateError: {err}"))?;

    let bin_dir = resolve_curl_bin_dir(share_dir);
    let versions_dir = share_dir.join("versions");
    let not_writable = |dir: &Path, err: std::io::Error| {
        format!(
            "UpdateError: vibest {latest} is out, but {} is not writable by you ({err}), so vibest cannot install it there. Run vibest update as the user who installed vibest, or install vibest again with install.sh where you can write. Nothing was installed",
            dir.display()
        )
    };
    let temp_dir =
        TempUpdateDir::create_in(&versions_dir).map_err(|err| not_writable(&versions_dir, err))?;
    check_writable(&bin_dir).map_err(|err| not_writable(&bin_dir, err))?;
    let stage_dir = temp_dir.path().join("stage");
    progress.stage(&format!("Downloading vibest {latest}…"));

    let archive_path = temp_dir.path().join(&info.archive_name);
    let mut last_percent: Option<u64> = None;
    let mut report_progress = |state: DownloadProgress| {
        if let Some(total) = state.total_bytes.filter(|size| *size > 0) {
            let percent = (state.downloaded_bytes * 100) / total;
            if last_percent != Some(percent) {
                last_percent = Some(percent);
                progress.detail(&format!(
                    "Downloading vibest {latest}… {percent}% of {}",
                    format_megabytes(total)
                ));
            }
        }
    };
    let stage_err = download_and_verify(
        &http,
        &info.archive_url,
        &info.checksums_url,
        &info.archive_name,
        &archive_path,
        &mut report_progress,
    )
    .await
    .and_then(|_| extract_tar_gz(&archive_path, &stage_dir).map(|_| ()))
    .err()
    .map(|error| format!("it could not be fetched ({error})"));

    let staged_cmd = vec![stage_dir.join("bin/vibest").to_string_lossy().into_owned()];
    let cannot = match stage_err {
        Some(err) => Some(err),
        None => {
            progress.stage(&format!("Verifying vibest {latest}…"));
            let reported = probe_version_display(&staged_cmd).await;
            (reported != latest)
                .then(|| format!("the vibest fetched reports {reported}, not {latest}"))
        }
    };

    if let Some(reason) = cannot {
        let running = client.ping().await.ok();
        let kept = match &running {
            Some(info) => format!("{} was not stopped and keeps working", described(info)),
            None => "no vibestd was running, and none was started".to_string(),
        };
        return Err(format!(
            "UpdateError: vibest {latest} cannot take over: {reason}. Nothing was installed: vibest {VERSION} stays, and {kept}. Once that is fixed, run vibest update again"
        ));
    }

    progress.stage(&format!("Installing vibest {latest}…"));
    install_versioned_layout(&stage_dir, &latest, share_dir, &bin_dir, false)
        .await
        .map_err(|err| {
            format!("UpdateError: installing vibest {latest} failed ({err}); vibestd not touched")
        })?;
    progress.say(&format!("vibest {latest} installed (was {VERSION})"));
    let target = ServerTarget {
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
    let rollback = Rollback {
        share_dir: share_dir.to_path_buf(),
        bin_dir,
        previous_bin: PathBuf::from(&self_cmd[0]),
    };
    Ok(Some((target, rollback)))
}

fn detected_platform() -> Result<&'static PlatformTarget, String> {
    detect_platform_target().map_err(|err| format!("UpdateError: {err}"))
}

struct Rollback {
    share_dir: PathBuf,
    bin_dir: PathBuf,
    previous_bin: PathBuf,
}

impl Rollback {
    fn link(&self) -> PathBuf {
        self.bin_dir.join("vibest")
    }

    fn by_hand(&self) -> String {
        format!(
            "ln -sfn {} {}",
            shell_quote(&self.previous_bin.to_string_lossy()),
            shell_quote(&self.link().to_string_lossy())
        )
    }

    async fn undo(&self, old: Option<&PingResult>, home: &Path) -> String {
        let link = self.link();
        if let Err(err) = link_version(&self.share_dir, &self.bin_dir, &self.previous_bin, VERSION)
        {
            return format!(
                "Rolling back failed: {} could not link to vibest {VERSION} again ({err}). To go back by hand: {}, then vibest server start",
                link.display(),
                self.by_hand()
            );
        }
        let Some(command) = old.and_then(|ping| ping.command.clone()) else {
            return format!(
                "Rolled back: {} links to vibest {VERSION} again. Start vibestd with: vibest server start",
                link.display()
            );
        };
        let started_from = [self.previous_bin.to_string_lossy().into_owned()];
        let started = match server_options_for_target(home, &command, &started_from) {
            Ok(options) => ensure_server(&options).await.map_err(|err| err.to_string()),
            Err(err) => Err(err.to_string()),
        };
        match started {
            Ok(ping) => format!(
                "Rolled back: {} links to vibest {VERSION} again, and {} runs again",
                link.display(),
                described(&ping)
            ),
            Err(err) => format!(
                "Rolled back: {} links to vibest {VERSION} again, but the old vibestd did not start either ({err}). Start it with: vibest server start",
                link.display()
            ),
        }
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

    let home = vibest_home();
    let _lock = take_update_lock(&home)?;
    let mut progress = ProgressLine::new();
    let self_cmd = self_command()?;
    let self_exe = PathBuf::from(&self_cmd[0]);
    let method = detect_install_method(&self_cmd, Some(&self_exe));
    let socket = socket_path_in(&home);
    let client = Client::unix(&socket).map_err(|err| err.to_string())?;

    let mut target = ServerTarget {
        version: VERSION.to_string(),
        command: self_cmd.clone(),
    };
    let mut rollback: Option<Rollback> = None;

    let channel = if command.beta {
        Channel::Beta
    } else if command.stable {
        Channel::Stable
    } else {
        channel_of(VERSION)
    };
    match &method {
        InstallMethod::DevCheckout => write_stdout_line(&format!(
            "this vibest ({}) was not installed by npm or install.sh; nothing to install.",
            self_cmd.join(" ")
        )),
        InstallMethod::Npm(_) => {
            refuse_package_manager_update(
                &method,
                detected_platform()?,
                &self_exe,
                channel,
                &mut progress,
            )
            .await?;
        }
        InstallMethod::Curl { share_dir } => {
            if let Some((installed_target, installed_rollback)) = install_curl(
                &method,
                detected_platform()?,
                share_dir,
                &self_cmd,
                channel,
                &client,
                &mut progress,
            )
            .await?
            {
                target = installed_target;
                rollback = Some(installed_rollback);
            }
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
    match server_plan(running.as_ref(), &target.version, &target.command) {
        ServerPlanAction::None => return Ok(()),
        ServerPlanAction::Keep => {}
        ServerPlanAction::Replace => {
            progress.clear();
            if let Err(failed) = replace_server(&target, &self_cmd, false).await {
                let head = format!(
                    "UpdateError: vibest {}: {}. {}",
                    target.version,
                    left_message(failed.outcome),
                    failed.message
                );
                return Err(match (&rollback, failed.outcome) {
                    (Some(rollback), ReplaceOutcome::NotStarted) => {
                        format!("{head}. {}", rollback.undo(running.as_ref(), &home).await)
                    }
                    (Some(rollback), _) => format!(
                        "{head}. To go back to vibest {VERSION} instead: {}",
                        rollback.by_hand()
                    ),
                    (None, _) => format!(
                        "{head}. See {}/vibestd.log and vibest server status; to start vibestd: vibest server start",
                        home.display()
                    ),
                });
            }
            write_stdout_line("vibestd replaced; agents kept running");
        }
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

pub fn run(command: &UpdateCommand) -> ExitCode {
    match block_on(run_async(command)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}
