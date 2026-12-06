use vibest_api::types::{AgentListResponse, RuntimeDoctorResponseItem};
use vibest_update::{Finding, FindingMark};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DoctorSection {
    pub title: String,
    pub findings: Vec<Finding>,
}

fn mark_symbol(mark: FindingMark) -> &'static str {
    match mark {
        FindingMark::Ok => "✓",
        FindingMark::Problem => "✗",
        FindingMark::Note => "·",
    }
}

fn strip_leading_token_phrase<'a>(text: &'a str, phrase: &str) -> &'a str {
    let Some(space_idx) = text.find(char::is_whitespace) else {
        return text;
    };
    if space_idx == 0 {
        return text;
    }
    let after_token = &text[space_idx..];
    if let Some(rest) = after_token.strip_prefix(phrase) {
        return rest;
    }
    text
}

pub fn plain_harness_problem(harness: &str, problem: &str) -> String {
    let failed_prefix = format!("{harness} model discovery failed: ");
    let discovered = problem.strip_prefix(&failed_prefix).unwrap_or(problem);
    let after_first = strip_leading_token_phrase(discovered, " gave no model list: ");
    let reported = strip_leading_token_phrase(after_first, " did not list its models: ");
    if reported.is_empty() {
        problem.to_string()
    } else {
        reported.to_string()
    }
}

pub fn doctor_verdict(findings: &[Finding]) -> String {
    let problems: Vec<&Finding> = findings
        .iter()
        .filter(|finding| finding.mark == FindingMark::Problem)
        .collect();
    if problems.is_empty() {
        return "Ready.".to_string();
    }
    let word = format!(
        "{} problem{}",
        problems.len(),
        if problems.len() == 1 { "" } else { "s" }
    );
    if problems
        .iter()
        .any(|finding| finding.fix.as_deref().is_some_and(|fix| !fix.is_empty()))
    {
        format!("{word}; run the fix lines above.")
    } else {
        format!("{word}.")
    }
}

fn runtime_is_healthy(row: &RuntimeDoctorResponseItem) -> bool {
    row.status == "online" && row.checks.iter().all(|check| check.ok)
}

pub fn runtime_sections(rows: &[RuntimeDoctorResponseItem], width: usize) -> Vec<DoctorSection> {
    let any_healthy = rows.iter().any(runtime_is_healthy);

    rows.iter()
        .map(|row| {
            let failing = if row.status == "online" || !any_healthy {
                FindingMark::Problem
            } else {
                FindingMark::Note
            };
            let mut findings = Vec::new();
            if row.status != "online" {
                findings.push(Finding {
                    mark: failing,
                    text: format!(
                        "{}: {}",
                        row.status,
                        row.reason.as_deref().unwrap_or("unknown")
                    ),
                    fix: None,
                });
            }
            for check in &row.checks {
                let text = match check.subject.as_deref() {
                    Some(subject) if !subject.is_empty() => {
                        format!("{subject:<width$}  {}", check.text)
                    }
                    _ => check.text.clone(),
                };
                findings.push(Finding {
                    mark: if check.ok { FindingMark::Ok } else { failing },
                    text,
                    fix: check.fix.clone().filter(|fix| !fix.is_empty()),
                });
            }
            if findings.is_empty() {
                findings.push(Finding {
                    mark: FindingMark::Ok,
                    text: "online".to_string(),
                    fix: None,
                });
            }
            DoctorSection {
                title: format!("Runtime: {} (where agents run)", row.name),
                findings,
            }
        })
        .collect()
}

pub fn agent_definition_findings(
    listed: bool,
    listing: Option<&AgentListResponse>,
) -> Vec<Finding> {
    if !listed {
        return vec![Finding {
            mark: FindingMark::Problem,
            text: "this vibestd is older and does not list agent definitions".to_string(),
            fix: Some("vibest update".to_string()),
        }];
    }
    let Some(definitions) = listing else {
        return vec![Finding {
            mark: FindingMark::Note,
            text: "vibestd did not list its agent definitions".to_string(),
            fix: None,
        }];
    };
    let mut findings = Vec::with_capacity(1 + definitions.invalid.len());
    findings.push(Finding {
        mark: FindingMark::Ok,
        text: definitions
            .agents
            .iter()
            .map(|agent| agent.id.as_str())
            .collect::<Vec<_>>()
            .join(", "),
        fix: None,
    });
    for invalid in &definitions.invalid {
        let name = invalid.id.as_deref().unwrap_or(&invalid.source);
        findings.push(Finding {
            mark: FindingMark::Problem,
            text: format!("{name}: {}", invalid.error),
            fix: Some(format!("fix or remove {}", invalid.source)),
        });
    }
    findings
}

pub fn render_report(version: &str, sections: &[DoctorSection]) -> String {
    let mut lines = vec![format!("vibest {version}")];
    let mut all_findings = Vec::new();

    for section in sections {
        lines.push(String::new());
        lines.push(section.title.clone());
        for finding in &section.findings {
            lines.push(format!("  {} {}", mark_symbol(finding.mark), finding.text));
            if let Some(fix) = finding.fix.as_deref().filter(|fix| !fix.is_empty()) {
                lines.push(format!("      fix: {fix}"));
            }
            all_findings.push(finding.clone());
        }
    }

    lines.push(String::new());
    lines.push(doctor_verdict(&all_findings));
    lines.join("\n")
}
