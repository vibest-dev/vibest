use std::path::Path;
use std::time::Duration;

use reqwest::Method;
use reqwest::header::{ACCEPT, CONTENT_TYPE, HeaderValue};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use url::Url;
use vibest_api_types::{PingResult, endpoints};

use crate::error::ApiError;
use crate::headers::{CallerHeaders, insert_header};
use crate::sse::SseStream;

pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(60);
pub const DEFAULT_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
pub const PING_TIMEOUT: Duration = Duration::from_secs(1);

const UNIX_BASE_URL: &str = "http://vibest";

#[derive(Debug, Clone)]
pub struct Client {
    http: reqwest::Client,
    base_url: Url,
    headers: CallerHeaders,
    timeout: Option<Duration>,
}

impl Client {
    pub fn unix(socket_path: impl AsRef<Path>) -> Result<Self, ApiError> {
        Self::unix_with_headers(socket_path, CallerHeaders::protocol_only())
    }

    pub fn unix_with_headers(
        socket_path: impl AsRef<Path>,
        headers: CallerHeaders,
    ) -> Result<Self, ApiError> {
        let http = reqwest::Client::builder()
            .unix_socket(socket_path.as_ref().to_path_buf())
            .connect_timeout(DEFAULT_CONNECT_TIMEOUT)
            .build()?;
        let base_url = Url::parse(UNIX_BASE_URL)?;
        Ok(Self {
            http,
            base_url,
            headers,
            timeout: Some(DEFAULT_TIMEOUT),
        })
    }

    pub fn with_headers(&self, headers: CallerHeaders) -> Self {
        let mut cloned = self.clone();
        cloned.headers = headers;
        cloned
    }

    pub fn with_timeout(&self, timeout: Duration) -> Self {
        let mut cloned = self.clone();
        cloned.timeout = Some(timeout);
        cloned
    }

    pub fn without_timeout(&self) -> Self {
        let mut cloned = self.clone();
        cloned.timeout = None;
        cloned
    }

    pub fn headers(&self) -> &CallerHeaders {
        &self.headers
    }

    pub fn build_url(&self, path: &str, query: &[(&str, &str)]) -> Result<Url, ApiError> {
        let mut url = self.base_url.join(path)?;
        if !query.is_empty() {
            let mut pairs = url.query_pairs_mut();
            for (key, value) in query {
                pairs.append_pair(key, value);
            }
        }
        Ok(url)
    }

    pub fn build_url_with_query<Q: Serialize>(
        &self,
        path: &str,
        query: &Q,
    ) -> Result<Url, ApiError> {
        let encoded = serde_json::to_value(query).map_err(|source| ApiError::Serialize {
            context: format!("query for {path}"),
            source,
        })?;
        let mut pairs: Vec<(String, String)> = Vec::new();
        if let Value::Object(map) = encoded {
            for (key, value) in map {
                match value {
                    Value::Null => {}
                    Value::String(text) => pairs.push((key, text)),
                    Value::Bool(flag) => pairs.push((key, flag.to_string())),
                    Value::Number(num) => pairs.push((key, num.to_string())),
                    other => pairs.push((key, other.to_string())),
                }
            }
        }
        let mut url = self.base_url.join(path)?;
        if !pairs.is_empty() {
            let mut serializer = url.query_pairs_mut();
            for (key, value) in &pairs {
                serializer.append_pair(key, value);
            }
        }
        Ok(url)
    }

    async fn send_raw(
        &self,
        method: Method,
        url: Url,
        body: Option<Vec<u8>>,
        timeout: Option<Duration>,
        accept: Option<&str>,
    ) -> Result<reqwest::Response, ApiError> {
        let header_map = self.headers.to_header_map()?;
        let mut req = self.http.request(method, url).headers(header_map);
        if let Some(accept_header) = accept {
            req = req.header(ACCEPT, accept_header);
        }
        if let Some(bytes) = body {
            req = req.header(CONTENT_TYPE, "application/json").body(bytes);
        }
        if let Some(limit) = timeout {
            req = req.timeout(limit);
        }
        let response = req.send().await?;
        if !response.status().is_success() {
            let status = response.status().as_u16();
            let bytes = response.bytes().await?;
            return Err(ApiError::from_error_response(status, &bytes));
        }
        Ok(response)
    }

    pub async fn ping(&self) -> Result<PingResult, ApiError> {
        let url = self.build_url(endpoints::DAEMON_PING.path, &[])?;
        let response = self
            .send_raw(Method::GET, url, None, Some(PING_TIMEOUT), None)
            .await?;
        decode_json_response(endpoints::DAEMON_PING.path, response).await
    }

    pub async fn get_json<Res: DeserializeOwned>(&self, path: &str) -> Result<Res, ApiError> {
        let url = self.build_url(path, &[])?;
        let response = self
            .send_raw(Method::GET, url, None, self.timeout, None)
            .await?;
        decode_json_response(path, response).await
    }

    pub async fn get_json_query<Q: Serialize, Res: DeserializeOwned>(
        &self,
        path: &str,
        query: &Q,
    ) -> Result<Res, ApiError> {
        let url = self.build_url_with_query(path, query)?;
        let response = self
            .send_raw(Method::GET, url, None, self.timeout, None)
            .await?;
        decode_json_response(path, response).await
    }

    pub async fn post_json<Req: Serialize, Res: DeserializeOwned>(
        &self,
        path: &str,
        body: &Req,
    ) -> Result<Res, ApiError> {
        let url = self.build_url(path, &[])?;
        let payload = encode_json_body(path, body)?;
        let response = self
            .send_raw(Method::POST, url, Some(payload), self.timeout, None)
            .await?;
        decode_json_response(path, response).await
    }

    pub async fn post_empty_json<Res: DeserializeOwned>(
        &self,
        path: &str,
    ) -> Result<Res, ApiError> {
        let url = self.build_url(path, &[])?;
        let response = self
            .send_raw(Method::POST, url, None, self.timeout, None)
            .await?;
        decode_json_response(path, response).await
    }

    pub async fn post_no_content<Req: Serialize>(
        &self,
        path: &str,
        body: &Req,
    ) -> Result<(), ApiError> {
        let url = self.build_url(path, &[])?;
        let payload = encode_json_body(path, body)?;
        self.send_raw(Method::POST, url, Some(payload), self.timeout, None)
            .await?;
        Ok(())
    }

    pub async fn put_json<Req: Serialize, Res: DeserializeOwned>(
        &self,
        path: &str,
        body: &Req,
    ) -> Result<Res, ApiError> {
        let url = self.build_url(path, &[])?;
        let payload = encode_json_body(path, body)?;
        let response = self
            .send_raw(Method::PUT, url, Some(payload), self.timeout, None)
            .await?;
        decode_json_response(path, response).await
    }

    pub async fn patch_json<Req: Serialize, Res: DeserializeOwned>(
        &self,
        path: &str,
        body: &Req,
    ) -> Result<Res, ApiError> {
        let url = self.build_url(path, &[])?;
        let payload = encode_json_body(path, body)?;
        let response = self
            .send_raw(Method::PATCH, url, Some(payload), self.timeout, None)
            .await?;
        decode_json_response(path, response).await
    }

    pub async fn delete_json<Res: DeserializeOwned>(&self, path: &str) -> Result<Res, ApiError> {
        let url = self.build_url(path, &[])?;
        let response = self
            .send_raw(Method::DELETE, url, None, self.timeout, None)
            .await?;
        decode_json_response(path, response).await
    }

    pub async fn delete_no_content(&self, path: &str) -> Result<(), ApiError> {
        let url = self.build_url(path, &[])?;
        self.send_raw(Method::DELETE, url, None, self.timeout, None)
            .await?;
        Ok(())
    }

    pub async fn post_text(
        &self,
        path: &str,
        extra: &[(String, String)],
        body: Vec<u8>,
    ) -> Result<Vec<u8>, ApiError> {
        let url = self.base_url.join(path)?;
        let mut headers = self.headers.to_header_map()?;
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("text/plain"));
        for (name, value) in extra {
            insert_header(&mut headers, name, value)?;
        }
        let mut request = self.http.post(url).headers(headers).body(body);
        if let Some(limit) = self.timeout {
            request = request.timeout(limit);
        }
        let response = request.send().await?;
        let status = response.status();
        let bytes = response.bytes().await?;
        if !status.is_success() {
            return Err(ApiError::from_error_response(status.as_u16(), &bytes));
        }
        Ok(bytes.to_vec())
    }

    pub async fn call(
        &self,
        method: Method,
        path: &str,
        query: &[(String, String)],
        body: Option<&Value>,
    ) -> Result<Option<Value>, ApiError> {
        let mut url = self.base_url.join(path)?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        let payload = body
            .map(|value| encode_json_body(path, value))
            .transpose()?;
        let response = self
            .send_raw(method, url, payload, self.timeout, None)
            .await?;
        let bytes = response.bytes().await?;
        if bytes.is_empty() {
            return Ok(None);
        }
        serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|source| ApiError::Decode {
                context: format!("JSON response for {path}"),
                source,
            })
    }

    pub async fn get_sse<T: DeserializeOwned>(&self, path: &str) -> Result<SseStream<T>, ApiError> {
        let url = self.build_url(path, &[])?;
        self.open_sse(Method::GET, url, None).await
    }

    pub async fn post_sse<Req: Serialize, T: DeserializeOwned>(
        &self,
        path: &str,
        body: &Req,
    ) -> Result<SseStream<T>, ApiError> {
        let url = self.build_url(path, &[])?;
        let payload = encode_json_body(path, body)?;
        self.open_sse(Method::POST, url, Some(payload)).await
    }

    async fn open_sse<T: DeserializeOwned>(
        &self,
        method: Method,
        url: Url,
        body: Option<Vec<u8>>,
    ) -> Result<SseStream<T>, ApiError> {
        let send_fut = self.send_raw(method, url, body, None, Some("text/event-stream"));
        let response = match self.timeout {
            Some(limit) => tokio::time::timeout(limit, send_fut).await.map_err(|_| {
                ApiError::Timeout("timed out waiting for SSE response headers".to_string())
            })??,
            None => send_fut.await?,
        };
        Ok(SseStream::from_response(response))
    }
}

fn encode_json_body<T: Serialize>(path: &str, body: &T) -> Result<Vec<u8>, ApiError> {
    serde_json::to_vec(body).map_err(|source| ApiError::Serialize {
        context: format!("request body for {path}"),
        source,
    })
}

async fn decode_json_response<Res: DeserializeOwned>(
    path: &str,
    response: reqwest::Response,
) -> Result<Res, ApiError> {
    let bytes = response.bytes().await?;
    serde_json::from_slice(&bytes).map_err(|source| ApiError::Decode {
        context: format!("JSON response for {path}"),
        source,
    })
}
