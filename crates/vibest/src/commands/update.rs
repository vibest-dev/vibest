mod support;

use std::cmp::Ordering;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use vibest_api::types::{PROTOCOL, PingResult};
use vibest_api::{Client, ensure_server, socket_path_in, vibest_home};
use vibest_update::{
    Channel, Checksum, DownloadProgress, FindingMark, GlobalBin, InstallMethod, PackageInstall,
    PlatformTarget, ReleaseConfig, ResolvedRelease, build_http_client, channel_of,
    compare_versions, detect_install_method, detect_platform_target, download_and_verify,
    extra_vibests, extract_tar_gz, format_megabytes, install_command, install_versioned_layout,
    link_version, resolve_latest, shell_quote,
};

use self::support::{
    ProgressLine, TempUpdateDir, check_writable, make_writable, resolve_curl_bin_dir, run_captured,
    run_inherit, take_update_lock,
};
use crate::VERSION;
use crate::caller::{check_user_only, non_empty_env};
use crate::commands::server::ping_protocol;
use crate::commands::server::replace::{
    ReplaceOutcome, ServerTarget, left_message, replace_server,
};
use crate::commands::server::restart_agents::{RestartCaller, restart_agents};
use crate::commands::server::{
    block_on, described, probe_version_display, self_command, server_options_for_target,
};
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

#[derive(Debug, Clone, PartialEq, Eq, clap::Args)]
pub struct UpdateCommand {
    #[arg(long, help = "Update to the newest release, beta or stable")]
    pub beta: bool,
    #[arg(long, help = "Update to the newest stable release only")]
    pub stable: bool,
    #[arg(
        long,
        help = "Restart agents still on the old version without asking. For a shell with no terminal"
    )]
    pub yes: bool,
    #[arg(long, hide = true, value_parser = crate::endpoint::integer, allow_negative_numbers = true)]
    pub restart_agents_after: Option<i64>,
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

async fn install_with_package_manager(
    method: &InstallMethod,
    platform: &PlatformTarget,
    self_exe: &Path,
    channel: Channel,
    client: &Client,
    progress: &mut ProgressLine,
) -> Result<Option<Handover>, String> {
    let Some(found) = newer_release(method, platform, channel, progress).await? else {
        return Ok(None);
    };
    let latest = found.version().to_string();
    let install = install_command(self_exe, &latest, platform);
    let shown = install.shown();
    progress.stage(&format!("Installing vibest {latest}: {shown}…"));
    let ran = run_captured(&install.program, &install.args, &install.env).await;
    let entry = match ran {
        Ok(_) => installed_entry(&install).await,
        Err(output) => Err(format!("failed:\n{output}\n")),
    };
    match entry {
        Ok(entry) => {
            progress.say(&format!("vibest {latest} installed (was {VERSION})"));
            Ok(Some(Handover { entry, latest }))
        }
        Err(reason) => {
            let kept = match client.ping().await.ok() {
                Some(info) => format!("{} was not stopped and keeps working", described(&info)),
                None => "no vibestd was running, and none was started".to_string(),
            };
            let now = probe_version_display(&[self_exe.to_string_lossy().into_owned()]).await;
            Err(format!(
                "UpdateError: {shown} {reason}. {} reports {now}, and {kept}.{} Once that is fixed, run vibest update again",
                self_exe.display(),
                permission_fix(&shown, &reason)
            ))
        }
    }
}

struct Handover {
    entry: PathBuf,
    latest: String,
}

const HANDED_OVER: &str = "VIBEST_UPDATE_INSTALLED";

fn check_handed_over(self_cmd: &[String]) -> Result<(), String> {
    let expected = non_empty_env(HANDED_OVER);
    forget_handed_over();
    match expected {
        Some(expected) if expected != VERSION => Err(format!(
            "UpdateError: the package manager finished installing vibest {expected}, but the vibest it links ({}) is {VERSION}, so it installed {expected} somewhere else. Nothing else was changed: vibestd was not touched",
            self_cmd.join(" ")
        )),
        _ => Ok(()),
    }
}

fn forget_handed_over() {
    unsafe { std::env::remove_var(HANDED_OVER) }
}

fn permission_fix(shown: &str, output: &str) -> String {
    let lower = output.to_ascii_lowercase();
    if lower.contains("eacces") || lower.contains("permission denied") {
        format!(
            " It may not write there as you; install it as root with: sudo {shown}, then run vibest update to move vibestd and the agents onto it."
        )
    } else {
        String::new()
    }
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
    let not_writable = |dir: &Path, fix: String, err: std::io::Error| {
        format!(
            "UpdateError: vibest {latest} is out, but {} is not writable by you ({err}), so vibest cannot install it there. Fix it with: {fix}, then run vibest update again; or install vibest again where you can write: {REINSTALL}. Nothing was installed",
            dir.display()
        )
    };
    let versions_owner = if versions_dir.exists() {
        &versions_dir
    } else {
        share_dir
    };
    let temp_dir = TempUpdateDir::create_in(&versions_dir)
        .map_err(|err| not_writable(&versions_dir, make_writable(versions_owner, true), err))?;
    check_writable(&bin_dir)
        .map_err(|err| not_writable(&bin_dir, make_writable(&bin_dir, false), err))?;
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
    let fetched = download_and_verify(
        &http,
        &info.archive_url,
        &info.checksums_url,
        &info.archive_name,
        &archive_path,
        &mut report_progress,
    )
    .await
    .and_then(|(_, checksum)| extract_tar_gz(&archive_path, &stage_dir).map(|_| checksum));
    let stage_err = match fetched {
        Ok(Checksum::Verified) => None,
        Ok(Checksum::Unpublished) => {
            progress.say(&format!(
                "{} lists no SHA-256 for {}, so vibest {latest} is installed without a checksum check",
                info.checksums_url, info.archive_name
            ));
            None
        }
        Err(error) => Some(format!("it could not be fetched ({error})")),
    };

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

async fn installed_entry(install: &PackageInstall) -> Result<PathBuf, String> {
    let dir = match &install.bin {
        GlobalBin::Dir(dir) => dir.clone(),
        GlobalBin::Ask { args, then } => {
            let answer = run_captured(&install.program, args, &install.env)
                .await
                .map_err(|output| {
                    format!(
                        "{} {} did not say where it links vibest ({output})",
                        install.program,
                        args.join(" ")
                    )
                })?;
            PathBuf::from(answer.trim()).join(then)
        }
    };
    Ok(dir.join("vibest"))
}

const REINSTALL: &str =
    "curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh";

async fn installed_vibest(method: &InstallMethod, self_exe: &Path) -> Option<PathBuf> {
    match method {
        InstallMethod::Curl { share_dir } => Some(resolve_curl_bin_dir(share_dir).join("vibest")),
        InstallMethod::Npm(_) => {
            let install = install_command(self_exe, VERSION, detect_platform_target().ok()?);
            installed_entry(&install).await.ok()
        }
        InstallMethod::DevCheckout => None,
    }
}

fn hand_over(handover: &Handover, yes: bool) -> String {
    let entry = &handover.entry;
    let mut handed = std::process::Command::new(entry);
    handed.arg("update").env(HANDED_OVER, &handover.latest);
    if yes {
        handed.arg("--yes");
    }
    let error = handed.exec();
    format!(
        "UpdateError: the new vibest is installed, but {} could not be started ({error}); run vibest update again to move vibestd and the agents onto it",
        entry.display()
    )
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

    if let Some(after_pid) = command
        .restart_agents_after
        .and_then(|pid| u32::try_from(pid).ok())
    {
        return restart_agents(VERSION, command.yes, RestartCaller::Update, after_pid).await;
    }

    let home = vibest_home();
    let mut progress = ProgressLine::new();
    let (lock, waited) = take_update_lock(&home, &mut progress)?;
    let self_cmd = self_command()?;
    check_handed_over(&self_cmd)?;
    let self_exe = PathBuf::from(&self_cmd[0]);
    let method = detect_install_method(&self_cmd, Some(&self_exe));
    if waited && let Some(entry) = installed_vibest(&method, &self_exe).await {
        drop(lock);
        progress.clear();
        let mut again = std::process::Command::new(&entry);
        again.args(std::env::args_os().skip(1));
        let error = again.exec();
        return Err(format!(
            "UpdateError: the other vibest update ended, but {} could not be started ({error}); run vibest update again",
            entry.display()
        ));
    }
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
            if let Some(handover) = install_with_package_manager(
                &method,
                detected_platform()?,
                &self_exe,
                channel,
                &client,
                &mut progress,
            )
            .await?
            {
                drop(lock);
                progress.clear();
                return Err(hand_over(&handover, command.yes));
            }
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
    if command
        .restart_agents_after
        .is_some_and(|pid| u32::try_from(pid).is_err())
    {
        write_stderr_line("vibest: invalid command arguments");
        return ExitCode::from(2);
    }
    match block_on(run_async(command)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::permission_fix;

    #[test]
    fn a_denied_package_manager_names_the_sudo_command() {
        let shown = "npm install -g --prefix /usr/local @vibest/cli@0.2.0";
        assert_eq!(
            permission_fix(shown, "npm error code EACCES\nnpm error syscall mkdir"),
            format!(
                " It may not write there as you; install it as root with: sudo {shown}, then run vibest update to move vibestd and the agents onto it."
            )
        );
        assert_eq!(permission_fix(shown, "npm error code E404"), "");
    }
}
