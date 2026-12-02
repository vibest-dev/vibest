use std::env;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::error::UpdateError;
use crate::method::{probe_binary_version, remove_command};

const PROBE_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FindingMark {
    Ok,
    Problem,
    Note,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Finding {
    pub mark: FindingMark,
    pub text: String,
    pub fix: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PathVibest {
    pub link: PathBuf,
    pub real: PathBuf,
}

pub fn find_vibests_on_path(path_env: &str) -> Vec<PathVibest> {
    let mut found: Vec<PathVibest> = Vec::new();
    for dir in env::split_paths(path_env) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let link = dir.join("vibest");
        let Ok(real) = fs::canonicalize(&link) else {
            continue;
        };
        if !real.is_file() {
            continue;
        }
        if !found.iter().any(|entry| entry.real == real) {
            found.push(PathVibest { link, real });
        }
    }
    found
}

pub async fn extra_vibests_in_path(path_env: &str) -> Vec<Finding> {
    let found = find_vibests_on_path(path_env);
    if found.len() < 2 {
        return Vec::new();
    }

    let mut handles = Vec::with_capacity(found.len());
    for entry in &found {
        let argv = vec![entry.link.to_string_lossy().into_owned()];
        handles.push(tokio::spawn(async move {
            match probe_binary_version(&argv, PROBE_TIMEOUT).await {
                Ok(version) => version,
                Err(UpdateError::ProbeFailed(reason)) => format!("unreadable ({reason})"),
                Err(err) => format!("unreadable ({err})"),
            }
        }));
    }

    let mut findings = Vec::with_capacity(found.len());
    for (index, (entry, handle)) in found.iter().zip(handles).enumerate() {
        let version = match handle.await {
            Ok(version) => version,
            Err(err) => format!("unreadable ({err})"),
        };
        if index == 0 {
            findings.push(Finding {
                mark: FindingMark::Note,
                text: format!(
                    "{} {} runs as vibest; {} more on PATH",
                    entry.link.display(),
                    version,
                    found.len() - 1
                ),
                fix: None,
            });
        } else {
            findings.push(Finding {
                mark: FindingMark::Problem,
                text: format!(
                    "{} {} is also on PATH, behind the first",
                    entry.link.display(),
                    version
                ),
                fix: Some(remove_command(&entry.link, &entry.real)),
            });
        }
    }
    findings
}

pub async fn extra_vibests() -> Vec<Finding> {
    let path_env = env::var("PATH").unwrap_or_default();
    extra_vibests_in_path(&path_env).await
}
