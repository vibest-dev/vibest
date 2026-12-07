pub mod format;

use std::path::Path;
use std::process::ExitCode;
use std::time::Duration;

use vibest_api::types::{
    capabilities, endpoints, AgentListResponse, CodemodeDeclarationsQuery,
    CodemodeDeclarationsResponse, HarnessListResponse, PingResult, PluginListResponseItem,
    PluginListResponseItemStatus, ProjectInfoQuery, ProjectInfoResponse,
    ProjectListResponse, RuntimeDoctorRequest, RuntimeDoctorResponse, ServerConcurrencyResponse,
    ServerRequestsResponse, PROTOCOL,
};
use vibest_api::{
    ensure_server, socket_path_in, vibest_home, ApiError, CallerHeaders, Client, ServerOptions,
};
use vibest_update::{extra_vibests, is_outdated, update_notice_from_env, Finding, FindingMark};

pub use self::format::{
    agent_definition_findings, doctor_verdict, plain_harness_problem, render_report,
    runtime_sections, DoctorSection,
};
use crate::commands::server::{block_on, ping_pid, ping_protocol};
use crate::rpc::{write_stderr_line, write_stdout_line};
use crate::VERSION;

const DOCTOR_QUERY_TIMEOUT: Duration = Duration::from_secs(120);

async fn project_findings(client: &Client) -> Vec<Finding> {
    let cwd = std::env::current_dir()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| ".".to_string());
    let cli = client.with_headers(CallerHeaders::cli(cwd));
    let Ok(projects) = cli
        .get_json::<ProjectListResponse>(endpoints::PROJECT_LIST.path)
        .await
    else {
        return Vec::new();
    };
    let mut findings = Vec::new();

    for project in projects {
        let Ok(info) = cli
            .get_json_query::<ProjectInfoQuery, ProjectInfoResponse>(
                endpoints::PROJECT_INFO.path,
                &ProjectInfoQuery {
                    directory: Some(project.directory),
                },
            )
            .await
        else {
            continue;
        };
        if let Some(problem) = info.problem.as_deref() {
            findings.push(Finding {
                mark: FindingMark::Problem,
                text: problem.to_string(),
                fix: Some(
                    "move the files from memories/ into memory/, then remove memories/".to_string(),
                ),
            });
        }
    }

    findings
}

fn harness_note(why: &str) -> Finding {
    Finding {
        mark: FindingMark::Note,
        text: format!("not checked: vibestd {why}"),
        fix: None,
    }
}

fn format_pid_suffix(ping: &PingResult) -> String {
    match ping_pid(ping) {
        Some(pid) => format!(" (pid {pid})"),
        None => String::new(),
    }
}

fn format_number(value: f64) -> String {
    if value.is_finite() && value.fract() == 0.0 {
        format!("{}", value as i64)
    } else {
        value.to_string()
    }
}

fn start_error_message(error: ApiError) -> String {
    match error {
        ApiError::ServerUnavailable { message, .. } => message,
        other => other.to_string(),
    }
}

async fn check_server(home: &Path, client: &Client) -> (Vec<Finding>, Option<PingResult>) {
    let mut findings = Vec::new();
    let mut ping = client.ping().await.ok();

    if ping.is_none() {
        let start_result = match ServerOptions::from_env() {
            Ok(options) => ensure_server(&options).await,
            Err(error) => Err(error),
        };
        match start_result {
            Ok(started) => {
                ping = Some(started);
                findings.push(Finding {
                    mark: FindingMark::Note,
                    text: "was not running; started it".to_string(),
                    fix: None,
                });
            }
            Err(error) => {
                findings.push(Finding {
                    mark: FindingMark::Problem,
                    text: format!(
                        "not running and did not start: {}",
                        start_error_message(error)
                    ),
                    fix: Some(format!("see {}/vibestd.log", home.display())),
                });
            }
        }
    }

    if let Some(ref info) = ping {
        let pid_suffix = format_pid_suffix(info);
        if ping_protocol(info) != Some(PROTOCOL) {
            findings.push(Finding {
                mark: FindingMark::Problem,
                text: format!(
                    "running {}{pid_suffix}, a build this vibest {VERSION} cannot talk to; runtimes and plugins are not checked",
                    info.version
                ),
                fix: Some("vibest server restart".to_string()),
            });
        } else {
            findings.push(Finding {
                mark: FindingMark::Ok,
                text: format!("running {}{pid_suffix}", info.version),
                fix: None,
            });
            if info.version != VERSION {
                findings.push(Finding {
                    mark: FindingMark::Note,
                    text: format!(
                        "this vibest is {VERSION}; to run it instead: vibest server restart"
                    ),
                    fix: None,
                });
            }
        }
    }

    (findings, ping)
}

const REQUEST_ROWS: usize = 10;

fn request_findings(rows: &ServerRequestsResponse) -> Vec<Finding> {
    rows.iter()
        .take(REQUEST_ROWS)
        .map(|row| Finding {
            mark: FindingMark::Note,
            text: format!(
                "{:>7}  {} {} {}",
                format_number(row.count),
                row.method,
                row.route,
                format_number(row.status)
            ),
            fix: None,
        })
        .collect()
}

fn plugin_findings(loaded: Option<&[PluginListResponseItem]>) -> Vec<Finding> {
    let Some(all) = loaded else {
        return vec![Finding {
            mark: FindingMark::Note,
            text: "vibestd did not list its plugins".to_string(),
            fix: None,
        }];
    };
    let mut findings = Vec::new();
    let active: Vec<&str> = all
        .iter()
        .filter(|plugin| plugin.status == PluginListResponseItemStatus::Active)
        .map(|plugin| plugin.id.as_str())
        .collect();
    if !active.is_empty() {
        findings.push(Finding {
            mark: FindingMark::Ok,
            text: format!("active: {}", active.join(", ")),
            fix: None,
        });
    }
    for plugin in all
        .iter()
        .filter(|plugin| plugin.status == PluginListResponseItemStatus::Failed)
    {
        findings.push(Finding {
            mark: FindingMark::Problem,
            text: format!(
                "{}: {}",
                plugin.id,
                plugin.error.as_deref().unwrap_or("failed")
            ),
            fix: Some(format!("fix or remove {}", plugin.source)),
        });
    }
    findings
}

async fn check_harnesses(
    client: &Client,
    ping: Option<&PingResult>,
    talks: bool,
) -> (DoctorSection, Vec<String>, usize) {
    let mut usable = Vec::new();
    let mut width = 0usize;

    let findings = if !talks {
        let why = match ping {
            None => "is not running".to_string(),
            Some(info) => format!(
                "speaks protocol {}",
                ping_protocol(info)
                    .map(|proto| proto.to_string())
                    .unwrap_or_else(|| "undefined".to_string())
            ),
        };
        vec![harness_note(&why)]
    } else if let Ok(rows) = client
        .get_json::<HarnessListResponse>(endpoints::HARNESS_LIST.path)
        .await
    {
        width = rows
            .iter()
            .map(|row| row.harness.chars().count())
            .max()
            .unwrap_or(0);
        usable = rows
            .iter()
            .filter(|row| row.problem.is_none())
            .map(|row| row.harness.clone())
            .collect();
        rows.iter()
            .map(|row| match row.problem.as_deref() {
                None => {
                    let default_model = row
                        .models
                        .iter()
                        .find(|model| model.default)
                        .map(|model| model.model.as_str())
                        .unwrap_or("chosen by the harness");
                    Finding {
                        mark: FindingMark::Ok,
                        text: format!(
                            "{:<width$}  {} models, default {default_model}",
                            row.harness,
                            row.models.len()
                        ),
                        fix: None,
                    }
                }
                Some(problem) => Finding {
                    mark: FindingMark::Problem,
                    text: format!(
                        "{:<width$}  {}",
                        row.harness,
                        plain_harness_problem(&row.harness, problem)
                    ),
                    fix: row
                        .update
                        .as_ref()
                        .filter(|_| is_outdated(row.version.as_deref(), row.min_version.as_deref()))
                        .map(|argv| argv.join(" ")),
                },
            })
            .collect()
    } else {
        vec![harness_note("did not answer")]
    };

    (
        DoctorSection {
            title: "Coding agents (the harnesses vibest starts)".to_string(),
            findings,
        },
        usable,
        width,
    )
}

async fn run_async() -> ExitCode {
    let home = vibest_home();
    let socket = socket_path_in(&home);
    let Ok(client) = Client::unix(&socket).map(|c| c.with_timeout(DOCTOR_QUERY_TIMEOUT)) else {
        write_stderr_line(&format!(
            "vibest: could not create client for {}",
            socket.display()
        ));
        return ExitCode::FAILURE;
    };

    let mut sections = Vec::new();
    let installs = extra_vibests().await;
    if !installs.is_empty() {
        sections.push(DoctorSection {
            title: "Installs (vibest on PATH)".to_string(),
            findings: installs,
        });
    }

    let (server_findings, ping) = check_server(&home, &client).await;
    let talks = ping
        .as_ref()
        .is_some_and(|info| ping_protocol(info) == Some(PROTOCOL));
    sections.push(DoctorSection {
        title: "Background service (vibestd)".to_string(),
        findings: server_findings,
    });

    let (harness_section, usable, width) = check_harnesses(&client, ping.as_ref(), talks).await;
    sections.push(harness_section);

    if talks {
        let has_agents = ping
            .as_ref()
            .and_then(|info| info.capabilities.as_ref())
            .and_then(|caps| caps.get(capabilities::AGENTS))
            .copied()
            == Some(true);

        let (runtimes, concurrency, agents_listing, loaded, codemode, requests) = tokio::join!(
            async {
                client
                    .post_json::<RuntimeDoctorRequest, RuntimeDoctorResponse>(
                        endpoints::RUNTIME_DOCTOR.path,
                        &RuntimeDoctorRequest { harnesses: usable },
                    )
                    .await
                    .ok()
            },
            async {
                client
                    .get_json::<ServerConcurrencyResponse>(endpoints::SERVER_CONCURRENCY.path)
                    .await
                    .ok()
            },
            async {
                if has_agents {
                    client
                        .get_json::<AgentListResponse>(endpoints::AGENT_LIST.path)
                        .await
                        .ok()
                } else {
                    None
                }
            },
            async {
                client
                    .get_json::<Vec<PluginListResponseItem>>(endpoints::PLUGIN_LIST.path)
                    .await
                    .ok()
            },
            async {
                let cwd = std::env::current_dir()
                    .map(|path| path.to_string_lossy().into_owned())
                    .unwrap_or_else(|_| ".".to_string());
                client
                    .with_headers(CallerHeaders::cli(cwd))
                    .get_json_query::<_, CodemodeDeclarationsResponse>(
                        endpoints::CODEMODE_DECLARATIONS.path,
                        &CodemodeDeclarationsQuery {
                            directory: None,
                            server: Some("vibest".to_string()),
                        },
                    )
                    .await
                    .ok()
            },
            async {
                client
                    .get_json::<ServerRequestsResponse>(endpoints::SERVER_REQUESTS.path)
                    .await
                    .ok()
            },
        );

        if runtimes.as_ref().is_none_or(Vec::is_empty) {
            sections.push(DoctorSection {
                title: "Runtimes (where agents run)".to_string(),
                findings: vec![Finding {
                    mark: FindingMark::Problem,
                    text: if runtimes.is_none() {
                        "vibestd did not list its runtimes".to_string()
                    } else {
                        "none loaded; agents have nowhere to run".to_string()
                    },
                    fix: None,
                }],
            });
        }
        if let Some(rows) = runtimes.as_deref() {
            sections.extend(runtime_sections(rows, width));
        }

        if let Some(concurrency) = concurrency {
            let mut findings = Vec::new();
            if let Some(max) = concurrency.max {
                findings.push(Finding {
                    mark: FindingMark::Ok,
                    text: format!(
                        "at most {} live harness processes on this machine",
                        format_number(max)
                    ),
                    fix: None,
                });
            }
            let config_path = home.join("vibest.json");
            for problem in concurrency.problems {
                findings.push(Finding {
                    mark: FindingMark::Problem,
                    text: problem,
                    fix: Some(format!("fix the rule in {}", config_path.display())),
                });
            }
            for note in concurrency.unsupported {
                findings.push(Finding {
                    mark: FindingMark::Note,
                    text: note,
                    fix: None,
                });
            }
            if !findings.is_empty() {
                sections.push(DoctorSection {
                    title: "Concurrency (vibest.json)".to_string(),
                    findings,
                });
            }
        }

        let codemode_problems = codemode
            .map(|declared| declared.problems)
            .unwrap_or_default();
        if !codemode_problems.is_empty() {
            let config_path = home.join("vibest.json");
            sections.push(DoctorSection {
                title: "CodeMode (vibest.json)".to_string(),
                findings: codemode_problems
                    .into_iter()
                    .map(|problem| Finding {
                        mark: FindingMark::Problem,
                        text: problem,
                        fix: Some(format!("fix codemode.vibest in {}", config_path.display())),
                    })
                    .collect(),
            });
        }

        sections.push(DoctorSection {
            title: "Agent definitions".to_string(),
            findings: agent_definition_findings(has_agents, agents_listing.as_ref()),
        });

        sections.push(DoctorSection {
            title: "Plugins".to_string(),
            findings: plugin_findings(loaded.as_deref()),
        });

        let projects = project_findings(&client).await;
        if !projects.is_empty() {
            sections.push(DoctorSection {
                title: "Projects".to_string(),
                findings: projects,
            });
        }

        if let Some(rows) = requests.filter(|rows| !rows.is_empty()) {
            sections.push(DoctorSection {
                title: "Requests since vibestd started (most frequent)".to_string(),
                findings: request_findings(&rows),
            });
        }
    }

    write_stdout_line(&render_report(VERSION, &sections));

    let notice_ping = client.ping().await.ok().or(ping);
    let latest = notice_ping
        .as_ref()
        .and_then(|info| info.update.as_ref())
        .and_then(|update| update.latest.as_deref());
    if let Some(notice) = update_notice_from_env(VERSION, latest) {
        write_stderr_line(&notice);
    }

    ExitCode::SUCCESS
}

pub fn run() -> ExitCode {
    block_on(run_async())
}
