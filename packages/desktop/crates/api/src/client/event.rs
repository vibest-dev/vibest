//! The event stream.

use std::collections::VecDeque;

use http_body_util::BodyExt;
use hyper::Method;

use super::{Client, Error, Target, encode, knows};
use crate::EVENT_KINDS;
use crate::sse::{Frame, SseReader};
use crate::transport::Body;
use crate::types::Event;

pub(super) const FAILURE_EVENT: &str = "effect/http-api/stream/failure";

pub(super) struct SseStream {
    body: Body,
    reader: SseReader,
    ready: VecDeque<Frame>,
}

impl SseStream {
    pub(super) fn new(body: Body) -> Self {
        Self {
            body,
            reader: SseReader::default(),
            ready: VecDeque::new(),
        }
    }

    pub(super) async fn next_frame(&mut self) -> Option<Result<Frame, Error>> {
        loop {
            if let Some(frame) = self.ready.pop_front() {
                return Some(Ok(frame));
            }
            match self.body.frame().await? {
                Ok(frame) => {
                    if let Ok(data) = frame.into_data() {
                        self.ready.extend(self.reader.push(&data));
                    }
                }
                Err(error) => return Some(Err(error)),
            }
        }
    }
}

impl Client {
    /// `GET /api/event`: every event of this vibestd and the environments it reaches.
    pub async fn event_subscribe(&self) -> Result<Events, Error> {
        self.events("/api/event".into(), &Target::default()).await
    }

    /// Only the events of one session, from the environment that runs it, and with them the text its agent is writing.
    pub async fn event_subscribe_session(&self, target: &Target, session_id: &str) -> Result<Events, Error> {
        self.events(format!("/api/event?sessionId={}", encode(session_id)), target)
            .await
    }

    async fn events(&self, path: String, target: &Target) -> Result<Events, Error> {
        let body = self.send(Method::GET, path, target, None).await?;
        Ok(Events {
            stream: SseStream::new(body),
        })
    }
}

/// The event stream of [`Client::event_subscribe`].
pub struct Events {
    stream: SseStream,
}

impl Events {
    /// The next event this app knows; `None` once the stream ends.
    pub async fn next(&mut self) -> Option<Result<Event, Error>> {
        loop {
            let frame = match self.stream.next_frame().await? {
                Ok(frame) => frame,
                Err(error) => return Some(Err(error)),
            };
            if frame.event.as_deref() == Some(FAILURE_EVENT) {
                return Some(Err(Error::Stream(frame.data)));
            }
            match serde_json::from_str::<serde_json::Value>(&frame.data) {
                Ok(event) if !knows(EVENT_KINDS, &event) => continue,
                event => return Some(event.and_then(serde_json::from_value).map_err(Error::Decode)),
            }
        }
    }
}
