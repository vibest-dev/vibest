//! From the present client, apps/vibest-desktop/crates/app/src/ui/session_text.rs at aa0908a79; changed: a job of the
//! client reads it, and it is the last reply alone.
//!
//! The last reply of a session, read again when the session changes.

use vibest_api::Target;
use vibest_client::store::Store;
use vibest_client::work::Job;
use vibest_state::model::{Session, shown_status};

#[derive(Default)]
pub(crate) struct LastReply {
    session: String,
    /// What the session showed when it was read: its activity and status.
    stamp: String,
    text: Option<String>,
    reading: Option<Job<Option<String>>>,
}

impl LastReply {
    pub fn text(&self, session: &Session) -> Option<&str> {
        self.text.as_deref().filter(|_| self.session == session.key())
    }

    pub fn has_news(&self) -> bool {
        self.reading.as_ref().is_some_and(Job::is_ready)
    }

    pub fn take(&mut self) {
        if let Some(text) = self.reading.as_mut().and_then(Job::take) {
            (self.text, self.reading) = (text, None);
        }
    }

    /// Follows this session: reads it now when it is another one, or changed since the last read. A read that is still on
    /// its way is dropped for the newer one.
    pub fn follow(&mut self, session: &Session, store: &Store) {
        let key = session.key();
        let stamp = format!("{}:{:?}", session.active_at(), shown_status(session));
        if self.session == key && self.stamp == stamp {
            return;
        }
        if self.session != key {
            self.text = None;
        }
        let (client, id) = (store.client().clone(), session.id().to_owned());
        let to = Target::environment(session.environment_id());
        let read = async move { client.session_get(&to, &id).await.ok()?.reply?.text };
        self.reading = Some(store.work().start(read));
        (self.session, self.stamp) = (key, stamp);
    }
}
