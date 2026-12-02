use std::fmt;
use std::path::PathBuf;

use crate::release::Channel;

#[derive(Debug)]
pub enum UpdateError {
    UnsupportedPlatform {
        os: String,
        arch: String,
    },
    UnsupportedInstallMethod,
    InvalidVersion(String),
    NoRelease {
        channel: Channel,
        url: String,
        found: Vec<String>,
    },
    Http {
        url: String,
        message: String,
    },
    ChecksumMismatch {
        asset: String,
        expected: String,
        actual: String,
    },
    ChecksumMissing {
        asset: String,
        url: String,
    },
    InvalidChecksumFormat(String),
    UnsafeArchivePath(PathBuf),
    Archive(String),
    ExistingVersionDiffers {
        dir: PathBuf,
        version: String,
    },
    ProbeFailed(String),
    VerificationFailed {
        expected: String,
        actual: String,
    },
    ImportCheckFailed {
        version: String,
        detail: String,
    },
    ReplaceFailed {
        message: String,
        rolled_back: bool,
    },
    Io(std::io::Error),
}

impl fmt::Display for UpdateError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnsupportedPlatform { os, arch } => {
                write!(f, "no vibest build for {os} {arch}")
            }
            Self::UnsupportedInstallMethod => {
                write!(
                    f,
                    "this vibest was not installed by npm or install.sh; nothing to install"
                )
            }
            Self::InvalidVersion(message) => write!(f, "{message}"),
            Self::NoRelease {
                channel,
                url,
                found,
            } => {
                let listed = if found.is_empty() {
                    "it names none".to_string()
                } else {
                    format!("it names {}", found.join(", "))
                };
                match channel {
                    Channel::Stable => write!(
                        f,
                        "no stable vibest release yet ({url}: {listed}); the newest beta: vibest update --beta"
                    ),
                    Channel::Beta => write!(f, "no vibest release at {url} ({listed})"),
                }
            }
            Self::Http { url, message } => write!(f, "could not read {url}: {message}"),
            Self::ChecksumMismatch {
                asset,
                expected,
                actual,
            } => write!(
                f,
                "checksum mismatch for {asset}: expected {expected}, got {actual}"
            ),
            Self::ChecksumMissing { asset, url } => {
                write!(f, "no SHA-256 entry for {asset} in {url}")
            }
            Self::InvalidChecksumFormat(detail) => {
                write!(f, "invalid SHA-256 checksum format: {detail}")
            }
            Self::UnsafeArchivePath(path) => {
                write!(f, "refusing unsafe archive entry path: {}", path.display())
            }
            Self::Archive(detail) => write!(f, "archive extraction failed: {detail}"),
            Self::ExistingVersionDiffers { dir, version } => write!(
                f,
                "{} differs from the {version} download; nothing was changed (remove it and install again)",
                dir.display()
            ),
            Self::ProbeFailed(detail) => write!(f, "{detail}"),
            Self::VerificationFailed { expected, actual } => {
                write!(f, "the downloaded vibest reports {actual}, not {expected}")
            }
            Self::ImportCheckFailed { version, detail } => {
                write!(f, "vibest {version} failed import-check: {detail}")
            }
            Self::ReplaceFailed {
                message,
                rolled_back,
            } => {
                if *rolled_back {
                    write!(f, "{message} (rolled back to previous install)")
                } else {
                    write!(f, "{message}")
                }
            }
            Self::Io(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for UpdateError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(err) => Some(err),
            _ => None,
        }
    }
}

impl From<std::io::Error> for UpdateError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err)
    }
}
