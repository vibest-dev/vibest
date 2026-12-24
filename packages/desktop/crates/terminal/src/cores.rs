//! The window's connections to herdr-core, and what to say when there is none. From the client on GPUI
//! (apps/vibest-desktop/crates/app/src/ui/live_terminal.rs).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use crate::hc::{self, Core, Mismatch};
use crate::place::{Place, default_socket};

pub const INSTALL: &str = "curl -fsSL https://releases.herdr.dev/core/install.sh | sh";
pub const START: &str = "hc server start";
pub const UPDATE: &str = "hc update";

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
    env: Env,
    /// Whether herdr-core is on this computer; None where nobody looks.
    installed: Option<Installed>,
    open: Arc<Mutex<HashMap<PathBuf, Arc<Core>>>>,
}

impl Cores {
    /// `env` says where the default core listens.
    pub fn new(env: Env) -> Self {
        Self {
            env,
            installed: None,
            open: Arc::default(),
        }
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
            socket: default_socket(self.env),
            address: address.into(),
        }
    }

    /// The core of this computer. Blocks, as `open` does.
    pub fn local(&self) -> Result<Arc<Core>, Refusal> {
        self.open(&default_socket(self.env))
    }

    /// The core at `socket`, connecting when there is no connection yet. Blocks, so not on the window's thread.
    pub fn open(&self, socket: &Path) -> Result<Arc<Core>, Refusal> {
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(core) = open.get(socket).filter(|core| !core.is_closed()) {
            return Ok(core.clone());
        }
        let core = Core::connect(socket).map_err(|_| self.no_answer(socket))?;
        hc::check(&core.hello).map_err(too_different)?;
        open.insert(socket.to_owned(), core.clone());
        Ok(core)
    }

    fn no_answer(&self, socket: &Path) -> Refusal {
        let is_installed = self.installed.as_ref().is_none_or(|installed| installed());
        Refusal {
            why: format!(
                "Live terminal needs herdr-core, and none answers at {}.",
                socket.display()
            ),
            fix: Some(if is_installed { START } else { INSTALL }),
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

    #[test]
    fn a_core_that_is_installed_is_started_and_another_installed() {
        let nowhere = Cores::new(|name| (name == "HC_SOCKET").then(|| "/nowhere/core.sock".into()));
        let fix = |installed| {
            let cores = nowhere.clone().with_installed(move || installed);
            cores.local().err().and_then(|refusal| refusal.fix)
        };
        assert_eq!(fix(true), Some(START));
        assert_eq!(fix(false), Some(INSTALL));
    }
}
