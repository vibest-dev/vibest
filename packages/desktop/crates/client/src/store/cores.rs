//! Installing, starting or updating herdr-core on this computer, shared by New session, Settings and terminal notices.

use super::{Event, Store};
use crate::cores::{CoreState, Fix, FixOutcome};

#[derive(Default)]
pub(super) struct CoreFix {
    running: Option<Fix>,
    finished: u64,
}

impl Store {
    /// The herdr-core fix currently running on this computer, if any.
    pub fn core_fixing(&self) -> Option<Fix> {
        self.core_fix.running
    }

    /// How many herdr-core fixes have finished since the window opened.
    pub fn core_fixed_count(&self) -> u64 {
        self.core_fix.finished
    }

    /// Installs, starts or updates herdr-core on this computer. Returns whether the action started.
    pub fn fix_core(&mut self, fix: Fix) -> bool {
        if self.core_fix.running.is_some() {
            return false;
        }
        let Some(work) = self.cores.fix(fix) else {
            return false;
        };
        self.core_fix.running = Some(fix);
        let take = move |store: &mut Self, outcome: FixOutcome| {
            store.core_fix.running = None;
            store.core_fix.finished += 1;
            match outcome.state {
                CoreState::Running => {
                    if store.clear_core_refusals() && store.start().is_some() {
                        store.events.push(Event::TerminalChosen);
                    }
                }
                CoreState::Needs(next) => store.replace_core_refusals(next),
                CoreState::Other => {}
            }
            store.events.push(Event::CoreFixed {
                fix,
                result: outcome.result,
            });
        };
        self.after(work, take).detach();
        true
    }
}
