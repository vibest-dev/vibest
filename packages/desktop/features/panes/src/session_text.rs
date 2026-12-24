//! A text read from a session, its screen or its last reply, and read again when the session changes.

use gpui_kit::{Context, Task};
use vibest_api::{Client, Target};
use vibest_state::model::{Session, shown_status};

#[derive(Default)]
pub struct SessionText {
    key: String,
    /// What the session showed when it was read: its activity and status.
    stamp: String,
    text: Option<String>,
    _reading: Option<Task<()>>,
}

impl SessionText {
    pub fn text(&self, session: &Session) -> Option<&str> {
        self.text.as_deref().filter(|_| self.key == session.key())
    }

    /// What was read last, also once the session is no longer listed.
    pub fn last(&self) -> Option<&str> {
        self.text.as_deref()
    }

    /// Follows this session: reads it now when it is another one, or changed since the last read. A read that was still
    /// on its way is dropped for the newer one, and one that fails leaves what was read before.
    pub fn follow(
        &mut self,
        session: &Session,
        client: &Client,
        read: impl AsyncFnOnce(Client, Target, String) -> Option<String> + 'static,
        cx: &mut Context<Self>,
    ) {
        let key = session.key();
        let stamp = format!("{}:{:?}", session.active_at(), shown_status(session));
        if self.key == key && self.stamp == stamp {
            return;
        }
        if self.key != key {
            self.text = None;
        }
        (self.key, self.stamp) = (key, stamp);
        let (client, id) = (client.clone(), session.id().to_string());
        let to = Target::environment(session.environment_id());
        self._reading = Some(cx.spawn(async move |this, cx| {
            let text = read(client, to, id).await;
            let _ = this.update(cx, |this, cx| {
                if text.is_some() {
                    this.text = text;
                }
                cx.notify();
            });
        }));
    }
}
