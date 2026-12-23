//! The event stream.

use std::collections::VecDeque;

use http_body_util::BodyExt;
use hyper::{Method, body::Incoming};

use super::{Client, Error, Target, knows};
use crate::EVENT_KINDS;
use crate::sse::{Frame, SseReader};
use crate::types::Event;

const FAILURE_EVENT: &str = "effect/http-api/stream/failure";

impl Client {
    /// `GET /api/event`: every event of this vibestd and the environments it reaches.
    pub async fn event_subscribe(&self) -> Result<Events, Error> {
        let response = self
            .send(Method::GET, "/api/event".into(), &Target::default(), None)
            .await?;
        Ok(Events {
            body: response.into_body(),
            reader: SseReader::default(),
            ready: VecDeque::new(),
        })
    }
}

/// The event stream of [`Client::event_subscribe`].
pub struct Events {
    body: Incoming,
    reader: SseReader,
    ready: VecDeque<Frame>,
}

impl Events {
    /// The next event this app knows; `None` once the stream ends.
    pub async fn next(&mut self) -> Option<Result<Event, Error>> {
        loop {
            if let Some(frame) = self.ready.pop_front() {
                if frame.event.as_deref() == Some(FAILURE_EVENT) {
                    return Some(Err(Error::Stream(frame.data)));
                }
                match serde_json::from_str::<serde_json::Value>(&frame.data) {
                    Ok(event) if !knows(EVENT_KINDS, &event) => continue,
                    event => return Some(event.and_then(serde_json::from_value).map_err(Error::Decode)),
                }
            }
            match self.body.frame().await? {
                Ok(frame) => {
                    if let Ok(data) = frame.into_data() {
                        self.ready.extend(self.reader.push(&data));
                    }
                }
                Err(e) => return Some(Err(Error::Http(e))),
            }
        }
    }
}
