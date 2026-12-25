//! What the agents in the conversations on screen are writing, as they write it.

use std::sync::Arc;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use vibest_api::Error;
use vibest_api::types::SessionTranscriptLive;
use vibest_state::live::Writing;

use super::Store;
use super::chat::AGAIN;

impl Store {
    /// What the agent in a pane is writing that its conversation does not have yet.
    pub fn chat_live(&self, pane: &str) -> impl Iterator<Item = &Writing> {
        self.reading(pane).into_iter().flat_map(|reading| reading.live.parts())
    }

    /// Follows what the agent in a pane writes, as long as its conversation is on screen. A vibestd that does not know
    /// of it is not asked again.
    pub(super) fn follow_live(&mut self, pane: &str) {
        let is_followed = |reading: &super::chat::Reading| reading.hears.is_none() || reading.writes.is_some();
        if self.reading(pane).is_none_or(is_followed) {
            return;
        }
        let Some((client, target, session_id)) = self.session_call(pane) else {
            return;
        };
        let (change, wake, of) = (self.change.clone(), self.work.wake(), pane.to_string());
        let writes = self.work.start(async move {
            loop {
                let mut stream = match client.session_live(&target, &session_id).await {
                    Ok(stream) => Some(stream),
                    Err(Error::Api { .. }) => return,
                    Err(_) => None,
                };
                loop {
                    let next = match &mut stream {
                        Some(stream) => stream.next().await,
                        None => None,
                    };
                    let (live, is_over) = match next {
                        Some(Ok(live)) => (live, false),
                        // Nothing says what became of it: the conversation does.
                        _ => (SessionTranscriptLive { parts: vec![] }, true),
                    };
                    let of = of.clone();
                    let take = move |store: &mut Self| store.take_live(&of, live);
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

    fn take_live(&mut self, pane: &str, live: SessionTranscriptLive) {
        eprintln!("STORE live");
        if self.reading_mut(pane).is_some_and(|reading| reading.live.take(live)) {
            self.refresh_chat(pane);
        }
    }
}

/// What is in a `data:` URL.
pub(super) fn bytes_of(url: &str) -> Option<Arc<[u8]>> {
    let (_, data) = url.strip_prefix("data:")?.split_once(";base64,")?;
    Some(STANDARD.decode(data).ok()?.into())
}