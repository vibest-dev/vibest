use std::io::{self, BufRead, BufReader, ErrorKind, Read, Write};
use std::os::unix::net::UnixStream;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::json::ReqHead;

const MAX_HEADER_LINE_BYTES: usize = 65_536;
const MAX_HEADER_BLOCK_BYTES: usize = 1_048_576;
const RESPONSE_CHUNK_BYTES: usize = 16_384;

pub fn is_valid_method(method: &str) -> bool {
    !method.is_empty()
        && method.bytes().all(|b| {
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

fn method_expects_content_length(method: &str) -> bool {
    method.eq_ignore_ascii_case("POST")
        || method.eq_ignore_ascii_case("PUT")
        || method.eq_ignore_ascii_case("PATCH")
}

fn sanitize_header_part(value: &str) -> String {
    value.replace(['\r', '\n'], "")
}

fn encode_request_head(head: &ReqHead, use_chunked: bool, implicit_zero_length: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(256);
    let _ = write!(out, "{} {} HTTP/1.1\r\n", head.method, head.path);

    let has_host = head
        .headers
        .iter()
        .any(|(name, _)| name.eq_ignore_ascii_case("host"));
    if !has_host {
        out.extend_from_slice(b"host: localhost\r\n");
    }

    for (name, value) in &head.headers {
        let clean_name = sanitize_header_part(name);
        if clean_name.is_empty()
            || clean_name.eq_ignore_ascii_case("connection")
            || clean_name.eq_ignore_ascii_case("transfer-encoding")
        {
            continue;
        }
        let clean_value = sanitize_header_part(value);
        let _ = write!(out, "{clean_name}: {clean_value}\r\n");
    }

    if use_chunked {
        out.extend_from_slice(b"transfer-encoding: chunked\r\n");
    } else if implicit_zero_length {
        out.extend_from_slice(b"content-length: 0\r\n");
    }

    out.extend_from_slice(b"connection: close\r\n\r\n");
    out
}

fn write_all_retry(stream: &mut UnixStream, bytes: &[u8]) -> io::Result<()> {
    stream.write_all(bytes)
}

fn flush_retry(stream: &mut UnixStream) -> io::Result<()> {
    loop {
        match stream.flush() {
            Ok(()) => return Ok(()),
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        }
    }
}

pub struct RequestWriter {
    stream: UnixStream,
    pending_head: Option<ReqHead>,
    has_content_length: bool,
    chunked: bool,
    failed: bool,
}

impl RequestWriter {
    pub fn new(stream: UnixStream, head: ReqHead) -> Self {
        let has_content_length = head.headers.iter().any(|(name, value)| {
            name.eq_ignore_ascii_case("content-length") && !value.trim().is_empty()
        });
        Self {
            stream,
            pending_head: Some(head),
            has_content_length,
            chunked: false,
            failed: false,
        }
    }

    pub fn write_data(&mut self, data: &[u8]) {
        if self.failed || data.is_empty() {
            return;
        }

        if let Some(head) = self.pending_head.take() {
            self.chunked = !self.has_content_length;
            let raw_head = encode_request_head(&head, self.chunked, false);
            if write_all_retry(&mut self.stream, &raw_head).is_err() {
                self.failed = true;
                return;
            }
        }

        let write_result = if self.chunked {
            let prefix = format!("{:x}\r\n", data.len());
            write_all_retry(&mut self.stream, prefix.as_bytes())
                .and_then(|()| write_all_retry(&mut self.stream, data))
                .and_then(|()| write_all_retry(&mut self.stream, b"\r\n"))
                .and_then(|()| flush_retry(&mut self.stream))
        } else {
            write_all_retry(&mut self.stream, data).and_then(|()| flush_retry(&mut self.stream))
        };

        if write_result.is_err() {
            self.failed = true;
        }
    }

    pub fn finish(mut self) {
        if self.failed {
            return;
        }

        let result = if let Some(head) = self.pending_head.take() {
            let implicit_zero =
                !self.has_content_length && method_expects_content_length(&head.method);
            let raw_head = encode_request_head(&head, false, implicit_zero);
            write_all_retry(&mut self.stream, &raw_head)
                .and_then(|()| flush_retry(&mut self.stream))
        } else if self.chunked {
            write_all_retry(&mut self.stream, b"0\r\n\r\n")
                .and_then(|()| flush_retry(&mut self.stream))
        } else {
            flush_retry(&mut self.stream)
        };

        let _ = result;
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

fn read_exact_retry(reader: &mut impl Read, mut buf: &mut [u8]) -> io::Result<()> {
    while !buf.is_empty() {
        let count = read_retry(reader, buf)?;
        if count == 0 {
            return Err(io::Error::new(
                ErrorKind::UnexpectedEof,
                "unexpected EOF reading response",
            ));
        }
        buf = &mut buf[count..];
    }
    Ok(())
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
            let value = raw_value.trim().to_string();
            if name == "transfer-encoding"
                && value
                    .split(',')
                    .any(|token| token.trim().eq_ignore_ascii_case("chunked"))
            {
                chunked = true;
            } else if name == "content-length" {
                let parsed = value
                    .parse::<u64>()
                    .map_err(|_| format!("invalid content-length: {value}"))?;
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
    let mut buf = [0u8; RESPONSE_CHUNK_BYTES];
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Ok(false);
        }
        let size_line = read_line_bounded(reader, MAX_HEADER_LINE_BYTES)?
            .ok_or_else(|| "unexpected EOF reading chunk size".to_string())?;
        let hex = size_line.split(';').next().unwrap_or("").trim();
        let mut remaining =
            u64::from_str_radix(hex, 16).map_err(|_| format!("invalid chunk size: {hex}"))?;

        if remaining == 0 {
            loop {
                let trailer = read_line_bounded(reader, MAX_HEADER_LINE_BYTES)?
                    .ok_or_else(|| "unexpected EOF reading chunk trailers".to_string())?;
                if trailer.is_empty() {
                    return Ok(true);
                }
            }
        }

        while remaining > 0 {
            if cancelled.load(Ordering::SeqCst) {
                return Ok(false);
            }
            let want = usize::try_from(remaining)
                .unwrap_or(buf.len())
                .min(buf.len());
            let count = read_retry(reader, &mut buf[..want]).map_err(|e| e.to_string())?;
            if count == 0 {
                return Err("unexpected EOF reading chunk payload".to_string());
            }
            if !on_data(&buf[..count]) {
                return Ok(false);
            }
            remaining -= count as u64;
        }

        let mut crlf = [0u8; 2];
        read_exact_retry(reader, &mut crlf).map_err(|e| e.to_string())?;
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
    stream: UnixStream,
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
