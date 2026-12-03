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
    if text.contains("/install/global/node_modules/") {
        return Some(PackageManager::Bun);
    }
    if text.contains("/.pnpm/")
        || text.contains("/pnpm/global/")
        || text.contains("/links/@vibest/cli")
    {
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GlobalBin {
    Dir(PathBuf),
    Ask {
        args: Vec<String>,
        then: &'static str,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageInstall {
    pub program: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub bin: GlobalBin,
}

impl PackageInstall {
    pub fn shown(&self) -> String {
        let env = self
            .env
            .iter()
            .filter(|(name, _)| name != "PATH")
            .map(|(name, value)| format!("{name}={}", shell_quote(value)));
        let argv = std::iter::once(&self.program)
            .chain(&self.args)
            .map(|arg| shell_quote(arg));
        env.chain(argv).collect::<Vec<_>>().join(" ")
    }
}

pub fn install_command(real_path: &Path, version: &str, target: &PlatformTarget) -> PackageInstall {
    let package = format!("@vibest/cli@{version}");
    let text = real_path.to_string_lossy();
    match owner_of(real_path) {
        Some(PackageManager::Bun) => {
            let home = text
                .split_once("/install/global/node_modules/")
                .map(|(home, _)| PathBuf::from(home));
            let platform_package = format!("@vibest/cli-{}@{version}", target.id);
            let program = manager_in(home.as_ref().map(|dir| dir.join("bin")), "bun");
            PackageInstall {
                program,
                args: vec!["add".into(), "-g".into(), package, platform_package],
                env: home
                    .as_ref()
                    .map(|dir| vec![("BUN_INSTALL".into(), dir.to_string_lossy().into_owned())])
                    .unwrap_or_default(),
                bin: match home {
                    Some(dir) => GlobalBin::Dir(dir.join("bin")),
                    None => GlobalBin::Ask {
                        args: vec!["pm".into(), "bin".into(), "-g".into()],
                        then: "",
                    },
                },
            }
        }
        Some(PackageManager::Pnpm) => {
            let home = text
                .split_once("/global/")
                .map(|(home, _)| PathBuf::from(home));
            PackageInstall {
                program: manager_in(home.clone(), "pnpm"),
                args: vec!["add".into(), "-g".into(), package],
                env: home.map(pnpm_home_env).unwrap_or_default(),
                bin: GlobalBin::Ask {
                    args: vec!["bin".into(), "-g".into()],
                    then: "",
                },
            }
        }
        Some(PackageManager::Npm { prefix }) => PackageInstall {
            program: manager_in(Some(prefix.join("bin")), "npm"),
            args: vec![
                "install".into(),
                "-g".into(),
                "--prefix".into(),
                prefix.to_string_lossy().into_owned(),
                package,
            ],
            env: Vec::new(),
            bin: GlobalBin::Dir(prefix.join("bin")),
        },
        Some(PackageManager::NpmDefault) | None => PackageInstall {
            program: "npm".into(),
            args: vec!["install".into(), "-g".into(), package],
            env: Vec::new(),
            bin: GlobalBin::Ask {
                args: vec!["prefix".into(), "-g".into()],
                then: "bin",
            },
        },
    }
}

fn manager_in(dir: Option<PathBuf>, name: &str) -> String {
    dir.map(|dir| dir.join(name))
        .filter(|path| path.is_file())
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|| name.to_string())
}

fn pnpm_home_env(home: PathBuf) -> Vec<(String, String)> {
    let home = home.to_string_lossy().into_owned();
    let path = std::env::var("PATH").unwrap_or_default();
    vec![
        ("PNPM_HOME".into(), home.clone()),
        ("PATH".into(), format!("{home}/bin:{home}:{path}")),
    ]
}

pub fn remove_command(link: &Path, real_path: &Path) -> String {
    match owner_of(real_path) {
        Some(PackageManager::Bun) => "bun remove -g @vibest/cli".to_string(),
        Some(PackageManager::Pnpm) => "pnpm remove -g @vibest/cli".to_string(),
        Some(PackageManager::Npm { prefix }) => format!(
            "npm uninstall -g --prefix {} @vibest/cli",
            shell_quote(&prefix.to_string_lossy())
        ),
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
                &["/Users/me/Library/pnpm/bin/vibest".to_string()],
                Some(Path::new(
                    "/Users/me/Library/pnpm/store/v11/links/@vibest/cli-darwin-arm64/0.1.0/6a5f/node_modules/@vibest/cli-darwin-arm64/bin/vibest"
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
    fn builds_package_manager_install_and_remove_commands() {
        let target = find_target("darwin-arm64").unwrap();
        let bun_real = Path::new("/u/.bun/install/global/node_modules/@vibest/cli/bin/vibest");
        assert_eq!(
            install_command(bun_real, "0.2.0", target).shown(),
            "BUN_INSTALL=/u/.bun bun add -g @vibest/cli@0.2.0 @vibest/cli-darwin-arm64@0.2.0"
        );
        let pnpm_real = Path::new(
            "/u/Library/pnpm/global/5/.pnpm/@vibest+cli@0.1.0/node_modules/@vibest/cli/bin/vibest",
        );
        assert_eq!(
            install_command(pnpm_real, "0.2.0", target).shown(),
            "PNPM_HOME=/u/Library/pnpm pnpm add -g @vibest/cli@0.2.0"
        );
        assert_eq!(
            remove_command(Path::new("/u/.bun/bin/vibest"), bun_real),
            "bun remove -g @vibest/cli"
        );

        let npm_real = Path::new("/opt/my node/lib/node_modules/@vibest/cli/bin/vibest");
        assert_eq!(
            install_command(npm_real, "0.2.0", target).shown(),
            "npm install -g --prefix '/opt/my node' @vibest/cli@0.2.0"
        );
        assert_eq!(
            remove_command(Path::new("/opt/my node/bin/vibest"), npm_real),
            "npm uninstall -g --prefix '/opt/my node' @vibest/cli"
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
