//! Where a session's terminal is, from `SessionInfo.terminal` and the environment. The socket is the one
//! `defaultSocketPath` of @vibest/herdr-core-sdk finds.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

const RUNTIME: &str = "hc";

/// A terminal on a core this window can reach. An address of another machine (`<machine>/t7`) is relayed by that core.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Place {
    pub socket: PathBuf,
    pub address: String,
}

/// Why this window cannot attach a session's terminal.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Unreachable {
    /// It runs in this other runtime.
    Runtime(String),
    /// Its target is one of another vibest environment.
    OtherEnvironment,
    /// Its target names no terminal.
    NoAddress,
}

impl std::fmt::Display for Unreachable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Runtime(runtime) => write!(f, "Live terminal needs herdr-core; this session runs in {runtime}."),
            Self::OtherEnvironment => f.write_str("This session's terminal is on another machine."),
            Self::NoAddress => f.write_str("herdr-core has no address for this session's terminal."),
        }
    }
}

pub fn place(
    runtime: &str,
    in_other_environment: bool,
    target: &HashMap<String, String>,
    env: impl Fn(&str) -> Option<String>,
    run_user: Option<PathBuf>,
) -> Result<Place, Unreachable> {
    if runtime != RUNTIME {
        return Err(Unreachable::Runtime(runtime.to_owned()));
    }
    if in_other_environment {
        return Err(Unreachable::OtherEnvironment);
    }
    let address = target.get("address").ok_or(Unreachable::NoAddress)?.clone();
    let socket = target
        .get("socket")
        .map_or_else(|| default_socket(env, run_user), PathBuf::from);
    Ok(Place { socket, address })
}

/// `/run/user/<uid>` when this system has one for the current user.
#[cfg(unix)]
pub fn run_user() -> Option<PathBuf> {
    use std::os::unix::fs::MetadataExt as _;

    let uid = std::fs::metadata("/proc/self").ok()?.uid();
    let dir = PathBuf::from(format!("/run/user/{uid}"));
    dir.is_dir().then_some(dir)
}

#[cfg(not(unix))]
pub fn run_user() -> Option<PathBuf> {
    None
}

/// Where the core of this computer listens.
pub fn default_socket(env: impl Fn(&str) -> Option<String>, run_user: Option<PathBuf>) -> PathBuf {
    let set = |name| env(name).filter(|value| !value.is_empty());
    if let Some(socket) = set("HC_SOCKET") {
        return socket.into();
    }
    let session = set("HC_SESSION").unwrap_or_else(|| "default".to_owned());
    let file = format!("{session}.sock");
    if let Some(runtime) = set("XDG_RUNTIME_DIR").map(PathBuf::from).or(run_user) {
        return runtime.join("herdr-core").join(file);
    }
    let state = set("XDG_STATE_HOME").map_or_else(
        || Path::new(&set("HOME").unwrap_or_else(|| "/tmp".to_owned())).join(".local/state"),
        PathBuf::from,
    );
    state.join("herdr-core").join(session).join(file)
}
