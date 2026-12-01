use std::io::{self, BufRead, BufReader, ErrorKind, Read, Write};
use std::os::unix::net::UnixStream;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::json::ReqHead;

const MAX_HEADER_LINE_BYTES: usize = 65_536;
const MAX_HEADER_BLOCK_BYTES: usize = 1_048_576;
const RESPONSE_CHUNK_BYTES: usize = 16_384;

#[derive(Clone)]
pub struct SharedStream(Arc<UnixStream>);

impl SharedStream {
    pub fn new(stream: Arc<UnixStream>) -> Self {
        Self(stream)
    }
}

impl Read for SharedStream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        (&*self.0).read(buf)
    }
}

impl Write for SharedStream {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        (&*self.0).write(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

pub fn is_http_token(value: &str) -> bool {
    !value.is_empty()
        && value.bytes().all(|b| {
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
        })
}

pub fn is_valid_path(path: &str) -> bool {
    !path.is_empty()
        && (path.starts_with('/') || path == "*")
        && path.bytes().all(|b| b > 0x20 && b != 0x7F)
}

fn is_valid_header_value(value: &str) -> bool {
    !value.bytes().any(|b| matches!(b, b'\r' | b'\n' | b'\0'))
}

fn parse_content_length(value: &str) -> Option<u64> {
    let trimmed = value.trim();
    if trimmed.is_empty() || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    trimmed.parse::<u64>().ok()
}

fn method_expects_content_length(method: &str) -> bool {
    method.eq_ignore_ascii_case("POST")
        || method.eq_ignore_ascii_case("PUT")
        || method.eq_ignore_ascii_case("PATCH")
}

pub struct ValidatedRequestHead {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    has_host: bool,
    content_length: Option<u64>,
}

impl ValidatedRequestHead {
    pub fn parse(head: ReqHead) -> Option<Self> {
        if !is_http_token(&head.method) || !is_valid_path(&head.path) {
            return None;
        }

        let mut headers = Vec::with_capacity(head.headers.len());
        let mut has_host = false;
        let mut content_length: Option<u64> = None;

        for (name, value) in head.headers {
            if !is_http_token(&name) || !is_valid_header_value(&value) {
                return None;
            }
            if name.eq_ignore_ascii_case("transfer-encoding") {
                return None;
            }
            if name.eq_ignore_ascii_case("connection") {
                continue;
            }
            if name.eq_ignore_ascii_case("content-length") {
                let parsed = parse_content_length(&value)?;
                if let Some(previous) = content_length
                    && previous != parsed
                {
                    return None;
                }
                content_length = Some(parsed);
                continue;
            }
            if name.eq_ignore_ascii_case("host") {
                if has_host {
                    return None;
                }
                has_host = true;
            }
            headers.push((name, value));
        }

        Some(Self {
            method: head.method,
            path: head.path,
            headers,
            has_host,
            content_length,
        })
    }

    pub fn is_head_request(&self) -> bool {
        self.method.eq_ignore_ascii_case("HEAD")
    }
}

#[derive(Clone, Copy)]
enum RequestBodyFraming {
    ContentLength(u64),
    Chunked,
    None,
}

fn encode_request_head(head: &ValidatedRequestHead, framing: RequestBodyFraming) -> Vec<u8> {
    let mut out = Vec::with_capacity(256);
    let _ = write!(out, "{} {} HTTP/1.1\r\n", head.method, head.path);

    if !head.has_host {
        out.extend_from_slice(b"host: localhost\r\n");
    }

    for (name, value) in &head.headers {
        let _ = write!(out, "{name}: {value}\r\n");
    }

    match framing {
        RequestBodyFraming::ContentLength(len) => {
            let _ = write!(out, "content-length: {len}\r\n");
        }
        RequestBodyFraming::Chunked => {
            out.extend_from_slice(b"transfer-encoding: chunked\r\n");
        }
        RequestBodyFraming::None => {}
    }

    out.extend_from_slice(b"connection: close\r\n\r\n");
    out
}

pub struct RequestWriter {
    stream: SharedStream,
    pending_head: Option<ValidatedRequestHead>,
    chunked: bool,
    failed: bool,
}

impl RequestWriter {
    pub fn new(stream: SharedStream, head: ValidatedRequestHead) -> Self {
        Self {
            stream,
            pending_head: Some(head),
            chunked: false,
            failed: false,
        }
    }

    pub fn write_data(&mut self, data: &[u8]) {
        if self.failed || data.is_empty() {
            return;
        }

        if let Some(head) = self.pending_head.take() {
            let framing = match head.content_length {
                Some(len) => RequestBodyFraming::ContentLength(len),
                None => {
                    self.chunked = true;
                    RequestBodyFraming::Chunked
                }
            };
            let raw_head = encode_request_head(&head, framing);
            if self.stream.write_all(&raw_head).is_err() {
                self.failed = true;
                return;
            }
        }

        let write_result = if self.chunked {
            let mut prefix = Vec::with_capacity(18);
            let _ = write!(prefix, "{:x}\r\n", data.len());
            self.stream
                .write_all(&prefix)
                .and_then(|()| self.stream.write_all(data))
                .and_then(|()| self.stream.write_all(b"\r\n"))
        } else {
            self.stream.write_all(data)
        };

        if write_result.is_err() {
            self.failed = true;
        }
    }

    pub fn finish(mut self) {
        if self.failed {
            return;
        }

        if let Some(head) = self.pending_head.take() {
            let framing = match head.content_length {
                Some(len) => RequestBodyFraming::ContentLength(len),
                None if method_expects_content_length(&head.method) => {
                    RequestBodyFraming::ContentLength(0)
                }
                None => RequestBodyFraming::None,
            };
            let raw_head = encode_request_head(&head, framing);
            let _ = self.stream.write_all(&raw_head);
        } else if self.chunked {
            let _ = self.stream.write_all(b"0\r\n\r\n");
        }
    }
}

struct ParsedResponseHead {
    status: u16,
    headers: Vec<(String, String)>,
    chunked: bool,
    content_length: Option<u64>,
}

fn read_retry(reader: &mut impl Read, buf: &mut [u8]) -> io::Result<usize> {
    loop {
        match reader.read(buf) {
            Ok(count) => return Ok(count),
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        }
    }
}

fn read_line_bounded(
    reader: &mut impl BufRead,
    max_bytes: usize,
) -> Result<Option<String>, String> {
    let mut line = Vec::new();
    loop {
        let available = match reader.fill_buf() {
            Ok(buf) => buf,
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(err.to_string()),
        };

        if available.is_empty() {
            if line.is_empty() {
                return Ok(None);
            }
            return Err("unexpected EOF reading HTTP line".to_string());
        }

        if let Some(newline_pos) = available.iter().position(|&b| b == b'\n') {
            let take = newline_pos + 1;
            if line.len() + take > max_bytes {
                return Err("HTTP header line too long".to_string());
            }
            line.extend_from_slice(&available[..take]);
            reader.consume(take);
            if line.ends_with(b"\n") {
                line.pop();
            }
            if line.ends_with(b"\r") {
                line.pop();
            }
            let text =
                String::from_utf8(line).map_err(|_| "non-UTF8 HTTP header line".to_string())?;
            return Ok(Some(text));
        }

        let take = available.len();
        if line.len() + take > max_bytes {
            return Err("HTTP header line too long".to_string());
        }
        line.extend_from_slice(available);
        reader.consume(take);
    }
}

fn read_response_head(reader: &mut impl BufRead) -> Result<ParsedResponseHead, String> {
    loop {
        let status_line = read_line_bounded(reader, MAX_HEADER_LINE_BYTES)?
            .ok_or_else(|| "socket hang up".to_string())?;

        let mut total_bytes = status_line.len();
        let mut status_parts = status_line.split_ascii_whitespace();
        let version = status_parts
            .next()
            .ok_or_else(|| "empty HTTP status line".to_string())?;
        if !version.starts_with("HTTP/") {
            return Err(format!("invalid HTTP version: {version}"));
        }
        let code_text = status_parts
            .next()
            .ok_or_else(|| "missing HTTP status code".to_string())?;
        let status = code_text
            .parse::<u16>()
            .map_err(|_| format!("invalid HTTP status code: {code_text}"))?;

        let mut headers = Vec::new();
        let mut chunked = false;
        let mut content_length: Option<u64> = None;

        loop {
            let line = read_line_bounded(reader, MAX_HEADER_LINE_BYTES)?
                .ok_or_else(|| "incomplete HTTP response headers".to_string())?;
            total_bytes += line.len() + 2;
            if total_bytes > MAX_HEADER_BLOCK_BYTES {
                return Err("HTTP response headers too large".to_string());
            }
            if line.is_empty() {
                break;
            }
            let (raw_name, raw_value) = line
                .split_once(':')
                .ok_or_else(|| "malformed HTTP response header".to_string())?;
            let name = raw_name.trim().to_ascii_lowercase();
            if name.is_empty() {
                return Err("empty HTTP response header name".to_string());
            }
            let value = raw_value.trim().to_string();
            if name == "transfer-encoding" {
                if let Some(final_coding) = value
                    .split(',')
                    .map(str::trim)
                    .rfind(|token| !token.is_empty())
                {
                    chunked = final_coding.eq_ignore_ascii_case("chunked");
                }
            } else if name == "content-length" {
                let parsed = parse_content_length(&value)
                    .ok_or_else(|| format!("invalid content-length: {value}"))?;
                if let Some(previous) = content_length
                    && previous != parsed
                {
                    return Err("conflicting content-length headers".to_string());
                }
                content_length = Some(parsed);
            }
            headers.push((name, value));
        }

        if (100..200).contains(&status) && status != 101 {
            continue;
        }

        return Ok(ParsedResponseHead {
            status,
            headers,
            chunked,
            content_length,
        });
    }
}

fn stream_chunked_body<F>(
    reader: &mut impl BufRead,
    cancelled: &AtomicBool,
    on_data: &mut F,
) -> Result<bool, String>
where
    F: FnMut(&[u8]) -> bool,
{
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Ok(false);
        }
        let size_line = read_line_bounded(reader, MAX_HEADER_LINE_BYTES)?
            .ok_or_else(|| "unexpected EOF reading chunk size".to_string())?;
        let hex = size_line.split(';').next().unwrap_or("").trim();
        let chunk_size =
            u64::from_str_radix(hex, 16).map_err(|_| format!("invalid chunk size: {hex}"))?;

        if chunk_size == 0 {
            loop {
                let trailer = read_line_bounded(reader, MAX_HEADER_LINE_BYTES)?
                    .ok_or_else(|| "unexpected EOF reading chunk trailers".to_string())?;
                if trailer.is_empty() {
                    return Ok(true);
                }
            }
        }

        if !stream_fixed_body(reader, chunk_size, cancelled, on_data)? {
            return Ok(false);
        }

        let mut crlf = [0u8; 2];
        reader
            .read_exact(&mut crlf)
            .map_err(|err| err.to_string())?;
        if &crlf != b"\r\n" {
            return Err("malformed chunk terminator".to_string());
        }
    }
}

fn stream_fixed_body<F>(
    reader: &mut impl BufRead,
    mut remaining: u64,
    cancelled: &AtomicBool,
    on_data: &mut F,
) -> Result<bool, String>
where
    F: FnMut(&[u8]) -> bool,
{
    let mut buf = [0u8; RESPONSE_CHUNK_BYTES];
    while remaining > 0 {
        if cancelled.load(Ordering::SeqCst) {
            return Ok(false);
        }
        let want = usize::try_from(remaining)
            .unwrap_or(buf.len())
            .min(buf.len());
        let count = read_retry(reader, &mut buf[..want]).map_err(|e| e.to_string())?;
        if count == 0 {
            return Err("unexpected EOF reading response body".to_string());
        }
        if !on_data(&buf[..count]) {
            return Ok(false);
        }
        remaining -= count as u64;
    }
    Ok(true)
}

fn stream_eof_body<F>(
    reader: &mut impl BufRead,
    cancelled: &AtomicBool,
    on_data: &mut F,
) -> Result<bool, String>
where
    F: FnMut(&[u8]) -> bool,
{
    let mut buf = [0u8; RESPONSE_CHUNK_BYTES];
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Ok(false);
        }
        let count = read_retry(reader, &mut buf).map_err(|e| e.to_string())?;
        if count == 0 {
            return Ok(true);
        }
        if !on_data(&buf[..count]) {
            return Ok(false);
        }
    }
}

pub fn stream_response<H, D, E>(
    stream: SharedStream,
    is_head_request: bool,
    cancelled: &AtomicBool,
    mut on_head: H,
    mut on_data: D,
    mut on_end: E,
) -> Result<(), String>
where
    H: FnMut(u16, &[(String, String)]) -> bool,
    D: FnMut(&[u8]) -> bool,
    E: FnMut(),
{
    let mut reader = BufReader::new(stream);
    let head = read_response_head(&mut reader)?;

    if cancelled.load(Ordering::SeqCst) {
        return Ok(());
    }

    if !on_head(head.status, &head.headers) {
        return Ok(());
    }

    let has_no_body = is_head_request
        || head.status == 204
        || head.status == 304
        || (100..200).contains(&head.status);

    let completed = if has_no_body {
        true
    } else if head.chunked {
        stream_chunked_body(&mut reader, cancelled, &mut on_data)?
    } else if let Some(len) = head.content_length {
        stream_fixed_body(&mut reader, len, cancelled, &mut on_data)?
    } else {
        stream_eof_body(&mut reader, cancelled, &mut on_data)?
    };

    if completed && !cancelled.load(Ordering::SeqCst) {
        on_end();
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn validates_request_headers_and_rejects_smuggling() {
        let invalid = [
            ReqHead {
                method: "POST".to_string(),
                path: "/a".to_string(),
                headers: vec![("bad name".to_string(), "v".to_string())],
            },
            ReqHead {
                method: "POST".to_string(),
                path: "/a".to_string(),
                headers: vec![("x-ok".to_string(), "v\r\ninjected: 1".to_string())],
            },
            ReqHead {
                method: "POST".to_string(),
                path: "/a".to_string(),
                headers: vec![("x-ok".to_string(), "v\0nul".to_string())],
            },
            ReqHead {
                method: "POST".to_string(),
                path: "/a".to_string(),
                headers: vec![
                    ("content-length".to_string(), "5".to_string()),
                    ("transfer-encoding".to_string(), "chunked".to_string()),
                ],
            },
            ReqHead {
                method: "POST".to_string(),
                path: "/a".to_string(),
                headers: vec![("content-length".to_string(), "not-a-number".to_string())],
            },
            ReqHead {
                method: "POST".to_string(),
                path: "/a".to_string(),
                headers: vec![
                    ("content-length".to_string(), "5".to_string()),
                    ("content-length".to_string(), "6".to_string()),
                ],
            },
            ReqHead {
                method: "GET".to_string(),
                path: "/a".to_string(),
                headers: vec![
                    ("host".to_string(), "a".to_string()),
                    ("Host".to_string(), "b".to_string()),
                ],
            },
        ];

        for head in invalid {
            assert!(ValidatedRequestHead::parse(head).is_none());
        }
    }

    #[test]
    fn checks_final_transfer_encoding_and_rejects_empty_response_header_name() {
        let mut chunked_last =
            Cursor::new(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: gzip, chunked\r\n\r\n");
        assert!(read_response_head(&mut chunked_last).expect("ok").chunked);

        let mut chunked_not_last =
            Cursor::new(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked, gzip\r\n\r\n");
        assert!(
            !read_response_head(&mut chunked_not_last)
                .expect("ok")
                .chunked
        );

        let mut empty_name = Cursor::new(b"HTTP/1.1 200 OK\r\n: val\r\n\r\n");
        assert!(read_response_head(&mut empty_name).is_err());
    }
}
