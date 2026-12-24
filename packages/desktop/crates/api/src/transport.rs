//! What carries a call to vibestd. [`Client`](crate::Client) knows the operations; a [`Transport`] only takes a request
//! there and brings its answer back: [`Socket`], or a vibestd played from memory (the app's fixture mode and tests).

use std::{future::Future, path::PathBuf, pin::Pin};

use bytes::Bytes;
use http_body_util::{BodyExt, Full, combinators::UnsyncBoxBody};
use hyper::Method;
use hyper_util::rt::TokioIo;
use serde_json::Value;
use tokio::{net::UnixStream, runtime::Handle};

use crate::{Error, PROTOCOL, Target};

#[derive(Clone, Debug)]
pub struct Request {
    pub method: Method,
    /// With its query.
    pub path: String,
    pub target: Target,
    pub body: Option<Value>,
}

pub struct Response {
    pub status: u16,
    pub body: Body,
}

/// An answer's bytes as they arrive: an event stream's end with the stream.
pub type Body = UnsyncBoxBody<Bytes, Error>;

pub type Sending<'a> = Pin<Box<dyn Future<Output = Result<Response, Error>> + Send + 'a>>;

pub trait Transport: Send + Sync {
    /// Brings vibestd's answer, a refusal too: its status tells.
    fn send(&self, request: Request) -> Sending<'_>;
}

/// HTTP/1.1 over vibestd's Unix socket, no token: a connection for each request.
pub struct Socket {
    path: PathBuf,
    runtime: Handle,
}

impl Socket {
    /// `runtime` drives the connections, so that a call can be awaited anywhere, the window's thread too.
    pub fn new(path: impl Into<PathBuf>, runtime: Handle) -> Self {
        Self {
            path: path.into(),
            runtime,
        }
    }

    /// `vibest.sock` in the vibest home.
    pub fn default_path() -> Option<PathBuf> {
        Some(home()?.join("vibest.sock"))
    }
}

/// The folder vibest keeps everything in: `${VIBEST_HOME:-~/.vibest}`.
pub fn home() -> Option<PathBuf> {
    std::env::var_os("VIBEST_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".vibest")))
}

impl Transport for Socket {
    fn send(&self, request: Request) -> Sending<'_> {
        let sent = self.runtime.spawn(exchange(self.path.clone(), request));
        Box::pin(async move { sent.await.map_err(|e| Error::Connect(e.into()))? })
    }
}

async fn exchange(socket: PathBuf, request: Request) -> Result<Response, Error> {
    let stream = UnixStream::connect(socket).await.map_err(Error::Connect)?;
    let (mut sender, connection) = hyper::client::conn::http1::handshake(TokioIo::new(stream))
        .await
        .map_err(Error::Http)?;
    tokio::spawn(connection);

    let mut http = hyper::Request::builder()
        .method(request.method)
        .uri(request.path)
        .header("host", "localhost")
        .header("vibest-protocol", PROTOCOL);
    if let Some(environment_id) = &request.target.environment_id {
        http = http.header("vibest-environment-id", environment_id);
    }
    if let Some(project_id) = &request.target.project_id {
        http = http.header("vibest-project-id", project_id);
    }
    if request.body.is_some() {
        http = http.header("content-type", "application/json");
    }
    let body = request.body.map(|body| body.to_string()).unwrap_or_default();
    let http = http.body(Full::new(Bytes::from(body))).expect("valid request");
    let response = sender.send_request(http).await.map_err(Error::Http)?;
    Ok(Response {
        status: response.status().as_u16(),
        body: response.into_body().map_err(Error::Http).boxed_unsync(),
    })
}
