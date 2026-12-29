//! The update of Vibest on this computer, which the person is asked for while it is older than the app.

use std::sync::Arc;

use tokio::sync::Notify;

use super::Store;
use crate::live::Problem;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum VibestUpdate {
    #[default]
    Offered,
    /// The person wants it later: they are asked again when the app starts the next time.
    PutOff,
    Runs,
    /// It did not work, for this reason.
    Failed(String),
}

impl Store {
    /// Whether the person is asked to update Vibest here, and whether that can wait: not when vibestd refuses this app.
    pub fn asks_for_update(&self) -> Option<bool> {
        let can_wait = self.snapshot.problem != Some(Problem::VibestTooOld);
        let is_put_off = can_wait && self.update == VibestUpdate::PutOff;
        (self.snapshot.is_vibest_older && !is_put_off).then_some(can_wait)
    }

    pub fn vibest_update(&self) -> &VibestUpdate {
        &self.update
    }

    pub fn put_off_update(&mut self) {
        self.update = VibestUpdate::PutOff;
    }

    /// Whether the update begins now, and does not run already.
    pub fn begin_update(&mut self) -> bool {
        std::mem::replace(&mut self.update, VibestUpdate::Runs) != VibestUpdate::Runs
    }

    /// Follows an update to its end. One that worked runs until the window is connected to the new vibestd, for which it
    /// looks at once after `again`: until then it shows the old one.
    pub(crate) fn follow_update(
        &self,
        again: Arc<Notify>,
        update: impl Future<Output = Result<(), String>> + Send + 'static,
    ) {
        let mut snapshots = self.snapshots.clone();
        let update = async move {
            let updated = update.await;
            again.notify_one();
            if updated.is_ok() {
                let is_over = snapshots.wait_for(|now| !now.is_vibest_older || now.state.note.is_empty());
                is_over.await.ok();
            }
            updated
        };
        let said = self.after(update, |store, updated| {
            store.update = match updated {
                Ok(()) => VibestUpdate::Offered,
                Err(why) => VibestUpdate::Failed(why),
            };
        });
        said.detach();
    }
}
