use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command as ProcessCommand, Stdio};
use std::time::{Duration, Instant};

use vibest_api::{ApiError, Client};
use vibest_api_types::{RuntimeDoctorRequest, RuntimeDoctorResponse, endpoints};
use vibest_update::build_http_client;

use super::daemon::launch_failed;
use super::{AvailableRuntime, HC, OnboardEnv, Ui};

const HC_BINARIES: &[&str] = &["hc", "herdr-core"];
const RUNTIME_ORDER: &[&str] = &[HC, "rex", "herdr"];
const NO_RUNTIME_HELP: &str = "no terminal runtime is installed. Install herdr-core with curl -fsSL https://releases.herdr.dev/core/install.sh | sh, or install Rex or Herdr, then run vibest again";
const HC_POLL_INTERVAL: Duration = Duration::from_millis(250);
const HC_READY_TIMEOUT: Duration = Duration::from_secs(15);
const INSTALLER_FETCH_TIMEOUT: Duration = Duration::from_secs(30);

pub fn runtime_label(kind: &str) -> &str {
    match kind {
        HC => "Current terminal (herdr-core)",
        "rex" => "Rex",
        "herdr" => "Herdr",
        other => other,
    }
}

fn runtime_rank(kind: &str) -> usize {
    RUNTIME_ORDER
        .iter()
        .position(|&entry| entry == kind)
        .unwrap_or(RUNTIME_ORDER.len())
}

fn is_executable_file(path: &Path) -> bool {
    fs::metadata(path)
        .map(|meta| meta.is_file() && (meta.permissions().mode() & 0o111) != 0)
        .unwrap_or(false)
}

pub fn find_hc_in(path_env: Option<&str>, bin_dir: &Path) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = path_env
        .unwrap_or("")
        .split(':')
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
        .collect();
    dirs.push(bin_dir.to_path_buf());

    for dir in dirs {
        for binary in HC_BINARIES {
            let candidate = dir.join(binary);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn attach_command(argv: &[String], hc: Option<&Path>) -> Vec<String> {
    let mut out = argv.to_vec();
    let at = if out.first().map(String::as_str) == Some("env") {
        out.iter()
            .enumerate()
            .skip(1)
            .find(|(_, arg)| !arg.contains('='))
            .map(|(index, _)| index)
    } else {
        (!out.is_empty()).then_some(0)
    };
    if let Some(index) = at
        && out[index] == HC
        && let Some(path) = hc
    {
        out[index] = path.to_string_lossy().into_owned();
    }
    out
}

pub async fn available_runtimes(
    client: &Client,
    env_cfg: &OnboardEnv,
) -> Result<Vec<AvailableRuntime>, ApiError> {
    let rows: RuntimeDoctorResponse = client
        .post_json(
            endpoints::RUNTIME_DOCTOR.path,
            &RuntimeDoctorRequest {
                harnesses: Vec::new(),
            },
        )
        .await?;
    let hc = find_hc_in(env_cfg.path_env.as_deref(), &env_cfg.bin_dir);
    let mut found: Vec<AvailableRuntime> = rows
        .into_iter()
        .filter(|row| {
            row.status == "online" || (row.kind == HC && row.status == "offline" && hc.is_some())
        })
        .map(|row| AvailableRuntime {
            online: row.status == "online",
            kind: row.kind,
        })
        .collect();
    found.sort_by_key(|row| runtime_rank(&row.kind));
    Ok(found)
}

async fn hc_online(client: &Client) -> Result<bool, ApiError> {
    let rows: RuntimeDoctorResponse = client
        .post_json(
            endpoints::RUNTIME_DOCTOR.path,
            &RuntimeDoctorRequest {
                harnesses: Vec::new(),
            },
        )
        .await?;
    Ok(rows
        .iter()
        .any(|row| row.kind == HC && row.status == "online"))
}

fn run_shown(file: &Path, args: &[&str]) -> i32 {
    ProcessCommand::new(file)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status()
        .ok()
        .and_then(|status| status.code())
        .unwrap_or(-1)
}

pub async fn ensure_runtime_with(
    client: &Client,
    kind: &str,
    env_cfg: &OnboardEnv,
    poll_interval: Duration,
    timeout: Duration,
) -> Result<(), String> {
    if kind != HC || hc_online(client).await.map_err(|error| error.to_string())? {
        return Ok(());
    }
    let Some(hc) = find_hc_in(env_cfg.path_env.as_deref(), &env_cfg.bin_dir) else {
        return Err(launch_failed(
            "herdr-core is not running and no hc was found to start it",
        ));
    };

    if run_shown(&hc, &["server", "start"]) != 0 {
        return Err(launch_failed(format!(
            "{} server start failed",
            hc.display()
        )));
    }

    let deadline = Instant::now() + timeout;
    loop {
        if hc_online(client).await.map_err(|error| error.to_string())? {
            return Ok(());
        }
        let now = Instant::now();
        if now >= deadline {
            return Err(launch_failed(format!(
                "herdr-core did not answer after {} server start",
                hc.display()
            )));
        }
        tokio::time::sleep(poll_interval.min(deadline.saturating_duration_since(now))).await;
    }
}

pub async fn ensure_runtime(
    client: &Client,
    kind: &str,
    env_cfg: &OnboardEnv,
) -> Result<(), String> {
    ensure_runtime_with(client, kind, env_cfg, HC_POLL_INTERVAL, HC_READY_TIMEOUT).await
}

async fn fetch_installer_script(url: &str) -> Result<Vec<u8>, String> {
    let http = build_http_client(INSTALLER_FETCH_TIMEOUT)
        .map_err(|error| launch_failed(format!("installing herdr-core failed ({error})")))?;
    let response = http
        .get(url)
        .send()
        .await
        .map_err(|error| launch_failed(format!("installing herdr-core failed ({error})")))?;
    if !response.status().is_success() {
        return Err(launch_failed(format!(
            "installing herdr-core failed (HTTP {})",
            response.status().as_u16()
        )));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| launch_failed(format!("installing herdr-core failed ({error})")))?;
    Ok(bytes.to_vec())
}

fn run_installer_script(script: &[u8], env_cfg: &OnboardEnv) -> i32 {
    let Ok(mut child) = ProcessCommand::new("/bin/sh")
        .stdin(Stdio::piped())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .env("HC_VERSION", &env_cfg.hc_version)
        .env("HC_INSTALL_DIR", &env_cfg.bin_dir)
        .env("HERDR_RELEASES_URL", &env_cfg.releases_url)
        .spawn()
    else {
        return -1;
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(script);
        if !script.ends_with(b"\n") {
            let _ = stdin.write_all(b"\n");
        }
    }
    child
        .wait()
        .ok()
        .and_then(|status| status.code())
        .unwrap_or(-1)
}

pub async fn install_hc(
    client: &Client,
    ui: &mut dyn Ui,
    env_cfg: &OnboardEnv,
) -> Result<String, String> {
    let dir_display = env_cfg.bin_dir.display().to_string();
    let prompt = format!(
        "No terminal runtime was found. Install herdr-core (hc {}) into {dir_display} so vibest can run in this terminal?",
        env_cfg.hc_version
    );
    if !ui.ask_confirm(&prompt, false) {
        return Err(launch_failed(NO_RUNTIME_HELP));
    }

    let script_url = format!("{}/core/install.sh", env_cfg.releases_url);
    let script = fetch_installer_script(&script_url).await?;
    let code = run_installer_script(&script, env_cfg);
    if code != 0 {
        return Err(launch_failed(format!(
            "installing herdr-core failed (exit {code})"
        )));
    }

    ensure_runtime(client, HC, env_cfg).await?;

    let in_path = env_cfg
        .path_env
        .as_deref()
        .unwrap_or("")
        .split(':')
        .any(|entry| entry == dir_display);
    if !in_path {
        ui.write_stdout(&format!(
            "Note: add {dir_display} to your PATH to run hc directly"
        ));
    }

    Ok(HC.to_string())
}
