//! HTTP/1.1 to vibestd over its Unix socket (`${VIBEST_HOME:-~/.vibest}/vibest.sock`, no token): the operations the
//! desktop client calls, a file for each group, each taking the generated request type and answering the generated success
//! type or [`Error`].

mod attention;
mod automation;
mod environment;
mod event;
mod issue;
mod project;
mod session;

use std::{fmt, path::PathBuf};

use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{Method, Request, Response, body::Incoming};
use hyper_util::rt::TokioIo;
use serde::{Serialize, de::DeserializeOwned};
use tokio::net::UnixStream;

use crate::PROTOCOL;

pub use event::Events;
pub use session::TranscriptQuery;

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

const LIMIT: &str = "500";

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
