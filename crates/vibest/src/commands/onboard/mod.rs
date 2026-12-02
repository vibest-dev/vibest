mod config;
mod daemon;
mod runtime;

use std::path::PathBuf;
use std::process::ExitCode;

use vibest_api::{Client, vibest_home};
use vibest_api_types::{HarnessListResponse, endpoints};

use crate::ask;
use crate::caller::{check_user_only, non_empty_env};
use crate::commands::harness_setup::setup_harnesses;
use crate::rpc::{DispatchOutcome, write_stderr_line, write_stdout_line};

pub use self::config::{save_setting_in, saved_setting_in, strip_jsonc};
pub use self::daemon::{
    block_on, check_protocol, cli_headers_from_cwd, connect_daemon, launch_failed,
};
pub use self::runtime::{
    attach_command, available_runtimes, ensure_runtime, ensure_runtime_with, find_hc_in,
    install_hc, runtime_label,
};

pub const HC_INSTALL_VERSION: &str = "0.1.22";
pub const HC: &str = "hc";
pub const DEFAULT_HERDR_RELEASES_URL: &str = "https://releases.herdr.dev";

pub trait Ui {
    fn is_interactive(&self) -> bool;
    fn ask_choice(&mut self, prompt: &str, choices: &[String]) -> Option<usize>;
    fn ask_confirm(&mut self, prompt: &str, default_yes: bool) -> bool;
    fn write_stdout(&mut self, line: &str);
    fn write_stderr(&mut self, line: &str);
}

pub struct TerminalUi;

impl Ui for TerminalUi {
    fn is_interactive(&self) -> bool {
        ask::is_interactive()
    }

    fn ask_choice(&mut self, prompt: &str, choices: &[String]) -> Option<usize> {
        ask::ask_choice(prompt, choices)
    }

    fn ask_confirm(&mut self, prompt: &str, default_yes: bool) -> bool {
        ask::ask_confirm(prompt, default_yes)
    }

    fn write_stdout(&mut self, line: &str) {
        write_stdout_line(line);
    }

    fn write_stderr(&mut self, line: &str) {
        write_stderr_line(line);
    }
}

#[derive(Debug, Clone)]
pub struct OnboardEnv {
    pub home: PathBuf,
    pub path_env: Option<String>,
    pub bin_dir: PathBuf,
    pub hc_version: String,
    pub releases_url: String,
}

fn local_bin_from(hc_install_dir: Option<String>, home_env: Option<String>) -> PathBuf {
    if let Some(dir) = hc_install_dir {
        return PathBuf::from(dir);
    }
    PathBuf::from(home_env.unwrap_or_default())
        .join(".local")
        .join("bin")
}

impl OnboardEnv {
    pub fn from_env() -> Self {
        let home = vibest_home();
        let path_env = non_empty_env("PATH");
        let bin_dir = local_bin_from(non_empty_env("HC_INSTALL_DIR"), non_empty_env("HOME"));
        let hc_version =
            non_empty_env("HC_VERSION").unwrap_or_else(|| HC_INSTALL_VERSION.to_string());
        let releases_url = non_empty_env("HERDR_RELEASES_URL")
            .unwrap_or_else(|| DEFAULT_HERDR_RELEASES_URL.to_string())
            .trim_end_matches('/')
            .to_string();
        Self {
            home,
            path_env,
            bin_dir,
            hc_version,
            releases_url,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AvailableRuntime {
    pub kind: String,
    pub online: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChooseRuntimeOptions {
    pub reuse: bool,
    pub save_without_asking: bool,
}

pub async fn choose_runtime(
    client: &Client,
    ui: &mut dyn Ui,
    env_cfg: &OnboardEnv,
    options: ChooseRuntimeOptions,
) -> Result<Option<String>, String> {
    let saved = if options.reuse {
        saved_setting_in(&env_cfg.home, "defaultRuntime")
    } else {
        None
    };
    let interactive = ui.is_interactive();

    if let Some(ref saved_kind) = saved
        && !interactive
    {
        ensure_runtime(client, saved_kind, env_cfg).await?;
        return Ok(Some(saved_kind.clone()));
    }

    let found = available_runtimes(client, env_cfg)
        .await
        .map_err(|error| error.to_string())?;

    if let Some(ref saved_kind) = saved
        && found.iter().any(|row| row.kind == *saved_kind)
    {
        ensure_runtime(client, saved_kind, env_cfg).await?;
        return Ok(Some(saved_kind.clone()));
    }

    if !interactive {
        return Ok(None);
    }

    if found.is_empty() {
        let installed = install_hc(client, ui, env_cfg).await?;
        save_setting_in(&env_cfg.home, "defaultRuntime", &installed, ui)?;
        return Ok(Some(installed));
    }

    let picked = if found.len() == 1 {
        found[0].kind.clone()
    } else {
        let labels: Vec<String> = found
            .iter()
            .map(|row| runtime_label(&row.kind).to_string())
            .collect();
        match ui.ask_choice("Where should vibest run its agents?", &labels) {
            None => return Err(launch_failed("no runtime chosen; pass --runtime")),
            Some(index) => found[index].kind.clone(),
        }
    };

    ensure_runtime(client, &picked, env_cfg).await?;

    let should_save = options.save_without_asking
        || (found.len() > 1
            && ui.ask_confirm(
                &format!(
                    "Save {} as your default runtime for plain terminals?",
                    runtime_label(&picked)
                ),
                true,
            ));
    if should_save {
        save_setting_in(&env_cfg.home, "defaultRuntime", &picked, ui)?;
    }

    Ok(Some(picked))
}

pub async fn choose_harness(
    client: &Client,
    ui: &mut dyn Ui,
    env_cfg: &OnboardEnv,
    save_without_asking: bool,
) -> Result<Option<String>, String> {
    let rows: HarnessListResponse = client
        .get_json(endpoints::HARNESS_LIST.path)
        .await
        .map_err(|error| error.to_string())?;
    let usable: Vec<String> = rows
        .into_iter()
        .filter(|row| row.problem.is_none())
        .map(|row| row.harness)
        .collect();

    if usable.len() <= 1 || !ui.is_interactive() {
        if usable.len() == 1 && save_without_asking {
            save_setting_in(&env_cfg.home, "defaultHarness", &usable[0], ui)?;
        }
        return Ok(if usable.len() == 1 {
            Some(usable[0].clone())
        } else {
            None
        });
    }

    let Some(index) = ui.ask_choice("Choose a coding agent:", &usable) else {
        return Err(launch_failed("no coding agent chosen; pass --harness"));
    };
    let picked = usable[index].clone();

    let should_save = save_without_asking
        || ui.ask_confirm(
            &format!("Save {picked} as your default coding agent?"),
            true,
        );
    if should_save {
        save_setting_in(&env_cfg.home, "defaultHarness", &picked, ui)?;
    }

    Ok(Some(picked))
}

pub async fn run_onboard_with(
    client: &Client,
    ui: &mut dyn Ui,
    env_cfg: &OnboardEnv,
) -> Result<(), String> {
    if let Some(current) = saved_setting_in(&env_cfg.home, "defaultRuntime") {
        ui.write_stdout(&format!(
            "Your default runtime is {}.",
            runtime_label(&current)
        ));
    }

    let Some(runtime) = choose_runtime(
        client,
        ui,
        env_cfg,
        ChooseRuntimeOptions {
            reuse: false,
            save_without_asking: true,
        },
    )
    .await?
    else {
        return Err(launch_failed(
            "vibest onboard asks questions: run it on an interactive terminal",
        ));
    };

    setup_harnesses(client, ui, None).await?;
    let harness = choose_harness(client, ui, env_cfg, true).await?;

    let mut summary = vec![
        format!("Runtime: {}", runtime_label(&runtime)),
        format!(
            "Coding agent: {}",
            harness.as_deref().unwrap_or(
                "none is ready; install Claude Code, Pi, Cursor, agy or Grok Build, then run vibest onboard again"
            )
        ),
    ];
    if harness.is_some() {
        summary.push("Ready. Run vibest in any git repository to start.".to_string());
    }
    ui.write_stdout(&summary.join("\n"));
    Ok(())
}

pub fn run() -> DispatchOutcome {
    if let Err(message) = check_user_only("onboard") {
        write_stderr_line(&message);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let result = block_on(async {
        let headers = cli_headers_from_cwd()?;
        let (client, _) = connect_daemon(headers).await?;
        let env_cfg = OnboardEnv::from_env();
        let mut ui = TerminalUi;
        run_onboard_with(&client, &mut ui, &env_cfg).await
    });

    match result {
        Ok(Ok(())) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        Ok(Err(message)) | Err(message) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}
