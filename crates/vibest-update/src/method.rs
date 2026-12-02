use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::process::Command;

use crate::error::UpdateError;
use crate::release::extract_version_from_output;
use crate::target::PlatformTarget;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PackageManager {
    Bun,
    Pnpm,
    Npm { prefix: PathBuf },
    NpmDefault,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InstallMethod {
    Curl { share_dir: PathBuf },
    Npm(PackageManager),
    DevCheckout,
}

pub fn shell_quote(value: &str) -> String {
    let safe = !value.is_empty()
        && value.bytes().all(|byte| {
            byte.is_ascii_alphanumeric()
                || matches!(
                    byte,
                    b'_' | b'@' | b'%' | b'+' | b'=' | b':' | b',' | b'.' | b'/' | b'-'
                )
        });
    if safe {
        value.to_string()
    } else {
        format!("'{}'", value.replace('\'', "'\\''"))
    }
}

pub fn owner_of(real_path: &Path) -> Option<PackageManager> {
    let text = real_path.to_string_lossy();
    if text.contains("/.bun/install/global/node_modules/") {
        return Some(PackageManager::Bun);
    }
    if text.contains("/.pnpm/") || text.contains("/pnpm/global/") {
        return Some(PackageManager::Pnpm);
    }
    if let Some(index) = text.find("/lib/node_modules/@vibest/")
        && index > 0
    {
        return Some(PackageManager::Npm {
            prefix: PathBuf::from(&text[..index]),
        });
    }
    None
}

pub fn detect_install_method(self_argv: &[String], real_path: Option<&Path>) -> InstallMethod {
    if self_argv.len() != 1 {
        return InstallMethod::DevCheckout;
    }
    let self_str = self_argv[0].as_str();
    let candidate = real_path
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|| self_str.to_string());

    if is_npm_package_path(&candidate) {
        let manager = owner_of(Path::new(&candidate)).unwrap_or(PackageManager::NpmDefault);
        return InstallMethod::Npm(manager);
    }

    if let Some(share_dir) =
        extract_curl_share_dir(self_str).or_else(|| extract_curl_share_dir(&candidate))
    {
        return InstallMethod::Curl { share_dir };
    }

    InstallMethod::DevCheckout
}

pub fn upgrade_command(real_path: &Path, version: &str, target: &PlatformTarget) -> Vec<String> {
    match owner_of(real_path) {
        Some(PackageManager::Bun) => vec![
            "bun".to_string(),
            "add".to_string(),
            "-g".to_string(),
            format!("@vibest/cli@{version}"),
            format!("@vibest/cli-{}@{version}", target.id),
        ],
        Some(PackageManager::Pnpm) => vec![
            "pnpm".to_string(),
            "add".to_string(),
            "-g".to_string(),
            format!("@vibest/cli@{version}"),
        ],
        Some(PackageManager::Npm { prefix }) => vec![
            prefix.join("bin/npm").to_string_lossy().into_owned(),
            "install".to_string(),
            "-g".to_string(),
            "--prefix".to_string(),
            prefix.to_string_lossy().into_owned(),
            format!("@vibest/cli@{version}"),
        ],
        Some(PackageManager::NpmDefault) | None => vec![
            "npm".to_string(),
            "install".to_string(),
            "-g".to_string(),
            format!("@vibest/cli@{version}"),
        ],
    }
}

pub fn stage_command(
    real_path: &Path,
    dir: &Path,
    version: &str,
    target: &PlatformTarget,
) -> Vec<String> {
    let dir_str = dir.to_string_lossy().into_owned();
    match owner_of(real_path) {
        Some(PackageManager::Bun) => vec![
            "bun".to_string(),
            "add".to_string(),
            "--cwd".to_string(),
            dir_str,
            format!("@vibest/cli@{version}"),
            format!("@vibest/cli-{}@{version}", target.id),
        ],
        Some(PackageManager::Pnpm) => vec![
            "pnpm".to_string(),
            "add".to_string(),
            "--dir".to_string(),
            dir_str,
            format!("@vibest/cli@{version}"),
        ],
        Some(PackageManager::Npm { prefix }) => vec![
            prefix.join("bin/npm").to_string_lossy().into_owned(),
            "install".to_string(),
            "--prefix".to_string(),
            dir_str,
            format!("@vibest/cli@{version}"),
        ],
        Some(PackageManager::NpmDefault) | None => vec![
            "npm".to_string(),
            "install".to_string(),
            "--prefix".to_string(),
            dir_str,
            format!("@vibest/cli@{version}"),
        ],
    }
}

pub fn remove_command(link: &Path, real_path: &Path) -> String {
    match owner_of(real_path) {
        Some(PackageManager::Bun) => "bun remove -g @vibest/cli".to_string(),
        Some(PackageManager::Pnpm) => "pnpm remove -g @vibest/cli".to_string(),
        Some(PackageManager::Npm { prefix }) => {
            let npm_bin = prefix.join("bin/npm").to_string_lossy().into_owned();
            let prefix_str = prefix.to_string_lossy().into_owned();
            format!(
                "{} uninstall -g --prefix {} @vibest/cli",
                shell_quote(&npm_bin),
                shell_quote(&prefix_str)
            )
        }
        Some(PackageManager::NpmDefault) | None => {
            format!("rm {}", shell_quote(&link.to_string_lossy()))
        }
    }
}

pub async fn probe_binary_version(
    argv: &[String],
    timeout: Duration,
) -> Result<String, UpdateError> {
    let Some((program, rest)) = argv.split_first() else {
        return Err(UpdateError::ProbeFailed("empty command".to_string()));
    };
    let mut command = Command::new(program);
    command
        .args(rest)
        .arg("--version")
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = tokio::time::timeout(timeout, command.output())
        .await
        .map_err(|_| UpdateError::ProbeFailed(format!("no answer in {}s", timeout.as_secs())))?
        .map_err(|err| UpdateError::ProbeFailed(err.to_string()))?;

    if !output.status.success() {
        return Err(UpdateError::ProbeFailed(command_failure_detail(&output)));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    extract_version_from_output(&stdout).ok_or_else(|| {
        let preview: String = stdout.trim().chars().take(80).collect();
        UpdateError::ProbeFailed(format!("{preview:?}"))
    })
}

pub async fn run_import_check(
    argv: &[String],
    vibest_home: &Path,
    version: &str,
    timeout: Duration,
) -> Result<(), UpdateError> {
    let Some((program, rest)) = argv.split_first() else {
        return Err(UpdateError::ImportCheckFailed {
            version: version.to_string(),
            detail: "empty command".to_string(),
        });
    };
    let mut command = Command::new(program);
    command
        .args(rest)
        .args(["daemon", "import-check"])
        .current_dir("/")
        .env("VIBEST_HOME", vibest_home)
        .env_remove("VIBEST_SESSION_ID")
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = tokio::time::timeout(timeout, command.output())
        .await
        .map_err(|_| UpdateError::ImportCheckFailed {
            version: version.to_string(),
            detail: format!("no answer in {}s", timeout.as_secs()),
        })??;

    if output.status.success() {
        return Ok(());
    }
    Err(UpdateError::ImportCheckFailed {
        version: version.to_string(),
        detail: command_failure_detail(&output),
    })
}

fn command_failure_detail(output: &std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !stderr.is_empty() {
        return stderr;
    }
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !stdout.is_empty() {
        return stdout;
    }
    format!("exit {}", output.status.code().unwrap_or(1))
}

fn is_npm_package_path(path: &str) -> bool {
    if path.contains("/.pnpm/@vibest+cli") {
        return true;
    }
    let Some(pos) = path.find("/node_modules/@vibest/cli") else {
        return false;
    };
    let rest = &path[pos + "/node_modules/@vibest/cli".len()..];
    rest.is_empty() || rest.starts_with('-') || rest.starts_with('/')
}

fn extract_curl_share_dir(path: &str) -> Option<PathBuf> {
    let without_bin = path.strip_suffix("/bin/vibest")?;
    let (share, version_segment) = without_bin.rsplit_once("/versions/")?;
    if share.is_empty() || version_segment.is_empty() || version_segment.contains('/') {
        return None;
    }
    Some(PathBuf::from(share))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::target::find_target;

    #[test]
    fn detects_curl_npm_and_dev_checkout_install_methods() {
        assert_eq!(
            detect_install_method(
                &["/Users/me/.local/bin/vibest".to_string()],
                Some(Path::new(
                    "/Users/me/.local/share/vibest/versions/0.1.0/bin/vibest"
                )),
            ),
            InstallMethod::Curl {
                share_dir: PathBuf::from("/Users/me/.local/share/vibest"),
            }
        );

        assert_eq!(
            detect_install_method(
                &["/opt/homebrew/bin/vibest".to_string()],
                Some(Path::new(
                    "/opt/homebrew/lib/node_modules/@vibest/cli-darwin-arm64/bin/vibest"
                )),
            ),
            InstallMethod::Npm(PackageManager::Npm {
                prefix: PathBuf::from("/opt/homebrew"),
            })
        );

        assert_eq!(
            detect_install_method(
                &["/Users/me/.bun/bin/vibest".to_string()],
                Some(Path::new(
                    "/Users/me/.bun/install/global/node_modules/@vibest/cli/bin/vibest"
                )),
            ),
            InstallMethod::Npm(PackageManager::Bun)
        );

        assert_eq!(
            detect_install_method(
                &["/Users/me/Library/pnpm/vibest".to_string()],
                Some(Path::new(
                    "/Users/me/Library/pnpm/global/5/.pnpm/@vibest+cli@0.1.0/node_modules/@vibest/cli/bin/vibest"
                )),
            ),
            InstallMethod::Npm(PackageManager::Pnpm)
        );

        assert_eq!(
            detect_install_method(
                &["bun".to_string(), "packages/cli/src/main.ts".to_string()],
                None,
            ),
            InstallMethod::DevCheckout
        );

        assert_eq!(
            detect_install_method(&["/tmp/repo/target/debug/vibest".to_string()], None),
            InstallMethod::DevCheckout
        );
    }

    #[test]
    fn builds_package_manager_upgrade_stage_and_remove_commands() {
        let target = find_target("darwin-arm64").unwrap();
        let bun_real = Path::new("/u/.bun/install/global/node_modules/@vibest/cli/bin/vibest");
        assert_eq!(
            upgrade_command(bun_real, "0.2.0", target),
            vec![
                "bun",
                "add",
                "-g",
                "@vibest/cli@0.2.0",
                "@vibest/cli-darwin-arm64@0.2.0"
            ]
        );
        assert_eq!(
            stage_command(bun_real, Path::new("/tmp/s"), "0.2.0", target),
            vec![
                "bun",
                "add",
                "--cwd",
                "/tmp/s",
                "@vibest/cli@0.2.0",
                "@vibest/cli-darwin-arm64@0.2.0"
            ]
        );
        assert_eq!(
            remove_command(Path::new("/u/.bun/bin/vibest"), bun_real),
            "bun remove -g @vibest/cli"
        );

        let npm_real = Path::new("/opt/my node/lib/node_modules/@vibest/cli/bin/vibest");
        assert_eq!(
            remove_command(Path::new("/opt/my node/bin/vibest"), npm_real),
            "'/opt/my node/bin/npm' uninstall -g --prefix '/opt/my node' @vibest/cli"
        );

        assert_eq!(
            remove_command(
                Path::new("/Users/me/.local/bin/vibest"),
                Path::new("/Users/me/.local/share/vibest/versions/0.1.0/bin/vibest")
            ),
            "rm /Users/me/.local/bin/vibest"
        );
    }
}
