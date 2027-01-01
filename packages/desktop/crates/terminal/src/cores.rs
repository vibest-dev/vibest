//! The window's connections to herdr-core, and what to say when there is none. From the client on GPUI
//! (apps/vibest-desktop/crates/app/src/ui/live_terminal.rs).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};

use crate::hc::{self, Core, Mismatch};
use crate::place::{Place, default_socket};

pub const INSTALL_URL: &str = "https://releases.herdr.dev/core/install.sh";
pub const START: &str = "hc server start";
pub const UPDATE: &str = "hc update";
pub const NOT_INSTALLED: &str = "herdr-core is not installed on this computer.";
pub const NOT_RUNNING: &str = "herdr-core is not running on this computer.";

/// The shell command that installs the herdr-core release Vibest is pinned to.
pub fn install() -> &'static str {
    static COMMAND: OnceLock<String> = OnceLock::new();
    COMMAND.get_or_init(|| format!("curl -fsSL {INSTALL_URL} | env HC_VERSION={} sh", hc::core_version()))
}

/// Why there is no live terminal, and the command that helps.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Refusal {
    pub why: String,
    pub fix: Option<&'static str>,
}

impl From<String> for Refusal {
    fn from(why: String) -> Self {
        Self { why, fix: None }
    }
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.why)?;
        match self.fix {
            Some(fix) => write!(f, " Run: {fix}"),
            None => Ok(()),
        }
    }
}

/// Reads an environment variable.
pub type Env = fn(&str) -> Option<String>;

type Installed = Arc<dyn Fn() -> bool + Send + Sync>;

/// The window's connections to herdr-core, one for each socket.
#[derive(Clone)]
pub struct Cores {
    socket: PathBuf,
    /// Whether herdr-core is on this computer; None where nobody looks.
    installed: Option<Installed>,
    open: Arc<Mutex<HashMap<PathBuf, Arc<Core>>>>,
}

impl Cores {
    /// `env` says where the default core listens, without probing `/run/user`.
    pub fn new(env: Env) -> Self {
        Self::with_run_user(env, None)
    }

    /// `env` and `run_user` say where the default core listens, resolved once.
    pub fn with_run_user(env: Env, run_user: Option<PathBuf>) -> Self {
        Self {
            socket: default_socket(env, run_user),
            installed: None,
            open: Arc::default(),
        }
    }

    /// Where the core of this computer listens.
    pub fn socket(&self) -> &Path {
        &self.socket
    }

    /// `installed` is asked when no core answers, whether there is one to start. It can take its time.
    pub fn with_installed(self, installed: impl Fn() -> bool + Send + Sync + 'static) -> Self {
        Self {
            installed: Some(Arc::new(installed)),
            ..self
        }
    }

    /// The same without the open connections.
    pub fn afresh(&self) -> Self {
        Self {
            open: Arc::default(),
            ..self.clone()
        }
    }

    /// Where the core of this computer has a terminal.
    pub fn at(&self, address: &str) -> Place {
        Place {
            socket: self.socket.clone(),
            address: address.into(),
        }
    }

    /// The core of this computer. Blocks, as `open` does.
    pub fn local(&self) -> Result<Arc<Core>, Refusal> {
        self.open(&self.socket)
    }

    /// The core at `socket`, connecting when there is no connection yet. Blocks, so not on the window's thread.
    pub fn open(&self, socket: &Path) -> Result<Arc<Core>, Refusal> {
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(core) = open.get(socket).filter(|core| !core.is_closed()) {
            return Ok(core.clone());
        }
        let core = Core::connect(socket).map_err(|error| self.no_answer(&error))?;
        hc::check(&core.hello).map_err(too_different)?;
        open.insert(socket.to_owned(), core.clone());
        Ok(core)
    }

    fn no_answer(&self, error: &anyhow::Error) -> Refusal {
        eprintln!("herdr-core: {error:#}");
        let is_installed = self.installed.as_ref().is_none_or(|installed| installed());
        if is_installed {
            Refusal {
                why: NOT_RUNNING.into(),
                fix: Some(START),
            }
        } else {
            Refusal {
                why: NOT_INSTALLED.into(),
                fix: Some(install()),
            }
        }
    }
}

fn too_different(why: Mismatch) -> Refusal {
    let (why, fix) = match why {
        Mismatch::TooOld { have, need } => (
            format!("Live terminal needs herdr-core {need} or newer; this one is {have}."),
            Some(UPDATE),
        ),
        Mismatch::Newer { .. } => (
            "This herdr-core is newer than Vibest can use. Update Vibest.".into(),
            None,
        ),
        Mismatch::Missing(_) => ("This herdr-core cannot share its terminals.".into(), Some(UPDATE)),
    };
    Refusal { why, fix }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pinned_version() -> String {
        let pin: serde_json::Value =
            serde_json::from_str(include_str!("../../../../herdr-core-sdk/schema/hc-version.json")).unwrap();
        pin["version"].as_str().unwrap().to_owned()
    }

    #[test]
    fn a_core_that_is_installed_is_started_and_another_installed() {
        let nowhere = Cores::new(|name| (name == "HC_SOCKET").then(|| "/nowhere/core.sock".into()));
        let refusal = |installed| {
            let cores = nowhere.clone().with_installed(move || installed);
            cores.local().err().unwrap()
        };

        let stopped = refusal(true);
        assert_eq!(stopped.why, "herdr-core is not running on this computer.");
        assert_eq!(stopped.fix, Some(START));
        assert!(!stopped.why.contains(".sock"));
        assert!(!stopped.why.contains("/nowhere"));

        let missing = refusal(false);
        let expected = format!(
            "curl -fsSL https://releases.herdr.dev/core/install.sh | env HC_VERSION={} sh",
            pinned_version()
        );
        assert_eq!(missing.why, "herdr-core is not installed on this computer.");
        assert!(!missing.why.contains(".sock"));
        assert!(!missing.why.contains("/nowhere"));
        assert_eq!(missing.fix, Some(expected.as_str()));
    }

    #[test]
    fn default_socket_is_resolved_once_with_optional_run_user() {
        let isolated = Cores::new(|_| None);
        assert_eq!(
            isolated.socket(),
            Path::new("/tmp/.local/state/herdr-core/default/default.sock")
        );
        assert_eq!(isolated.at("t1").socket.as_path(), isolated.socket());

        let with_run = Cores::with_run_user(|_| None, Some(PathBuf::from("/made-up/run")));
        assert_eq!(with_run.socket(), Path::new("/made-up/run/herdr-core/default.sock"));
        assert_eq!(with_run.at("t1").socket.as_path(), with_run.socket());
        assert_eq!(with_run.local().err().unwrap().why, NOT_RUNNING);

        let with_xdg = Cores::with_run_user(
            |name| (name == "XDG_RUNTIME_DIR").then(|| "/run/me".into()),
            Some(PathBuf::from("/made-up/run")),
        );
        assert_eq!(with_xdg.socket(), Path::new("/run/me/herdr-core/default.sock"));
    }
}
