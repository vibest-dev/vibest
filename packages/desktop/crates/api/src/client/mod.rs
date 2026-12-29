//! vibestd's operations the desktop client calls, a file for each group, each taking the generated request type and
//! answering the generated success type or [`Error`]. A listing answers every row.

mod attention;
mod automation;
mod environment;
mod event;
mod files;
mod issue;
mod project;
mod session;
mod workflow;

use std::{cmp::Ordering, fmt, sync::Arc};

use http_body_util::BodyExt;
use hyper::Method;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;

use crate::transport::{Body, Request, Response, Transport};
use crate::types::PageCursor;

pub use event::Events;
pub use files::{DirectoryEntry, DirectoryPage, Location};
pub use project::{CloneStep, ProjectClones, ProjectSuggestion, stream_failure_message};

/// The vibestd that is older than the client.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Older {
    Here,
    /// The one that the vibestd here passes the call on to.
    There,
}

/// Which side speaks the older protocol on a local `ProtocolRejected` refusal.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProtocolOlder {
    Client,
    Server,
}

/// Where a call goes: another environment through the local vibestd, and the project it is about.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Target {
    pub environment_id: Option<String>,
    pub project_id: Option<String>,
}

impl Target {
    pub fn environment(environment_id: &str) -> Self {
        Self {
            environment_id: Some(environment_id.into()),
            project_id: None,
        }
    }

    pub fn project(environment_id: &str, project_id: &str) -> Self {
        Self {
            environment_id: Some(environment_id.into()),
            project_id: Some(project_id.into()),
        }
    }
}

#[derive(Debug)]
pub enum Error {
    /// The socket is missing or refuses: vibestd is not running.
    Connect(std::io::Error),
    Http(hyper::Error),
    /// vibestd refused the call: its error tag (`ProtocolRejected`, `SessionNotFound`, ...), the kind of its reason
    /// when it names one, message, action, and which side speaks the older protocol on a local `ProtocolRejected`.
    Api {
        status: u16,
        tag: String,
        reason: Option<String>,
        message: String,
        action: Option<String>,
        protocol_older: Option<ProtocolOlder>,
    },
    Decode(serde_json::Error),
    /// The event stream ended with a failure frame (its encoded cause).
    Stream(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Connect(_) => f.write_str("vibest is not running"),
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

impl Error {
    /// What to tell the person: what vibestd said when it refused the call, else what went wrong.
    pub fn message(&self) -> String {
        match self {
            Error::Api { message, .. } => message.clone(),
            other => other.to_string(),
        }
    }

    /// Which vibestd does not know the call; None when it was not refused for that.
    pub fn unknown_to(&self) -> Option<Older> {
        match self {
            Error::Api { tag, .. } if tag == "EndpointNotFound" => Some(Older::Here),
            Error::Api { tag, .. } if tag == "EnvironmentIncompatible" => Some(Older::There),
            _ => None,
        }
    }
}

const LIMIT: &str = "500";

#[derive(Deserialize)]
struct Page<T> {
    data: Vec<T>,
    cursor: PageCursor,
}

/// Calls run at the same time, and each can be awaited on any thread.
#[derive(Clone)]
pub struct Client {
    transport: Arc<dyn Transport>,
}

impl Client {
    pub fn new(transport: impl Transport + 'static) -> Self {
        Self {
            transport: Arc::new(transport),
        }
    }

    async fn get<T: DeserializeOwned>(&self, path: String, target: &Target) -> Result<T, Error> {
        self.json(Method::GET, path, target, None).await
    }

    /// Every row of a listing, page after page.
    async fn list<T: DeserializeOwned>(
        &self,
        path: &str,
        query: &[(&str, &str)],
        target: &Target,
    ) -> Result<Vec<T>, Error> {
        let mut rows = vec![];
        let mut cursor: Option<String> = None;
        loop {
            let Page { data, cursor: at } = self.get(page(path, query, cursor.as_deref()), target).await?;
            rows.extend(data);
            match at.next {
                Some(next) => cursor = Some(next),
                None => return Ok(rows),
            }
        }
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
        body: Option<Value>,
    ) -> Result<T, Error> {
        let answer = self.send(method, path, target, body).await?;
        let bytes = answer.collect().await?.to_bytes();
        serde_json::from_slice(&bytes).map_err(Error::Decode)
    }

    async fn send(&self, method: Method, path: String, target: &Target, body: Option<Value>) -> Result<Body, Error> {
        let request = Request {
            method,
            path,
            target: target.clone(),
            body,
        };
        let Response { status, body } = self.transport.send(request).await?;
        if (200..300).contains(&status) {
            return Ok(body);
        }
        Err(api_error(status, &body.collect().await?.to_bytes()))
    }
}

fn knows(kinds: &[&[(&str, &str)]], value: &Value) -> bool {
    kinds
        .iter()
        .any(|kind| kind.iter().all(|(name, literal)| value[*name] == *literal))
}

fn json_body(input: &impl Serialize) -> Result<Value, Error> {
    serde_json::to_value(input).map_err(Error::Decode)
}

fn protocol_older(tag: &str, value: &Value) -> Option<ProtocolOlder> {
    if tag != "ProtocolRejected" || !value["generation"].is_null() {
        return None;
    }
    let server = value["protocol"].as_u64()?;
    let caller = value["callerProtocol"].as_str()?.parse::<u64>().ok()?;
    match caller.cmp(&server) {
        Ordering::Less => Some(ProtocolOlder::Client),
        Ordering::Greater => Some(ProtocolOlder::Server),
        Ordering::Equal => None,
    }
}

fn api_error(status: u16, body: &[u8]) -> Error {
    let value: Value = serde_json::from_slice(body).unwrap_or_default();
    let text = |key: &str| value[key].as_str().map(String::from);
    let tag = text("_tag").unwrap_or_else(|| "Unknown".into());
    let said = text("message").unwrap_or_else(|| String::from_utf8_lossy(body).into_owned());
    let protocol_older = protocol_older(&tag, &value);
    Error::Api {
        status,
        tag,
        reason: value["reason"]["type"].as_str().map(String::from),
        message: match said.trim() {
            "" => format!("Vibest answered {status} without a reason"),
            _ => said,
        },
        action: text("action"),
        protocol_older,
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
    fn reads_the_kind_of_the_reason() {
        let error = api_error(409, br#"{"_tag":"Refused","message":"no","reason":{"type":"dirty"}}"#);
        assert!(matches!(error, Error::Api { reason: Some(ref kind), .. } if kind == "dirty"));
    }

    #[test]
    fn an_answer_without_a_word_still_has_a_reason() {
        assert_eq!(api_error(502, b"").message(), "Vibest answered 502 without a reason");
        assert_eq!(api_error(502, b"").unknown_to(), None);
        let error = api_error(404, br#"{"_tag":"EndpointNotFound","message":"No GET /api/later"}"#);
        assert_eq!(error.unknown_to(), Some(Older::Here));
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

    #[test]
    fn compares_protocol_numbers_from_local_protocol_rejected() {
        let client_older = api_error(
            409,
            br#"{"_tag":"ProtocolRejected","protocol":76,"callerProtocol":"75","message":"old"}"#,
        );
        assert!(matches!(
            client_older,
            Error::Api {
                protocol_older: Some(ProtocolOlder::Client),
                ..
            }
        ));
        let server_older = api_error(
            409,
            br#"{"_tag":"ProtocolRejected","protocol":74,"callerProtocol":"75","message":"old"}"#,
        );
        assert!(matches!(
            server_older,
            Error::Api {
                protocol_older: Some(ProtocolOlder::Server),
                ..
            }
        ));
        let equal = api_error(
            409,
            br#"{"_tag":"ProtocolRejected","protocol":75,"callerProtocol":"75","message":"old"}"#,
        );
        assert!(matches!(
            equal,
            Error::Api {
                protocol_older: None,
                ..
            }
        ));
        let missing = api_error(
            409,
            br#"{"_tag":"ProtocolRejected","protocol":75,"callerProtocol":null,"message":"old"}"#,
        );
        assert!(matches!(
            missing,
            Error::Api {
                protocol_older: None,
                ..
            }
        ));
        let generation = api_error(
            409,
            br#"{"_tag":"ProtocolRejected","protocol":75,"callerProtocol":"74","generation":44,"message":"gen"}"#,
        );
        assert!(matches!(
            generation,
            Error::Api {
                protocol_older: None,
                ..
            }
        ));
    }
}
