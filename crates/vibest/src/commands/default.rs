use std::collections::BTreeMap;
use std::env;
use std::ffi::OsString;
use std::fs;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command as ProcessCommand, ExitCode};

use vibest_api::types::{
    PingResult, SessionAttachRequest, SessionAttachResponse, SessionAttachResponsePlace,
    SessionAttachResponseRunning, SessionClaimRequest, SessionClaimResponse, SessionLaunchRequest,
    SessionLaunchResponse, capabilities, endpoints,
};
use vibest_api::{ApiError, Client};
use vibest_update::update_notice_message;

use crate::ask::{TerminalUi, Ui};
use crate::caller::non_empty_env;
use crate::commands::onboard::{
    ChooseRuntimeOptions, OnboardEnv, attach_command, choose_harness, choose_runtime, find_hc_in,
    launch_failed, run_user_server, saved_setting_in,
};
use crate::rpc::write_stderr_line;

const DEFAULT_AGENT: &str = "coordinator";
pub const NO_RUNTIME_DETECTED: &str = "no runtime was detected in this environment";

#[derive(Debug, Clone, Default, PartialEq, Eq, clap::Args)]
pub struct DefaultCommand {
    #[arg(
        long = "new",
        help = "Start a new conversation instead of reopening the current one"
    )]
    pub fresh: bool,
    #[arg(
        long,
        help = "The harness for the entry session. Leave it out to keep the current one. On a project's first start, leave it out to use Claude when Claude can start"
    )]
    pub harness: Option<String>,
    #[arg(
        long,
        help = "The provider for --model. Used only when you pass it; leaving it out does not keep the previous one"
    )]
    pub provider: Option<String>,
    #[arg(
        long,
        help = "The model for the entry session. Used only when you pass it. Leaving it out, including with --new, does not keep the previous model"
    )]
    pub model: Option<String>,
    #[arg(
        long,
        help = "The agent definition a new entry conversation runs as (default coordinator; see vibest agent ls). A conversation keeps the agent it started with: naming another needs --new"
    )]
    pub agent: Option<String>,
    #[arg(long, help = SESSION_HELP)]
    pub session: Option<String>,
    #[arg(
        short,
        long,
        help = "Open the entry session in a new background pane without attaching to it"
    )]
    pub detach: bool,
    #[arg(
        long,
        help = "The terminal runtime the entry session runs in. Overrides what this terminal's environment detects; required when none is detected"
    )]
    pub runtime: Option<String>,
}

pub const SESSION_HELP: &str = "The runtime's session to use, instead of the one this terminal is in. Bare vibest refuses it inside a runtime's terminal";

pub fn caller_env_from_os<I>(entries: I) -> BTreeMap<String, String>
where
    I: IntoIterator<Item = (OsString, OsString)>,
{
    entries
        .into_iter()
        .filter_map(|(key, value)| Some((key.into_string().ok()?, value.into_string().ok()?)))
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RunningAction {
    Move { session_id: String },
    New,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EntryOutcome {
    Done,
    Exec {
        file: String,
        args: Vec<String>,
        env: BTreeMap<String, String>,
        chdir: Option<PathBuf>,
    },
}

pub struct EntryContext<'a> {
    pub here: &'a Path,
    pub caller_env: BTreeMap<String, String>,
    pub env_cfg: &'a OnboardEnv,
    pub suppress_update_notice: bool,
    pub pid: u32,
}

pub fn resolve_running(
    running: Option<&SessionAttachResponseRunning>,
    ui: &mut dyn Ui,
) -> Result<Option<RunningAction>, String> {
    let Some(running) = running else {
        return Ok(None);
    };

    let where_running = format!(
        "session {} ({}) runs in {}",
        running.session_id, running.harness, running.place
    );

    if !ui.is_interactive() {
        return Err(launch_failed(format!(
            "not starting: {where_running}. Exit it there first, pass --new to start a parallel conversation, or run vibest on an interactive terminal to move it here"
        )));
    }

    let choices = vec![
        "Move it to this terminal".to_string(),
        "Start a new parallel conversation".to_string(),
        "Cancel".to_string(),
    ];
    let prompt = format!(
        "Session {} ({}) runs in {}.",
        running.session_id, running.harness, running.place
    );

    match ui.ask_choice(&prompt, &choices) {
        Some(0) => Ok(Some(RunningAction::Move {
            session_id: running.session_id.clone(),
        })),
        Some(1) => Ok(Some(RunningAction::New)),
        _ => Err(launch_failed(format!("not starting: {where_running}"))),
    }
}

async fn send_attach(
    client: &Client,
    cmd: &DefaultCommand,
    caller_env: &BTreeMap<String, String>,
    runtime: Option<String>,
    agent: &str,
    agent_named: bool,
) -> Result<SessionAttachResponse, ApiError> {
    client
        .post_json(
            endpoints::SESSION_ATTACH.path,
            &SessionAttachRequest {
                caller_env: caller_env.clone(),
                runtime,
                session_id: None,
                fresh: Some(cmd.fresh),
                detach: cmd.detach.then_some(true),
                agent: agent_named.then(|| agent.to_string()),
                agent_named: agent_named.then_some(true),
            },
        )
        .await
}

pub async fn run_default_with(
    client: &Client,
    ping: &PingResult,
    cmd: &DefaultCommand,
    ui: &mut dyn Ui,
    ctx: &EntryContext<'_>,
) -> Result<EntryOutcome, String> {
    let latest = ping.update.as_ref().and_then(|u| u.latest.as_deref());
    if let Some(notice) = update_notice_message(crate::VERSION, latest, ctx.suppress_update_notice)
    {
        ui.write_stderr(&notice);
    }

    let agent_named = cmd.agent.is_some();
    let agent = cmd.agent.as_deref().unwrap_or(DEFAULT_AGENT).to_string();

    if agent_named
        && ping
            .capabilities
            .as_ref()
            .and_then(|caps| caps.get(capabilities::AGENTS))
            .copied()
            != Some(true)
    {
        return Err(launch_failed(
            "this vibestd does not take --agent; run vibest update",
        ));
    }

    let (placed, onboarded) = match send_attach(
        client,
        cmd,
        &ctx.caller_env,
        cmd.runtime.clone(),
        &agent,
        agent_named,
    )
    .await
    {
        Ok(found) => (found, false),
        Err(ApiError::Tagged(tagged))
            if cmd.runtime.is_none()
                && tagged.tag == "LaunchFailed"
                && tagged.message.starts_with(NO_RUNTIME_DETECTED) =>
        {
            let Some(chosen) = choose_runtime(
                client,
                ui,
                ctx.env_cfg,
                ChooseRuntimeOptions {
                    reuse: true,
                    save_without_asking: false,
                },
            )
            .await?
            else {
                return Err(launch_failed(format!(
                    "{}; or run vibest onboard",
                    tagged.message
                )));
            };
            let retried = send_attach(
                client,
                cmd,
                &ctx.caller_env,
                Some(chosen),
                &agent,
                agent_named,
            )
            .await
            .map_err(|error| error.to_string())?;
            (retried, true)
        }
        Err(error) => return Err(error.to_string()),
    };

    if let SessionAttachResponsePlace::Terminal { ref runtime, .. } = placed.place {
        if let Some(ref session_name) = cmd.session {
            return Err(launch_failed(format!(
                "--session {session_name} names a runtime's session; inside this {runtime} terminal its own session is used. Run vibest outside it, or drop --session"
            )));
        }
        if !ui.is_interactive() {
            return Err(launch_failed(format!(
                "taking over this {runtime} terminal requires an interactive TTY; pass --detach to start the entry session in a new background pane"
            )));
        }
    }

    let chosen_harness = if cmd.harness.is_some() || agent_named || !onboarded {
        cmd.harness.clone()
    } else if saved_setting_in(&ctx.env_cfg.home, "defaultHarness").is_some()
        || (!cmd.fresh && placed.has_root)
    {
        None
    } else {
        choose_harness(client, ui, ctx.env_cfg, false).await?
    };

    let action = if cmd.fresh {
        None
    } else {
        resolve_running(placed.running.as_ref(), ui)?
    };
    let (effective_fresh, is_move, move_session_id) = match action {
        Some(RunningAction::Move { session_id }) => (cmd.fresh, true, Some(session_id)),
        Some(RunningAction::New) => (true, false, None),
        None => (cmd.fresh, false, None),
    };

    match placed.place {
        SessionAttachResponsePlace::Launch { runtime } => {
            let opened: SessionLaunchResponse = client
                .post_json(
                    endpoints::SESSION_LAUNCH.path,
                    &SessionLaunchRequest {
                        project_id: Some(placed.project_id),
                        session_id: move_session_id,
                        fresh: Some(effective_fresh),
                        r#move: is_move.then_some(true),
                        harness: chosen_harness,
                        provider: cmd.provider.clone(),
                        model: cmd.model.clone(),
                        agent: Some(agent),
                        agent_named: Some(agent_named),
                        focus: Some(!cmd.detach),
                        caller_env: Some(ctx.caller_env.clone()),
                        runtime_session: cmd.session.clone(),
                        runtime: Some(runtime),
                        machine: None,
                    },
                )
                .await
                .map_err(|error| error.to_string())?;

            if let Some(ref routing) = opened.routing {
                ui.write_stderr(&format!("session: {routing}"));
            }
            ui.write_stdout(&format!(
                "session {} is starting in {}",
                opened.session_id, opened.place
            ));

            if cmd.detach {
                return Ok(EntryOutcome::Done);
            }
            let Some(attach) = opened.attach.filter(|argv| !argv.is_empty()) else {
                return Ok(EntryOutcome::Done);
            };
            let hc = find_hc_in(ctx.env_cfg.path_env.as_deref(), &ctx.env_cfg.bin_dir);
            let resolved = attach_command(&attach, hc.as_deref());
            Ok(EntryOutcome::Exec {
                file: resolved[0].clone(),
                args: resolved[1..].to_vec(),
                env: BTreeMap::new(),
                chdir: None,
            })
        }
        SessionAttachResponsePlace::Terminal { runtime, terminal } => {
            let target_dir = PathBuf::from(&placed.directory);
            let chdir = (ctx.here != target_dir.as_path()).then_some(target_dir);

            let started: SessionClaimResponse = client
                .post_json(
                    endpoints::SESSION_CLAIM.path,
                    &SessionClaimRequest {
                        session_id: move_session_id,
                        harness: chosen_harness,
                        agent,
                        agent_named: Some(agent_named),
                        fresh: effective_fresh,
                        r#move: is_move.then_some(true),
                        terminal,
                        runtime: Some(runtime),
                        provider: cmd.provider.clone(),
                        model: cmd.model.clone(),
                        pid: Some(f64::from(ctx.pid)),
                    },
                )
                .await
                .map_err(|error| error.to_string())?;

            if let Some(ref routing) = started.routing {
                ui.write_stderr(&format!("session: {routing}"));
            }

            Ok(EntryOutcome::Exec {
                file: started.command.file,
                args: started.command.args,
                env: started.command.env,
                chdir,
            })
        }
    }
}

fn exec_replace(
    file: &str,
    args: &[String],
    extra_env: &BTreeMap<String, String>,
    chdir: Option<&Path>,
) -> ExitCode {
    if let Some(dir) = chdir
        && let Err(error) = env::set_current_dir(dir)
    {
        write_stderr_line(&launch_failed(format!(
            "failed to chdir to {}: {error}",
            dir.display()
        )));
        return ExitCode::FAILURE;
    }

    let mut command = ProcessCommand::new(file);
    command.args(args);
    command.env_remove("VIBEST_EXECUTION");
    command.envs(extra_env);
    let error = command.exec();
    write_stderr_line(&launch_failed(format!("failed to exec {file}: {error}")));
    ExitCode::FAILURE
}

pub fn run(cmd: &DefaultCommand) -> ExitCode {
    let outcome = run_user_server("", |client, ping, cwd| async move {
        let here = fs::canonicalize(&cwd).unwrap_or(cwd);
        let env_cfg = OnboardEnv::from_env();
        let ctx = EntryContext {
            here: &here,
            caller_env: caller_env_from_os(env::vars_os()),
            env_cfg: &env_cfg,
            suppress_update_notice: non_empty_env("VIBEST_SESSION_ID").is_some()
                || env::var_os("VIBEST_NO_UPDATE_CHECK").is_some(),
            pid: std::process::id(),
        };
        let mut ui = TerminalUi;
        run_default_with(&client, &ping, cmd, &mut ui, &ctx).await
    });

    match outcome {
        Ok(EntryOutcome::Done) => ExitCode::SUCCESS,
        Ok(EntryOutcome::Exec {
            file,
            args,
            env,
            chdir,
        }) => exec_replace(&file, &args, &env, chdir.as_deref()),
        Err(message) => {
            write_stderr_line(&message);
            ExitCode::FAILURE
        }
    }
}
