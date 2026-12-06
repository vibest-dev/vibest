use std::process::ExitCode;

use vibest_api::Client;
use vibest_api::types::{
    HarnessInstallRequest, HarnessSetupQuery, HarnessSetupResponse, HarnessSetupResponseItem,
    endpoints,
};

use crate::ask::{self, TerminalUi, Ui};
use crate::commands::onboard::{launch_failed, run_user_command};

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
) -> Result<usize, String> {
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
            ui.write_stdout(&format!("{} is set up.", plan.harness));
        } else {
            ui.write_stdout(&format!(
                "{} is unchanged; {} stays unavailable until you run vibest harness setup {}.",
                plan.file, plan.harness, plan.harness
            ));
        }
    }

    Ok(plans.len())
}

pub fn run_setup(only: Option<&str>) -> ExitCode {
    let only_owned = only.map(str::to_owned);
    run_user_command("harness setup", |client, _, _| async move {
        let mut ui = TerminalUi;
        let count = setup_harnesses(&client, &mut ui, only_owned.as_deref()).await?;
        if count == 0 {
            ui.write_stdout(&format!(
                "{} needs no setup.",
                only_owned.as_deref().unwrap_or("Every installed harness")
            ));
        }
        Ok(())
    })
}
