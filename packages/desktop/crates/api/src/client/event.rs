//! The event streams: every event of vibestd, and what an agent is writing.

use std::collections::VecDeque;

use http_body_util::BodyExt;
use hyper::Method;

use super::{Client, Error, Target, encode, knows};
use crate::EVENT_KINDS;
use crate::sse::{Frame, SseReader};
use crate::transport::Body;
use crate::types::{Event, SessionTranscriptLive};

const FAILURE_EVENT: &str = "effect/http-api/stream/failure";

impl Client {
    /// `GET /api/event`: every event of this vibestd and the environments it reaches.
    pub async fn event_subscribe(&self) -> Result<Events, Error> {
        let body = self
            .send(Method::GET, "/api/event".into(), &Target::default(), None)
            .await?;
        Ok(Events(Frames::new(body)))
    }

    /// `experimental.session.live`: what the agent is writing that the transcript does not have yet. Each item takes
    /// the place of the last one; one without parts says that the transcript has it now.
    pub async fn session_live(&self, target: &Target, session_id: &str) -> Result<LiveText, Error> {
        let path = format!("/api/experimental/session/{}/transcript/live", encode(session_id));
        let body = self.send(Method::GET, path, target, None).await?;
        Ok(LiveText(Frames::new(body)))
    }
}

/// The frames of an event stream; a failure frame ends it with its cause.
struct Frames {
    body: Body,
    reader: SseReader,
    ready: VecDeque<Frame>,
}

impl Frames {
    fn new(body: Body) -> Self {
        Self {
            body,
            reader: SseReader::default(),
            ready: VecDeque::new(),
        }
    }

    /// The data of the next frame; `None` once the stream ends.
    async fn next(&mut self) -> Option<Result<String, Error>> {
        loop {
            if let Some(frame) = self.ready.pop_front() {
                if frame.event.as_deref() == Some(FAILURE_EVENT) {
                    return Some(Err(Error::Stream(frame.data)));
                }
                return Some(Ok(frame.data));
            }
            match self.body.frame().await? {
                Ok(frame) => {
                    if let Ok(data) = frame.into_data() {
                        self.ready.extend(self.reader.push(&data));
                    }
                }
                Err(e) => return Some(Err(e)),
            }
        }
    }
}

/// The event stream of [`Client::event_subscribe`].
pub struct Events(Frames);

impl Events {
    /// The next event this app knows; `None` once the stream ends.
    pub async fn next(&mut self) -> Option<Result<Event, Error>> {
        loop {
            let data = match self.0.next().await? {
                Ok(data) => data,
                Err(e) => return Some(Err(e)),
            };
            match serde_json::from_str::<serde_json::Value>(&data) {
                Ok(event) if !knows(EVENT_KINDS, &event) => continue,
                event => return Some(event.and_then(serde_json::from_value).map_err(Error::Decode)),
            }
        }
    }
}

/// The stream of [`Client::session_live`].
pub struct LiveText(Frames);

impl LiveText {
    /// All that the agent is writing now; `None` once the stream ends.
    pub async fn next(&mut self) -> Option<Result<SessionTranscriptLive, Error>> {
        let data = self.0.next().await?;
        Some(data.and_then(|data| serde_json::from_str(&data).map_err(Error::Decode)))
    }
}
