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

/// The window's connections to herdr-core, one for each socket.
#[derive(Clone)]
pub struct Cores {
    env: Env,
    open: Arc<Mutex<HashMap<PathBuf, Arc<Core>>>>,
}

impl Cores {
    /// `env` says where the default core listens.
    pub fn new(env: Env) -> Self {
        Self {
            env,
            open: Arc::default(),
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
        let core = Core::connect(socket).map_err(|_| no_answer(socket))?;
        hc::check(&core.hello).map_err(too_different)?;
        open.insert(socket.to_owned(), core.clone());
        Ok(core)
    }
}

/// herdr-core makes the folder of its socket when it first starts.
fn no_answer(socket: &Path) -> Refusal {
    let installed = socket.parent().is_some_and(Path::is_dir);
    Refusal {
        why: format!(
            "Live terminal needs herdr-core, and none answers at {}.",
            socket.display()
        ),
        fix: Some(if installed { START } else { INSTALL }),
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
