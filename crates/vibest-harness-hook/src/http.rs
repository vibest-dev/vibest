use std::io::{self, ErrorKind, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Attempt {
    Ok {
        body: Vec<u8>,
    },
    Failed {
        retry: bool,
        reason: String,
        detail: String,
    },
}

fn failed(retry: bool, reason: impl Into<String>, detail: impl Into<String>) -> Attempt {
    Attempt::Failed {
        retry,
        reason: reason.into(),
        detail: detail.into(),
    }
}

fn classify_io(error: &io::Error) -> Attempt {
    let code = match error.kind() {
        ErrorKind::NotFound => "ENOENT",
        ErrorKind::ConnectionRefused => "ECONNREFUSED",
        ErrorKind::ConnectionReset | ErrorKind::UnexpectedEof => "ECONNRESET",
        ErrorKind::ConnectionAborted => "ECONNABORTED",
        ErrorKind::BrokenPipe => "EPIPE",
        ErrorKind::PermissionDenied => "EACCES",
        ErrorKind::TimedOut | ErrorKind::WouldBlock => "timeout",
        ErrorKind::InvalidInput => "EINVAL",
        _ => "EIO",
    };
    if matches!(
        error.kind(),
        ErrorKind::NotFound | ErrorKind::ConnectionRefused
    ) {
        failed(true, "vibestd unreachable", format!("{code}: {error}"))
    } else {
        failed(
            false,
            format!("vibest harness hook failed ({code})"),
            format!("{code}: {error}"),
        )
    }
}

fn timeout_failure() -> Attempt {
    failed(
        false,
        "vibest harness hook failed (timeout)",
        "timeout: request timed out",
    )
}

fn remaining_until(deadline: Instant) -> Result<Duration, Attempt> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|d| !d.is_zero())
        .ok_or_else(timeout_failure)
}

fn encode_request(route: &str, headers: &[(String, String)], body: &[u8]) -> Vec<u8> {
    let mut req = Vec::with_capacity(256 + body.len());
    let _ = write!(req, "POST {route} HTTP/1.1\r\n");
    if !headers.iter().any(|(name, _)| name == "host") {
        req.extend_from_slice(b"host: localhost\r\n");
    }
    for (name, value) in headers {
        if name != "connection" && name != "content-length" {
            let clean_name = name.replace(['\r', '\n'], "");
            let clean_value = value.replace(['\r', '\n'], "");
            let _ = write!(req, "{clean_name}: {clean_value}\r\n");
        }
    }
    let _ = write!(
        req,
        "content-length: {}\r\nconnection: close\r\n\r\n",
        body.len()
    );
    req.extend_from_slice(body);
    req
}

fn write_all_with_deadline(
    stream: &mut UnixStream,
    data: &[u8],
    deadline: Instant,
) -> Result<(), Attempt> {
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

fn read_all_with_deadline(stream: &mut UnixStream, deadline: Instant) -> Result<Vec<u8>, Attempt> {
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

fn decode_chunked(mut rest: &[u8]) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    loop {
        let crlf = rest
            .windows(2)
            .position(|w| w == b"\r\n")
            .ok_or_else(|| "unexpected EOF reading chunk size".to_string())?;
        let line =
            std::str::from_utf8(&rest[..crlf]).map_err(|_| "non-UTF8 chunk size".to_string())?;
        let hex = line.split(';').next().unwrap_or("").trim();
        let size =
            usize::from_str_radix(hex, 16).map_err(|_| format!("invalid chunk size: {hex}"))?;
        rest = &rest[crlf + 2..];
        if size == 0 {
            return Ok(body);
        }
        if rest.len() < size + 2 || &rest[size..size + 2] != b"\r\n" {
            return Err("truncated or malformed chunk payload".to_string());
        }
        body.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
}

fn parse_response(mut buf: &[u8]) -> Result<(u16, Vec<u8>), String> {
    loop {
        let head_end = buf
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .ok_or_else(|| "incomplete HTTP response headers".to_string())?;
        let head = std::str::from_utf8(&buf[..head_end])
            .map_err(|_| "non-UTF8 response headers".to_string())?;
        let rest = &buf[head_end + 4..];

        let mut lines = head.split("\r\n");
        let mut status_parts = lines.next().unwrap_or("").split_ascii_whitespace();
        let version = status_parts
            .next()
            .ok_or_else(|| "empty status line".to_string())?;
        if !version.starts_with("HTTP/") {
            return Err(format!("invalid HTTP version: {version}"));
        }
        let code_text = status_parts
            .next()
            .ok_or_else(|| "missing HTTP status code".to_string())?;
        let status = code_text
            .parse::<u16>()
            .map_err(|_| format!("invalid HTTP status code: {code_text}"))?;

        let mut content_length = None;
        let mut chunked = false;
        for line in lines {
            if let Some((name, value)) = line.split_once(':') {
                let lower = name.trim().to_ascii_lowercase();
                let trimmed = value.trim();
                if lower == "content-length" {
                    content_length = Some(
                        trimmed
                            .parse::<usize>()
                            .map_err(|_| format!("invalid content-length: {trimmed}"))?,
                    );
                } else if lower == "transfer-encoding"
                    && trimmed
                        .split(',')
                        .any(|t| t.trim().eq_ignore_ascii_case("chunked"))
                {
                    chunked = true;
                }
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
                return Err("unexpected EOF reading response body".to_string());
            }
            rest[..len].to_vec()
        } else {
            rest.to_vec()
        };

        return Ok((status, body));
    }
}

pub(crate) fn post(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    timeout: Duration,
) -> Attempt {
    let deadline = Instant::now() + timeout;
    let mut stream = match UnixStream::connect(socket_path) {
        Ok(stream) => stream,
        Err(err) => return classify_io(&err),
    };
    let request = encode_request(route, headers, body);
    if let Err(attempt) = write_all_with_deadline(&mut stream, &request, deadline) {
        return attempt;
    }
    let raw = match read_all_with_deadline(&mut stream, deadline) {
        Ok(raw) => raw,
        Err(attempt) => return attempt,
    };
    if raw.is_empty() {
        return classify_io(&io::Error::new(
            ErrorKind::ConnectionReset,
            "socket hang up",
        ));
    }
    let (status, response_body) = match parse_response(&raw) {
        Ok(parsed) => parsed,
        Err(detail) => return failed(false, "vibest harness hook failed (response)", detail),
    };
    if (200..300).contains(&status) {
        Attempt::Ok {
            body: response_body,
        }
    } else {
        let text = String::from_utf8_lossy(&response_body);
        failed(
            status == 503,
            format!("vibest harness hook failed (HTTP {status})"),
            format!("http={status}: {text}"),
        )
    }
}
