use std::marker::PhantomData;
use std::pin::Pin;
use std::task::{Context, Poll};

use eventsource_stream::{Event, EventStreamError, Eventsource};
use futures_util::{Stream, StreamExt};
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::error::{ApiError, TaggedError};

pub const EFFECT_STREAM_FAILURE_EVENT: &str = "effect/http-api/stream/failure";

type BoxedEventStream =
    Pin<Box<dyn Stream<Item = Result<Event, EventStreamError<reqwest::Error>>> + Send>>;

pub struct SseStream<T> {
    inner: BoxedEventStream,
    _marker: PhantomData<fn() -> T>,
}

impl<T: DeserializeOwned> SseStream<T> {
    pub(crate) fn from_response(response: reqwest::Response) -> Self {
        let stream = response.bytes_stream().eventsource();
        Self {
            inner: Box::pin(stream),
            _marker: PhantomData,
        }
    }

    pub async fn next_event(&mut self) -> Option<Result<T, ApiError>> {
        self.next().await
    }
}

fn parse_sse_failure_tagged(data: &str) -> Option<TaggedError> {
    let parsed: Value = serde_json::from_str(data).ok()?;
    if let Value::Object(obj) = parsed {
        if let Some(tagged) = TaggedError::from_object(500, obj) {
            return Some(tagged);
        }
        return None;
    }
    if let Value::Array(causes) = parsed {
        for cause in causes {
            let Some(obj) = cause.as_object() else {
                continue;
            };
            if obj.get("_tag").and_then(Value::as_str) == Some("Fail")
                && let Some(Value::Object(err_obj)) = obj.get("error")
                && let Some(tagged) = TaggedError::from_object(500, err_obj.clone())
            {
                return Some(tagged);
            }
        }
    }
    None
}

impl<T: DeserializeOwned> Stream for SseStream<T> {
    type Item = Result<T, ApiError>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        loop {
            match self.inner.as_mut().poll_next(cx) {
                Poll::Pending => return Poll::Pending,
                Poll::Ready(None) => return Poll::Ready(None),
                Poll::Ready(Some(Err(EventStreamError::Transport(error)))) => {
                    return Poll::Ready(Some(Err(ApiError::Http(error))));
                }
                Poll::Ready(Some(Err(EventStreamError::Utf8(error)))) => {
                    return Poll::Ready(Some(Err(ApiError::SseProtocol(error.to_string()))));
                }
                Poll::Ready(Some(Err(EventStreamError::Parser(error)))) => {
                    return Poll::Ready(Some(Err(ApiError::SseProtocol(error.to_string()))));
                }
                Poll::Ready(Some(Ok(event))) => {
                    if event.event == EFFECT_STREAM_FAILURE_EVENT {
                        let tagged = parse_sse_failure_tagged(&event.data).map(Box::new);
                        return Poll::Ready(Some(Err(ApiError::SseFailure {
                            event: event.event,
                            data: event.data,
                            tagged,
                        })));
                    }
                    if event.data.is_empty() {
                        continue;
                    }
                    let decoded =
                        serde_json::from_str::<T>(&event.data).map_err(|source| ApiError::Decode {
                            context: format!("SSE event `{}` payload", event.event),
                            source,
                        });
                    return Poll::Ready(Some(decoded));
                }
            }
        }
    }
}
