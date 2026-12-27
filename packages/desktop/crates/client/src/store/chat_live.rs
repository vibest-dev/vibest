//! The streams of the sessions whose conversations are on screen: what the agents are writing, as they write it, and
//! that a conversation has more.

use std::sync::Arc;
use std::time::Duration;
use vibest_state::identity::RowId;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use vibest_api::types::{Event, VibestUiMessage};
use vibest_state::chat::files;
use vibest_state::live::{Live, Writing};

use super::Store;

/// So long after a stream has ended it is asked for again.
const AGAIN: Duration = Duration::from_secs(2);

impl Store {
    /// What the agent in a pane is writing that its conversation does not have yet.
    pub fn chat_live(&self, pane: &RowId) -> impl Iterator<Item = &Writing> {
        self.reading(pane).into_iter().flat_map(|reading| reading.live.parts())
    }

    /// Follows the stream of the session in a pane, as long as its conversation is on screen: vibestd looks for what
    /// comes into a conversation only while somebody does.
    pub(super) fn follow_live(&mut self, pane: &RowId) {
        let is_done = |reading: &super::chat::Reading| {
            reading.hears.is_none() || reading.writes.is_some() || reading.too_old.is_some()
        };
        if self.reading(pane).is_none_or(is_done) {
            return;
        }
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let (change, wake, of) = (self.change.clone(), self.work.wake(), pane.clone());
        let writes = self.work.start(async move {
            loop {
                let mut stream = match client.event_subscribe_session(&target, &session_id).await {
                    Ok(stream) => Some(stream),
                    Err(error) if error.unknown_to().is_some() => return,
                    Err(_) => None,
                };
                loop {
                    let next = match &mut stream {
                        Some(stream) => stream.next().await,
                        None => None,
                    };
                    let event = next.and_then(Result::ok);
                    let (is_over, of) = (event.is_none(), of.clone());
                    let take = move |store: &mut Self| {
                        store.take_live(&of, |live| match &event {
                            Some(Event::SessionMessageUpdated(_)) => true,
                            Some(event) => live.take(event),
                            // Nothing says what became of it: the conversation does.
                            None => live.end_all(),
                        });
                    };
                    if change.send(Box::new(take)).await.is_err() {
                        return;
                    }
                    wake();
                    if is_over {
                        break;
                    }
                }
                tokio::time::sleep(AGAIN).await;
            }
        });
        if let Some(reading) = self.reading_mut(pane) {
            reading.writes = Some(writes);
        }
    }

    /// Reads the conversation again when `take` says that it has more.
    fn take_live(&mut self, pane: &RowId, take: impl FnOnce(&mut Live) -> bool) {
        if self.reading_mut(pane).is_some_and(|reading| take(&mut reading.live)) {
            self.read_newer_chat(pane);
        }
    }
}

/// What is in the files of a message that was read whole, by their `ref`.
pub(super) fn files_of(message: &VibestUiMessage) -> Vec<(String, Arc<[u8]>)> {
    let files = files(message).filter_map(|(part, url)| {
        let (_, data) = url.strip_prefix("data:")?.split_once(";base64,")?;
        Some((part.to_string(), STANDARD.decode(data).ok()?.into()))
    });
    files.collect()
}
