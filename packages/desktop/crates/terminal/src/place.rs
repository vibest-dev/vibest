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

/// Host facts `default_socket` needs when `XDG_RUNTIME_DIR` is unset.
pub struct Host<F = fn(&Path) -> bool> {
    pub uid: Option<u32>,
    pub is_dir: F,
}

impl Host {
    /// This process's user id and real directory check.
    pub fn current() -> Self {
        Self {
            uid: current_uid(),
            is_dir: Path::is_dir,
        }
    }
}

#[cfg(unix)]
#[allow(unsafe_code, reason = "POSIX gives the user id only through libc")]
fn current_uid() -> Option<u32> {
    unsafe extern "C" {
        fn getuid() -> u32;
    }
    // SAFETY: getuid is a POSIX syscall with no preconditions and cannot fail.
    Some(unsafe { getuid() })
}

#[cfg(not(unix))]
fn current_uid() -> Option<u32> {
    None
}

pub fn place(
    runtime: &str,
    in_other_environment: bool,
    target: &HashMap<String, String>,
    env: impl Fn(&str) -> Option<String>,
    host: Host<impl Fn(&Path) -> bool>,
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
        .map_or_else(|| default_socket(env, host), PathBuf::from);
    Ok(Place { socket, address })
}

/// Where the core of this computer listens.
pub fn default_socket(env: impl Fn(&str) -> Option<String>, host: Host<impl Fn(&Path) -> bool>) -> PathBuf {
    let set = |name| env(name).filter(|value| !value.is_empty());
    if let Some(socket) = set("HC_SOCKET") {
        return socket.into();
    }
    let session = set("HC_SESSION").unwrap_or_else(|| "default".to_owned());
    let file = format!("{session}.sock");
    if let Some(runtime) = set("XDG_RUNTIME_DIR") {
        return Path::new(&runtime).join("herdr-core").join(file);
    }
    if let Some(uid) = host.uid {
        let runtime = PathBuf::from(format!("/run/user/{uid}"));
        if (host.is_dir)(&runtime) {
            return runtime.join("herdr-core").join(file);
        }
    }
    let state = set("XDG_STATE_HOME").map_or_else(
        || Path::new(&set("HOME").unwrap_or_else(|| "/tmp".to_owned())).join(".local/state"),
        PathBuf::from,
    );
    state.join("herdr-core").join(session).join(file)
}
