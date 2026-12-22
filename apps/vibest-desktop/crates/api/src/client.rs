//! HTTP/1.1 to vibestd over its Unix socket (`${VIBEST_HOME:-~/.vibest}/vibest.sock`, no token): the operations the
//! desktop client calls, each taking the generated request type and answering the generated success type or [`Error`].

use std::{collections::VecDeque, fmt, path::PathBuf};

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{Method, Request, Response, body::Incoming};
use hyper_util::rt::TokioIo;
use serde::{Serialize, de::DeserializeOwned};
use tokio::net::UnixStream;

use crate::{
    EVENT_KINDS, PART_KINDS, PROTOCOL,
    sse::{Frame, SseReader},
    types::*,
};

/// Where a call goes: another environment through the local vibestd, and the project it is about.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Target {
    pub environment_id: Option<String>,
    pub project_id: Option<String>,
}

#[derive(Debug)]
pub enum Error {
    /// The socket is missing or refuses: vibestd is not running.
    Connect(std::io::Error),
    Http(hyper::Error),
    /// vibestd refused the call: its error tag (`ProtocolRejected`, `SessionNotFound`, ...), message and action.
    Api {
        status: u16,
        tag: String,
        message: String,
        action: Option<String>,
    },
    Decode(serde_json::Error),
    /// The event stream ended with a failure frame (its encoded cause).
    Stream(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Connect(e) => write!(f, "vibest is not running: {e}"),
            Error::Http(e) => write!(f, "HTTP: {e}"),
            Error::Api {
                status, tag, message, ..
            } => write!(f, "{status} {tag}: {message}"),
            Error::Decode(e) => write!(f, "unexpected answer: {e}"),
            Error::Stream(cause) => write!(f, "event stream failed: {cause}"),
        }
    }
}

impl std::error::Error for Error {}

/// A transcript page request: the first page, older messages, messages since a page, or one part's full content.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TranscriptQuery {
    First,
    Before(String),
    After(String),
    Part(String),
}

const LIMIT: &str = "500";
const FAILURE_EVENT: &str = "effect/http-api/stream/failure";

#[derive(Clone, Debug)]
pub struct Client {
    socket: PathBuf,
}

impl Client {
    pub fn new(socket: impl Into<PathBuf>) -> Self {
        Self { socket: socket.into() }
    }

    /// `${VIBEST_HOME:-~/.vibest}/vibest.sock`.
    pub fn default_socket() -> Option<PathBuf> {
        let home = std::env::var_os("VIBEST_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".vibest")))?;
        Some(home.join("vibest.sock"))
    }

    pub async fn server_ping(&self) -> Result<ServerInfo, Error> {
        self.get("/api/server/ping".into(), &Target::default()).await
    }

    pub async fn environment_list(&self) -> Result<EnvironmentPage, Error> {
        self.get("/api/environment".into(), &Target::default()).await
    }

    pub async fn harness_list(&self, target: &Target) -> Result<HarnessPage, Error> {
        self.get("/api/harness".into(), target).await
    }

    pub async fn project_list(&self, target: &Target, cursor: Option<&str>) -> Result<ProjectPage, Error> {
        self.get(page("/api/project", &[], cursor), target).await
    }

    /// Sessions of every project.
    pub async fn session_list(&self, target: &Target, cursor: Option<&str>) -> Result<SessionPage, Error> {
        self.get(page("/api/session", &[("allProjects", "true")], cursor), target)
            .await
    }

    pub async fn session_status(&self, target: &Target) -> Result<SessionStatuses, Error> {
        self.get("/api/session/status".into(), target).await
    }

    pub async fn session_get(&self, target: &Target, session_id: &str) -> Result<SessionResult, Error> {
        self.get(format!("/api/session/{}", encode(session_id)), target).await
    }

    /// `session.read`: the text on the session's terminal screen.
    pub async fn session_read(&self, target: &Target, session_id: &str) -> Result<SessionScreen, Error> {
        self.get(format!("/api/session/{}/read", encode(session_id)), target)
            .await
    }

    /// Leaves out the parts of a newer vibest that this app does not know.
    pub async fn session_transcript(
        &self,
        target: &Target,
        session_id: &str,
        query: &TranscriptQuery,
    ) -> Result<SessionTranscriptAnswer, Error> {
        let path = format!("/api/experimental/session/{}/transcript", encode(session_id));
        let path = match query {
            TranscriptQuery::First => path,
            TranscriptQuery::Before(cursor) => format!("{path}?before={}", encode(cursor)),
            TranscriptQuery::After(cursor) => format!("{path}?after={}", encode(cursor)),
            TranscriptQuery::Part(part) => format!("{path}?part={}", encode(part)),
        };
        let mut answer: serde_json::Value = self.get(path, target).await?;
        let messages = answer.get_mut("messages").and_then(|m| m.as_array_mut());
        for message in messages.into_iter().flatten() {
            if let Some(parts) = message.get_mut("parts").and_then(|p| p.as_array_mut()) {
                parts.retain(|part| knows(PART_KINDS, part));
            }
        }
        serde_json::from_value(answer).map_err(Error::Decode)
    }

    pub async fn session_send(
        &self,
        target: &Target,
        session_id: &str,
        input: &SessionSendInput,
    ) -> Result<SessionAck, Error> {
        self.post(format!("/api/session/{}/send", encode(session_id)), target, Some(input))
            .await
    }

    pub async fn session_stop(&self, target: &Target, session_id: &str) -> Result<SessionAck, Error> {
        self.post(format!("/api/session/{}/stop", encode(session_id)), target, None::<&()>)
            .await
    }

    pub async fn session_archive(
        &self,
        target: &Target,
        session_id: &str,
        input: &SessionArchiveInput,
    ) -> Result<SessionArchiveAnswer, Error> {
        self.post(
            format!("/api/session/{}/archive", encode(session_id)),
            target,
            Some(input),
        )
        .await
    }

    pub async fn issue_list(&self, target: &Target, cursor: Option<&str>) -> Result<IssuePage, Error> {
        self.get(page("/api/issue", &[], cursor), target).await
    }

    pub async fn issue_get(&self, target: &Target, issue_id: &str) -> Result<IssueResult, Error> {
        self.get(format!("/api/issue/{}", encode(issue_id)), target).await
    }

    pub async fn issue_update(
        &self,
        target: &Target,
        issue_id: &str,
        input: &IssueUpdateInput,
    ) -> Result<IssueInfo, Error> {
        let body = json_body(input)?;
        self.json(
            Method::PATCH,
            format!("/api/issue/{}", encode(issue_id)),
            target,
            Some(body),
        )
        .await
    }

    pub async fn attention_list(&self, target: &Target, cursor: Option<&str>) -> Result<AttentionPage, Error> {
        self.get(page("/api/attention", &[], cursor), target).await
    }

    pub async fn attention_resolve(
        &self,
        target: &Target,
        input: &AttentionResolveInput,
    ) -> Result<AttentionResolvePage, Error> {
        self.post("/api/attention/resolve".into(), target, Some(input)).await
    }

    /// `experimental.attention.ui`: the A2UI messages an open item's ui compiles to.
    pub async fn attention_ui(&self, target: &Target, attention_id: &str) -> Result<AttentionUiMessages, Error> {
        self.get(
            format!("/api/experimental/attention/{}/ui", encode(attention_id)),
            target,
        )
        .await
    }

    pub async fn automation_list(&self, target: &Target, cursor: Option<&str>) -> Result<AutomationPage, Error> {
        self.get(page("/api/automation", &[], cursor), target).await
    }

    pub async fn automation_get(&self, target: &Target, automation_id: &str) -> Result<AutomationInfo, Error> {
        self.get(format!("/api/automation/{}", encode(automation_id)), target)
            .await
    }

    pub async fn automation_pause(&self, target: &Target, automation_id: &str) -> Result<AutomationInfo, Error> {
        self.post(
            format!("/api/automation/{}/pause", encode(automation_id)),
            target,
            None::<&()>,
        )
        .await
    }

    pub async fn automation_resume(&self, target: &Target, automation_id: &str) -> Result<AutomationInfo, Error> {
        self.post(
            format!("/api/automation/{}/resume", encode(automation_id)),
            target,
            None::<&()>,
        )
        .await
    }

    pub async fn automation_run_now(&self, target: &Target, automation_id: &str) -> Result<AutomationInfo, Error> {
        self.post(
            format!("/api/automation/{}/run-now", encode(automation_id)),
            target,
            None::<&()>,
        )
        .await
    }

    pub async fn automation_remove(&self, target: &Target, automation_id: &str) -> Result<(), Error> {
        self.send(
            Method::DELETE,
            format!("/api/automation/{}", encode(automation_id)),
            target,
            None,
        )
        .await?;
        Ok(())
    }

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

    async fn get<T: DeserializeOwned>(&self, path: String, target: &Target) -> Result<T, Error> {
        self.json(Method::GET, path, target, None).await
    }

    async fn post<T: DeserializeOwned>(
        &self,
        path: String,
        target: &Target,
        input: Option<&impl Serialize>,
    ) -> Result<T, Error> {
        let body = input.map(json_body).transpose()?;
        self.json(Method::POST, path, target, body).await
    }

    async fn json<T: DeserializeOwned>(
        &self,
        method: Method,
        path: String,
        target: &Target,
        body: Option<Vec<u8>>,
    ) -> Result<T, Error> {
        let response = self.send(method, path, target, body).await?;
        let bytes = response.into_body().collect().await.map_err(Error::Http)?.to_bytes();
        serde_json::from_slice(&bytes).map_err(Error::Decode)
    }

    async fn send(
        &self,
        method: Method,
        path: String,
        target: &Target,
        body: Option<Vec<u8>>,
    ) -> Result<Response<Incoming>, Error> {
        let stream = UnixStream::connect(&self.socket).await.map_err(Error::Connect)?;
        let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
            .await
            .map_err(Error::Http)?;
        tokio::spawn(connection);

        let mut request = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "localhost")
            .header("vibest-protocol", PROTOCOL);
        if let Some(environment_id) = &target.environment_id {
            request = request.header("vibest-environment-id", environment_id);
        }
        if let Some(project_id) = &target.project_id {
            request = request.header("vibest-project-id", project_id);
        }
        if body.is_some() {
            request = request.header("content-type", "application/json");
        }
        let request = request
            .body(Full::new(Bytes::from(body.unwrap_or_default())))
            .expect("valid request");
        let response = sender.send_request(request).await.map_err(Error::Http)?;
        if response.status().is_success() {
            return Ok(response);
        }
        let status = response.status().as_u16();
        let bytes = response.into_body().collect().await.map_err(Error::Http)?.to_bytes();
        Err(api_error(status, &bytes))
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

fn knows(kinds: &[&[(&str, &str)]], value: &serde_json::Value) -> bool {
    kinds
        .iter()
        .any(|kind| kind.iter().all(|(name, literal)| value[*name] == *literal))
}

fn json_body(input: &impl Serialize) -> Result<Vec<u8>, Error> {
    serde_json::to_vec(input).map_err(Error::Decode)
}

fn api_error(status: u16, body: &[u8]) -> Error {
    let value: serde_json::Value = serde_json::from_slice(body).unwrap_or_default();
    let text = |key: &str| value[key].as_str().map(String::from);
    Error::Api {
        status,
        tag: text("_tag").unwrap_or_else(|| "Unknown".into()),
        message: text("message").unwrap_or_else(|| String::from_utf8_lossy(body).into_owned()),
        action: text("action"),
    }
}

fn page(path: &str, query: &[(&str, &str)], cursor: Option<&str>) -> String {
    let mut path = format!("{path}?limit={LIMIT}");
    for (key, value) in query.iter().copied().chain(cursor.map(|cursor| ("cursor", cursor))) {
        path.push_str(&format!("&{key}={}", encode(value)));
    }
    path
}

/// Percent-encodes everything but RFC 3986 unreserved characters.
fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_query_values() {
        assert_eq!(encode("a b/c=d~"), "a%20b%2Fc%3Dd~");
        assert_eq!(
            page("/api/issue", &[], Some("x+y")),
            "/api/issue?limit=500&cursor=x%2By"
        );
    }

    #[test]
    fn reads_the_error_tag() {
        let error = api_error(
            409,
            br#"{"_tag":"ProtocolRejected","message":"old","action":"vibest upgrade"}"#,
        );
        assert!(
            matches!(error, Error::Api { status: 409, ref tag, ref action, .. } if tag == "ProtocolRejected" && action.as_deref() == Some("vibest upgrade"))
        );
        assert!(
            matches!(api_error(502, b"Bad Gateway"), Error::Api { ref tag, ref message, .. } if tag == "Unknown" && message == "Bad Gateway")
        );
    }
}
