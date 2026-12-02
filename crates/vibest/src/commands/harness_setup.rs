use std::process::{Command as ProcessCommand, ExitCode, Stdio};

use vibest_api::Client;
use vibest_api_types::{
    HarnessInstallRequest, HarnessListResponse, HarnessListResponseItem, HarnessSetupQuery,
    HarnessSetupResponse, HarnessSetupResponseItem, endpoints,
};
use vibest_update::is_outdated;

use crate::ask;
use crate::caller::check_user_only;
use crate::commands::onboard::{
    TerminalUi, Ui, block_on, cli_headers_from_cwd, connect_daemon, launch_failed,
};
use crate::rpc::{DispatchOutcome, write_stderr_line};

#[derive(Debug, Clone, PartialEq)]
pub struct SetupOutcome {
    pub plans: Vec<HarnessSetupResponseItem>,
    pub ready: Vec<String>,
}

fn show_plan(plan: &HarnessSetupResponseItem, ui: &mut dyn Ui) {
    let verb = if plan.before.is_none() {
        "creates"
    } else {
        "changes"
    };
    let mut lines = vec![
        format!("{}: {}.", plan.harness, plan.description),
        format!("This {verb} {}:", plan.file),
        format!("--- {}", plan.file),
        format!("+++ {}", plan.file),
    ];
    lines.extend(ask::line_diff(
        plan.before.as_deref().unwrap_or(""),
        &plan.after,
    ));
    ui.write_stdout(&lines.join("\n"));
}

pub async fn setup_harnesses(
    client: &Client,
    ui: &mut dyn Ui,
    only: Option<&str>,
) -> Result<SetupOutcome, String> {
    let plans: HarnessSetupResponse = client
        .get_json_query(
            endpoints::HARNESS_SETUP.path,
            &HarnessSetupQuery {
                harness: only.map(str::to_owned),
            },
        )
        .await
        .map_err(|error| error.to_string())?;

    if !plans.is_empty() && !ui.is_interactive() {
        let names = plans
            .iter()
            .map(|plan| plan.harness.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        return Err(launch_failed(format!(
            "setting up {names} changes a file outside vibest and asks first: run vibest harness setup on an interactive terminal"
        )));
    }

    let mut ready = Vec::new();
    for plan in &plans {
        show_plan(plan, ui);
        if ui.ask_confirm(&format!("Apply this change to {}?", plan.file), false) {
            client
                .post_no_content(
                    endpoints::HARNESS_INSTALL.path,
                    &HarnessInstallRequest {
                        harness: plan.harness.clone(),
                        reviewed: plan.before.clone(),
                    },
                )
                .await
                .map_err(|error| error.to_string())?;
            ready.push(plan.harness.clone());
            ui.write_stdout(&format!("{} is set up.", plan.harness));
        } else {
            ui.write_stdout(&format!(
                "{} is unchanged; {} stays unavailable until you run vibest harness setup {}.",
                plan.file, plan.harness, plan.harness
            ));
        }
    }

    Ok(SetupOutcome { plans, ready })
}

fn run_in_terminal(argv: &[String]) -> i32 {
    let Some((file, rest)) = argv.split_first() else {
        return -1;
    };
    ProcessCommand::new(file)
        .args(rest)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status()
        .ok()
        .and_then(|status| status.code())
        .unwrap_or(-1)
}

fn row_is_outdated(row: Option<&HarnessListResponseItem>) -> bool {
    row.is_some_and(|item| is_outdated(item.version.as_deref(), item.min_version.as_deref()))
}

async fn offer_update(
    client: &Client,
    ui: &mut dyn Ui,
    row: &HarnessListResponseItem,
) -> Result<(), String> {
    let wanted = match &row.min_version {
        None => String::new(),
        Some(min) => format!(" -> >= {min}"),
    };
    ui.write_stdout(&format!(
        "{}: {}{wanted}",
        row.harness,
        row.version.as_deref().unwrap_or("version unknown")
    ));

    let Some(update_cmd) = row.update.as_deref().filter(|argv| !argv.is_empty()) else {
        ui.write_stdout(&format!(
            "vibest knows no update command for {}; update it yourself.",
            row.harness
        ));
        return Ok(());
    };

    let command = update_cmd.join(" ");
    if !ui.ask_confirm(&format!("Run {command}?"), false) {
        ui.write_stdout(&format!("{} is unchanged.", row.harness));
        return Ok(());
    }

    let code = run_in_terminal(update_cmd);
    if code != 0 {
        return Err(launch_failed(format!("{command} failed (exit {code})")));
    }

    let refreshed: HarnessListResponse = client
        .get_json(endpoints::HARNESS_LIST.path)
        .await
        .map_err(|error| error.to_string())?;
    let after = refreshed.iter().find(|item| item.harness == row.harness);
    let now = after
        .and_then(|item| item.version.as_deref())
        .unwrap_or("version unknown");
    if row_is_outdated(after) {
        return Err(launch_failed(format!(
            "{} is now {now}, still older than {}",
            row.harness,
            row.min_version.as_deref().unwrap_or("")
        )));
    }

    ui.write_stdout(&format!("{} is now {now}.", row.harness));
    Ok(())
}

pub async fn update_harnesses(
    client: &Client,
    ui: &mut dyn Ui,
    only: Option<&str>,
) -> Result<Vec<HarnessListResponseItem>, String> {
    if !ui.is_interactive() {
        return Err(launch_failed(
            "vibest harness update runs a harness's own update command and asks first: run it on an interactive terminal",
        ));
    }

    let rows: HarnessListResponse = client
        .get_json(endpoints::HARNESS_LIST.path)
        .await
        .map_err(|error| error.to_string())?;

    let targets: Vec<HarnessListResponseItem> = match only {
        Some(name) => match rows.into_iter().find(|row| row.harness == name) {
            Some(found) => vec![found],
            None => {
                return Err(launch_failed(format!(
                    "no harness named {name}; see vibest harness ls"
                )));
            }
        },
        None => rows
            .into_iter()
            .filter(|row| row_is_outdated(Some(row)))
            .collect(),
    };

    for row in &targets {
        offer_update(client, ui, row).await?;
    }

    Ok(targets)
}

pub fn run_setup(only: Option<&str>) -> DispatchOutcome {
    if let Err(message) = check_user_only("harness setup") {
        write_stderr_line(&message);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let only_owned = only.map(str::to_owned);
    let result = block_on(async {
        let headers = cli_headers_from_cwd()?;
        let (client, _) = connect_daemon(headers).await?;
        let mut ui = TerminalUi;
        let outcome = setup_harnesses(&client, &mut ui, only_owned.as_deref()).await?;
        if outcome.plans.is_empty() {
            ui.write_stdout(&format!(
                "{} needs no setup.",
                only_owned.as_deref().unwrap_or("Every installed harness")
            ));
        }
        Ok::<(), String>(())
    });

    match result {
        Ok(Ok(())) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        Ok(Err(message)) | Err(message) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}

pub fn run_update(only: Option<&str>) -> DispatchOutcome {
    if let Err(message) = check_user_only("harness update") {
        write_stderr_line(&message);
        return DispatchOutcome::Exit(ExitCode::FAILURE);
    }

    let only_owned = only.map(str::to_owned);
    let result = block_on(async {
        let headers = cli_headers_from_cwd()?;
        let (client, _) = connect_daemon(headers).await?;
        let mut ui = TerminalUi;
        let targets = update_harnesses(&client, &mut ui, only_owned.as_deref()).await?;
        if targets.is_empty() {
            ui.write_stdout("Every installed harness meets its minimum version.");
        }
        Ok::<(), String>(())
    });

    match result {
        Ok(Ok(())) => DispatchOutcome::Exit(ExitCode::SUCCESS),
        Ok(Err(message)) | Err(message) => {
            write_stderr_line(&message);
            DispatchOutcome::Exit(ExitCode::FAILURE)
        }
    }
}
