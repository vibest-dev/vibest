use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::error::UpdateError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlatformOs {
    Darwin,
    Linux,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlatformCpu {
    Arm64,
    X64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlatformLibc {
    Glibc,
    Musl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct PlatformTarget {
    pub id: &'static str,
    pub bun_target: &'static str,
    pub rust_target: &'static str,
    pub os: PlatformOs,
    pub cpu: PlatformCpu,
    pub libc: Option<PlatformLibc>,
}

impl PlatformTarget {
    pub fn archive_name(&self) -> String {
        archive_name(self.id)
    }
}

pub const PLATFORM_TARGETS: [PlatformTarget; 6] = [
    PlatformTarget {
        id: "darwin-arm64",
        bun_target: "bun-darwin-arm64",
        rust_target: "aarch64-apple-darwin",
        os: PlatformOs::Darwin,
        cpu: PlatformCpu::Arm64,
        libc: None,
    },
    PlatformTarget {
        id: "darwin-x64",
        bun_target: "bun-darwin-x64",
        rust_target: "x86_64-apple-darwin",
        os: PlatformOs::Darwin,
        cpu: PlatformCpu::X64,
        libc: None,
    },
    PlatformTarget {
        id: "linux-arm64",
        bun_target: "bun-linux-arm64",
        rust_target: "aarch64-unknown-linux-gnu",
        os: PlatformOs::Linux,
        cpu: PlatformCpu::Arm64,
        libc: Some(PlatformLibc::Glibc),
    },
    PlatformTarget {
        id: "linux-arm64-musl",
        bun_target: "bun-linux-arm64-musl",
        rust_target: "aarch64-unknown-linux-musl",
        os: PlatformOs::Linux,
        cpu: PlatformCpu::Arm64,
        libc: Some(PlatformLibc::Musl),
    },
    PlatformTarget {
        id: "linux-x64",
        bun_target: "bun-linux-x64",
        rust_target: "x86_64-unknown-linux-gnu",
        os: PlatformOs::Linux,
        cpu: PlatformCpu::X64,
        libc: Some(PlatformLibc::Glibc),
    },
    PlatformTarget {
        id: "linux-x64-musl",
        bun_target: "bun-linux-x64-musl",
        rust_target: "x86_64-unknown-linux-musl",
        os: PlatformOs::Linux,
        cpu: PlatformCpu::X64,
        libc: Some(PlatformLibc::Musl),
    },
];

pub fn find_target(id: &str) -> Option<&'static PlatformTarget> {
    PLATFORM_TARGETS.iter().find(|target| target.id == id)
}

pub fn archive_name(target_id: &str) -> String {
    format!("vibest-{target_id}.tar.gz")
}

pub fn resolve_platform_target(
    os: &str,
    arch: &str,
    rosetta_translated: bool,
    is_musl: bool,
) -> Result<&'static PlatformTarget, UpdateError> {
    let platform_os = match os {
        "macos" | "darwin" => PlatformOs::Darwin,
        "linux" => PlatformOs::Linux,
        _ => {
            return Err(UpdateError::UnsupportedPlatform {
                os: os.to_string(),
                arch: arch.to_string(),
            });
        }
    };

    let raw_cpu = match arch {
        "aarch64" | "arm64" => PlatformCpu::Arm64,
        "x86_64" | "x64" | "amd64" => PlatformCpu::X64,
        _ => {
            return Err(UpdateError::UnsupportedPlatform {
                os: os.to_string(),
                arch: arch.to_string(),
            });
        }
    };

    let cpu =
        if platform_os == PlatformOs::Darwin && raw_cpu == PlatformCpu::X64 && rosetta_translated {
            PlatformCpu::Arm64
        } else {
            raw_cpu
        };

    let id = match (platform_os, cpu, is_musl) {
        (PlatformOs::Darwin, PlatformCpu::Arm64, _) => "darwin-arm64",
        (PlatformOs::Darwin, PlatformCpu::X64, _) => "darwin-x64",
        (PlatformOs::Linux, PlatformCpu::Arm64, false) => "linux-arm64",
        (PlatformOs::Linux, PlatformCpu::Arm64, true) => "linux-arm64-musl",
        (PlatformOs::Linux, PlatformCpu::X64, false) => "linux-x64",
        (PlatformOs::Linux, PlatformCpu::X64, true) => "linux-x64-musl",
    };

    find_target(id).ok_or_else(|| UpdateError::UnsupportedPlatform {
        os: os.to_string(),
        arch: arch.to_string(),
    })
}

pub fn detect_platform_target() -> Result<&'static PlatformTarget, UpdateError> {
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    let rosetta = os == "macos" && arch == "x86_64" && is_rosetta_translated();
    let musl = os == "linux" && detect_linux_musl();
    resolve_platform_target(os, arch, rosetta, musl)
}

fn run_command_text(program: &str, args: &[&str]) -> String {
    let Ok(output) = Command::new(program).args(args).output() else {
        return String::new();
    };
    let mut combined = String::from_utf8_lossy(&output.stdout).into_owned();
    combined.push_str(&String::from_utf8_lossy(&output.stderr));
    combined.trim().to_string()
}

fn is_rosetta_translated() -> bool {
    run_command_text("sysctl", &["-n", "sysctl.proc_translated"]) == "1"
}

fn detect_linux_musl() -> bool {
    if cfg!(target_env = "musl") {
        return true;
    }
    if Path::new("/etc/alpine-release").exists() {
        return true;
    }
    run_command_text("ldd", &["--version"])
        .to_ascii_lowercase()
        .contains("musl")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_all_six_unix_targets() {
        assert_eq!(
            resolve_platform_target("macos", "aarch64", false, false)
                .unwrap()
                .id,
            "darwin-arm64"
        );
        assert_eq!(
            resolve_platform_target("darwin", "x86_64", false, false)
                .unwrap()
                .id,
            "darwin-x64"
        );
        assert_eq!(
            resolve_platform_target("macos", "x86_64", true, false)
                .unwrap()
                .id,
            "darwin-arm64"
        );
        assert_eq!(
            resolve_platform_target("linux", "aarch64", false, false)
                .unwrap()
                .id,
            "linux-arm64"
        );
        assert_eq!(
            resolve_platform_target("linux", "aarch64", false, true)
                .unwrap()
                .id,
            "linux-arm64-musl"
        );
        assert_eq!(
            resolve_platform_target("linux", "x86_64", false, false)
                .unwrap()
                .id,
            "linux-x64"
        );
        assert_eq!(
            resolve_platform_target("linux", "x86_64", false, true)
                .unwrap()
                .id,
            "linux-x64-musl"
        );
    }

    #[test]
    fn rejects_unsupported_os_and_arch() {
        assert!(resolve_platform_target("windows", "x86_64", false, false).is_err());
        assert!(resolve_platform_target("linux", "riscv64", false, false).is_err());
    }

    #[test]
    fn target_lookup_and_archive_naming_match_matrix() {
        assert_eq!(PLATFORM_TARGETS.len(), 6);
        for target in PLATFORM_TARGETS {
            assert_eq!(find_target(target.id), Some(&target));
            assert_eq!(
                target.archive_name(),
                format!("vibest-{}.tar.gz", target.id)
            );
        }
        assert!(find_target("windows-x64").is_none());
    }

    #[test]
    fn detects_current_host_target() {
        let detected = detect_platform_target().unwrap();
        assert!(find_target(detected.id).is_some());
    }
}
