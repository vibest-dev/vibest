use std::error::Error;
use std::fmt;
use std::io::{self, ErrorKind, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Get,
    Post,
    Put,
    Patch,
    Delete,
}

impl Method {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
            Self::Put => "PUT",
            Self::Patch => "PATCH",
            Self::Delete => "DELETE",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn is_success(&self) -> bool {
        (200..300).contains(&self.status)
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        crate::header_value(&self.headers, name)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RequestError {
    Unreachable { code: &'static str, message: String },
    Timeout,
    Io { code: &'static str, message: String },
    InvalidResponse(String),
}

impl RequestError {
    pub fn is_unreachable(&self) -> bool {
        matches!(self, Self::Unreachable { .. })
    }
}

impl fmt::Display for RequestError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unreachable { code, message } => write!(f, "{code}: {message}"),
            Self::Timeout => f.write_str("timeout: request timed out"),
            Self::Io { code, message } => write!(f, "{code}: {message}"),
            Self::InvalidResponse(detail) => f.write_str(detail),
        }
    }
}

impl Error for RequestError {}

fn classify_io(error: &io::Error) -> RequestError {
    let message = error.to_string();
    match error.kind() {
        ErrorKind::NotFound => RequestError::Unreachable {
            code: "ENOENT",
            message,
        },
        ErrorKind::ConnectionRefused => RequestError::Unreachable {
            code: "ECONNREFUSED",
            message,
        },
        ErrorKind::TimedOut | ErrorKind::WouldBlock => RequestError::Timeout,
        kind => {
            let code = match kind {
                ErrorKind::ConnectionReset | ErrorKind::UnexpectedEof => "ECONNRESET",
                ErrorKind::ConnectionAborted => "ECONNABORTED",
                ErrorKind::BrokenPipe => "EPIPE",
                ErrorKind::PermissionDenied => "EACCES",
                ErrorKind::InvalidInput => "EINVAL",
                _ => "EIO",
            };
            RequestError::Io { code, message }
        }
    }
}

fn remaining_until(deadline: Instant) -> Result<Duration, RequestError> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|d| !d.is_zero())
        .ok_or(RequestError::Timeout)
}

pub fn is_valid_route(route: &str) -> bool {
    route.starts_with('/') && !route.bytes().any(|b| b <= 0x20 || b == 0x7f)
}

fn is_tchar(b: u8) -> bool {
    b.is_ascii_alphanumeric()
        || matches!(
            b,
            b'!' | b'#'
                | b'$'
                | b'%'
                | b'&'
                | b'\''
                | b'*'
                | b'+'
                | b'-'
                | b'.'
                | b'^'
                | b'_'
                | b'`'
                | b'|'
                | b'~'
        )
}

pub fn is_valid_header_name(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(is_tchar)
}

pub fn is_valid_header_value(value: &str) -> bool {
    !value.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0)
}

fn is_managed_framing_header(name: &str) -> bool {
    name.eq_ignore_ascii_case("connection")
        || name.eq_ignore_ascii_case("content-length")
        || name.eq_ignore_ascii_case("transfer-encoding")
}

fn encode_request(
    method: Method,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
) -> Result<Vec<u8>, RequestError> {
    if !is_valid_route(route) {
        return Err(RequestError::Io {
            code: "EINVAL",
            message: format!("invalid route: {route}"),
        });
    }
    for (name, value) in headers {
        if !is_valid_header_name(name) {
            return Err(RequestError::Io {
                code: "EINVAL",
                message: format!("invalid header name: {name}"),
            });
        }
        if !is_valid_header_value(value) {
            return Err(RequestError::Io {
                code: "EINVAL",
                message: format!("invalid header value for {name}"),
            });
        }
    }

    let mut req = Vec::with_capacity(256 + body.len());
    let _ = write!(req, "{} {route} HTTP/1.1\r\n", method.as_str());
    if !headers
        .iter()
        .any(|(name, _)| name.eq_ignore_ascii_case("host"))
    {
        req.extend_from_slice(b"host: localhost\r\n");
    }
    for (name, value) in headers {
        if !is_managed_framing_header(name) {
            let _ = write!(req, "{name}: {value}\r\n");
        }
    }
    if !body.is_empty() || matches!(method, Method::Post | Method::Put | Method::Patch) {
        let _ = write!(req, "content-length: {}\r\n", body.len());
    }
    req.extend_from_slice(b"connection: close\r\n\r\n");
    req.extend_from_slice(body);
    Ok(req)
}

fn write_all_with_deadline(
    stream: &mut UnixStream,
    data: &[u8],
    deadline: Instant,
) -> Result<(), RequestError> {
    let mut offset = 0;
    while offset < data.len() {
        let remaining = remaining_until(deadline)?;
        if let Err(err) = stream.set_write_timeout(Some(remaining))
            && err.kind() != ErrorKind::InvalidInput
        {
            return Err(classify_io(&err));
        }
        match stream.write(&data[offset..]) {
            Ok(0) => {
                return Err(classify_io(&io::Error::new(
                    ErrorKind::BrokenPipe,
                    "write zero bytes",
                )));
            }
            Ok(written) => offset += written,
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(classify_io(&err)),
        }
    }
    Ok(())
}

fn read_all_with_deadline(
    stream: &mut UnixStream,
    deadline: Instant,
) -> Result<Vec<u8>, RequestError> {
    let mut raw = Vec::new();
    let mut scratch = [0u8; 8192];
    let mut ignore_timeout_einval = false;

    loop {
        let remaining = remaining_until(deadline)?;
        if !ignore_timeout_einval {
            match stream.set_read_timeout(Some(remaining)) {
                Ok(()) => {}
                Err(err) if err.kind() == ErrorKind::InvalidInput => ignore_timeout_einval = true,
                Err(err) => return Err(classify_io(&err)),
            }
        }
        match stream.read(&mut scratch) {
            Ok(0) => return Ok(raw),
            Ok(count) => raw.extend_from_slice(&scratch[..count]),
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(classify_io(&err)),
        }
    }
}

fn decode_chunked(mut rest: &[u8]) -> Result<Vec<u8>, RequestError> {
    let mut body = Vec::new();
    loop {
        let crlf = rest.windows(2).position(|w| w == b"\r\n").ok_or_else(|| {
            RequestError::InvalidResponse("unexpected EOF reading chunk size".to_string())
        })?;
        let line = std::str::from_utf8(&rest[..crlf])
            .map_err(|_| RequestError::InvalidResponse("non-UTF8 chunk size".to_string()))?;
        let hex = line.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(hex, 16)
            .map_err(|_| RequestError::InvalidResponse(format!("invalid chunk size: {hex}")))?;
        rest = &rest[crlf + 2..];
        if size == 0 {
            if rest.starts_with(b"\r\n") || rest.windows(4).any(|w| w == b"\r\n\r\n") {
                return Ok(body);
            }
            return Err(RequestError::InvalidResponse(
                "truncated chunked terminator".to_string(),
            ));
        }
        let needed = size
            .checked_add(2)
            .ok_or_else(|| RequestError::InvalidResponse("chunk size overflow".to_string()))?;
        if rest.len() < needed || &rest[size..needed] != b"\r\n" {
            return Err(RequestError::InvalidResponse(
                "truncated or malformed chunk payload".to_string(),
            ));
        }
        body.extend_from_slice(&rest[..size]);
        rest = &rest[needed..];
    }
}

pub fn parse_response(mut buf: &[u8]) -> Result<Response, RequestError> {
    loop {
        let head_end = buf
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .ok_or_else(|| {
                RequestError::InvalidResponse("incomplete HTTP response headers".to_string())
            })?;
        let head = std::str::from_utf8(&buf[..head_end])
            .map_err(|_| RequestError::InvalidResponse("non-UTF8 response headers".to_string()))?;
        let rest = &buf[head_end + 4..];

        let mut lines = head.split("\r\n");
        let mut status_parts = lines.next().unwrap_or("").split_ascii_whitespace();
        let version = status_parts
            .next()
            .ok_or_else(|| RequestError::InvalidResponse("empty status line".to_string()))?;
        if !version.starts_with("HTTP/") {
            return Err(RequestError::InvalidResponse(format!(
                "invalid HTTP version: {version}"
            )));
        }
        let code_text = status_parts
            .next()
            .ok_or_else(|| RequestError::InvalidResponse("missing HTTP status code".to_string()))?;
        let status = code_text.parse::<u16>().map_err(|_| {
            RequestError::InvalidResponse(format!("invalid HTTP status code: {code_text}"))
        })?;

        let mut headers = Vec::new();
        let mut content_length = None;
        let mut chunked = false;
        for line in lines {
            if let Some((name, value)) = line.split_once(':') {
                let lower = name.trim().to_ascii_lowercase();
                let trimmed = value.trim();
                if lower == "content-length" {
                    let parsed = trimmed.parse::<usize>().map_err(|_| {
                        RequestError::InvalidResponse(format!("invalid content-length: {trimmed}"))
                    })?;
                    if let Some(prev) = content_length
                        && prev != parsed
                    {
                        return Err(RequestError::InvalidResponse(
                            "conflicting content-length headers".to_string(),
                        ));
                    }
                    content_length = Some(parsed);
                } else if lower == "transfer-encoding"
                    && trimmed
                        .split(',')
                        .any(|t| t.trim().eq_ignore_ascii_case("chunked"))
                {
                    chunked = true;
                }
                headers.push((lower, trimmed.to_string()));
            }
        }

        if (100..200).contains(&status) && status != 101 {
            buf = rest;
            continue;
        }

        let body = if status == 204 || status == 304 {
            Vec::new()
        } else if chunked {
            decode_chunked(rest)?
        } else if let Some(len) = content_length {
            if rest.len() < len {
                return Err(RequestError::InvalidResponse(
                    "unexpected EOF reading response body".to_string(),
                ));
            }
            rest[..len].to_vec()
        } else {
            rest.to_vec()
        };

        return Ok(Response {
            status,
            headers,
            body,
        });
    }
}

pub fn request(
    socket_path: &Path,
    method: Method,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    timeout: Duration,
) -> Result<Response, RequestError> {
    let request = encode_request(method, route, headers, body)?;
    let deadline = Instant::now() + timeout;
    let mut stream = UnixStream::connect(socket_path).map_err(|err| classify_io(&err))?;
    write_all_with_deadline(&mut stream, &request, deadline)?;
    let raw = read_all_with_deadline(&mut stream, deadline)?;
    if raw.is_empty() {
        return Err(classify_io(&io::Error::new(
            ErrorKind::ConnectionReset,
            "socket hang up",
        )));
    }
    parse_response(&raw)
}

pub fn get(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    timeout: Duration,
) -> Result<Response, RequestError> {
    request(socket_path, Method::Get, route, headers, &[], timeout)
}

pub fn post(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    timeout: Duration,
) -> Result<Response, RequestError> {
    request(socket_path, Method::Post, route, headers, body, timeout)
}

pub fn put(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    timeout: Duration,
) -> Result<Response, RequestError> {
    request(socket_path, Method::Put, route, headers, body, timeout)
}

pub fn patch(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    timeout: Duration,
) -> Result<Response, RequestError> {
    request(socket_path, Method::Patch, route, headers, body, timeout)
}

pub fn delete(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    timeout: Duration,
) -> Result<Response, RequestError> {
    request(socket_path, Method::Delete, route, headers, &[], timeout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_1xx_followed_by_200() {
        let raw = concat!(
            "HTTP/1.1 100 Continue\r\n",
            "\r\n",
            "HTTP/1.1 102 Processing\r\n",
            "X-Step: 1\r\n",
            "\r\n",
            "HTTP/1.1 200 OK\r\n",
            "Content-Type: application/json\r\n",
            "Content-Length: 11\r\n",
            "\r\n",
            "{\"ok\":true}",
        );

        let response = parse_response(raw.as_bytes()).expect("parse 1xx + 200");
        assert_eq!(response.status, 200);
        assert!(response.is_success());
        assert_eq!(response.header("content-type"), Some("application/json"));
        assert_eq!(response.body, br#"{"ok":true}"#);
    }

    #[test]
    fn parses_204_and_304_as_empty_body() {
        let raw_204 = b"HTTP/1.1 204 No Content\r\nX-Empty: yes\r\n\r\nignored";
        let resp_204 = parse_response(raw_204).expect("parse 204");
        assert_eq!(resp_204.status, 204);
        assert!(resp_204.is_success());
        assert!(resp_204.body.is_empty());

        let raw_304 = b"HTTP/1.1 304 Not Modified\r\nETag: \"abc\"\r\n\r\n";
        let resp_304 = parse_response(raw_304).expect("parse 304");
        assert_eq!(resp_304.status, 304);
        assert!(!resp_304.is_success());
        assert!(resp_304.body.is_empty());
    }

    #[test]
    fn parses_content_length_and_truncates_trailing_bytes() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhelloextra";
        let response = parse_response(raw).expect("parse content-length");
        assert_eq!(response.status, 200);
        assert_eq!(response.body, b"hello");
    }

    #[test]
    fn rejects_short_content_length_body() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nshort";
        let err = parse_response(raw).expect_err("expected short body error");
        assert_eq!(
            err,
            RequestError::InvalidResponse("unexpected EOF reading response body".to_string())
        );
    }

    #[test]
    fn rejects_conflicting_content_length_headers() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nContent-Length: 6\r\n\r\nhello!";
        let err = parse_response(raw).expect_err("expected conflicting content-length error");
        assert_eq!(
            err,
            RequestError::InvalidResponse("conflicting content-length headers".to_string())
        );
    }

    #[test]
    fn parses_chunked_response_with_extensions_and_trailers() {
        let raw = concat!(
            "HTTP/1.1 200 OK\r\n",
            "Transfer-Encoding: gzip, chunked\r\n",
            "\r\n",
            "6;ext=1\r\n",
            "hello \r\n",
            "5\r\n",
            "world\r\n",
            "0\r\n",
            "\r\n",
        );

        let response = parse_response(raw.as_bytes()).expect("parse chunked");
        assert_eq!(response.status, 200);
        assert_eq!(response.body, b"hello world");

        let with_trailer = concat!(
            "HTTP/1.1 200 OK\r\n",
            "Transfer-Encoding: chunked\r\n",
            "\r\n",
            "2\r\n",
            "ok\r\n",
            "0\r\n",
            "X-Checksum: 123\r\n",
            "\r\n",
        );
        let trailer_resp = parse_response(with_trailer.as_bytes()).expect("parse chunked trailer");
        assert_eq!(trailer_resp.body, b"ok");
    }

    #[test]
    fn rejects_chunk_size_overflow() {
        for overflow in [usize::MAX, usize::MAX - 1] {
            let raw = format!(
                "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{overflow:x}\r\nabc\r\n"
            );
            let err = parse_response(raw.as_bytes()).expect_err("expected overflow error");
            assert_eq!(
                err,
                RequestError::InvalidResponse("chunk size overflow".to_string())
            );
        }
    }

    #[test]
    fn rejects_truncated_chunk_terminator() {
        for raw in [
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nok\r\n0\r\n".as_slice(),
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r".as_slice(),
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n0\r\nX-Trailer: 1\r\n"
                .as_slice(),
        ] {
            let err = parse_response(raw).expect_err("expected truncated terminator error");
            assert_eq!(
                err,
                RequestError::InvalidResponse("truncated chunked terminator".to_string())
            );
        }
    }

    #[test]
    fn parses_eof_body_without_length_or_chunked() {
        let raw = b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\nplain eof payload";
        let response = parse_response(raw).expect("parse eof body");
        assert_eq!(response.status, 200);
        assert_eq!(response.body, b"plain eof payload");
    }

    #[test]
    fn rejects_incomplete_headers_and_truncated_chunk() {
        assert!(matches!(
            parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n"),
            Err(RequestError::InvalidResponse(_))
        ));
        assert!(matches!(
            parse_response(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nabc"),
            Err(RequestError::InvalidResponse(_))
        ));
    }

    #[test]
    fn rejects_invalid_routes() {
        for bad in [
            "",
            "api/ping",
            "/api/with space",
            "/api/with\ttab",
            "/api/with\0nul",
            "/api/with\r\nHeader: x",
            "/api/with\x7fdel",
        ] {
            assert!(!is_valid_route(bad), "expected invalid route: {bad:?}");
            let err =
                encode_request(Method::Get, bad, &[], &[]).expect_err("expected invalid route");
            assert!(matches!(err, RequestError::Io { code: "EINVAL", .. }));
        }
    }

    #[test]
    fn rejects_bad_header_names_and_crlf_bypass() {
        let bad_cases = [
            ("", "value"),
            ("bad name", "value"),
            ("bad:name", "value"),
            ("bad\tname", "value"),
            ("content-length\r\n", "99"),
            ("ho\rst", "evil"),
            ("transfer-encoding\n", "chunked"),
            ("x-test", "ok\r\nTransfer-Encoding: chunked"),
            ("x-test", "ok\nInjected: 1"),
            ("x-test", "ok\0nul"),
        ];

        for (name, value) in bad_cases {
            let headers = vec![(name.to_string(), value.to_string())];
            let err = encode_request(Method::Post, "/api/test", &headers, b"{}")
                .expect_err("expected bad header rejection");
            assert!(
                matches!(err, RequestError::Io { code: "EINVAL", .. }),
                "case=({name:?}, {value:?}) err={err:?}"
            );
        }
    }

    #[test]
    fn filters_managed_framing_headers_and_respects_custom_host() {
        let headers = vec![
            ("Host".to_string(), "vibest.local".to_string()),
            ("Connection".to_string(), "keep-alive".to_string()),
            ("Content-Length".to_string(), "999".to_string()),
            ("Transfer-Encoding".to_string(), "chunked".to_string()),
            ("X-Custom".to_string(), "ok".to_string()),
        ];

        let encoded = encode_request(Method::Patch, "/api/issue/29", &headers, b"abc")
            .expect("encode request");
        let text = String::from_utf8(encoded).expect("utf8 request");

        assert_eq!(
            text,
            concat!(
                "PATCH /api/issue/29 HTTP/1.1\r\n",
                "Host: vibest.local\r\n",
                "X-Custom: ok\r\n",
                "content-length: 3\r\n",
                "connection: close\r\n",
                "\r\n",
                "abc",
            )
        );
    }
}
