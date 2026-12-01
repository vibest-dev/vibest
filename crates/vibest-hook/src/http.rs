use std::io::{self, BufRead, BufReader, ErrorKind, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::{Duration, Instant};

const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_CHUNK_LINE_BYTES: usize = 4 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Attempt {
    Ok {
        body: Vec<u8>,
    },
    Failed {
        retry: bool,
        reason: String,
        detail: String,
    },
}

enum IoFailure {
    Timeout,
    Io(io::Error),
    Malformed(String),
}

struct ResponseHead {
    status: u16,
    content_length: Option<usize>,
    chunked: bool,
}

fn failed(retry: bool, reason: String, detail: String) -> Attempt {
    Attempt::Failed {
        retry,
        reason,
        detail,
    }
}

fn errno_code(error: &io::Error) -> &'static str {
    match error.kind() {
        ErrorKind::NotFound => "ENOENT",
        ErrorKind::ConnectionRefused => "ECONNREFUSED",
        ErrorKind::ConnectionReset | ErrorKind::UnexpectedEof => "ECONNRESET",
        ErrorKind::ConnectionAborted => "ECONNABORTED",
        ErrorKind::BrokenPipe => "EPIPE",
        ErrorKind::PermissionDenied => "EACCES",
        ErrorKind::TimedOut | ErrorKind::WouldBlock => "timeout",
        ErrorKind::InvalidInput => "EINVAL",
        _ => "EIO",
    }
}

fn is_timeout(error: &io::Error) -> bool {
    matches!(error.kind(), ErrorKind::TimedOut | ErrorKind::WouldBlock)
}

fn classify_request_error(error: &io::Error) -> Attempt {
    let code = errno_code(error);
    match error.kind() {
        ErrorKind::NotFound | ErrorKind::ConnectionRefused => failed(
            true,
            "vibestd unreachable".to_string(),
            format!("{code}: {error}"),
        ),
        _ => failed(
            false,
            format!("vibest harness hook failed ({code})"),
            format!("{code}: {error}"),
        ),
    }
}

fn timeout_attempt() -> Attempt {
    failed(
        false,
        "vibest harness hook failed (timeout)".to_string(),
        "timeout: request timed out".to_string(),
    )
}

fn response_error_attempt(detail: String) -> Attempt {
    failed(
        false,
        "vibest harness hook failed (response)".to_string(),
        detail,
    )
}

fn remaining_until(deadline: Instant) -> Result<Duration, IoFailure> {
    match deadline.checked_duration_since(Instant::now()) {
        Some(remaining) if !remaining.is_zero() => Ok(remaining),
        _ => Err(IoFailure::Timeout),
    }
}

fn apply_write_timeout(stream: &UnixStream, deadline: Instant) -> Result<(), IoFailure> {
    let remaining = remaining_until(deadline)?.max(Duration::from_millis(1));
    match stream.set_write_timeout(Some(remaining)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::InvalidInput => Ok(()),
        Err(error) => Err(IoFailure::Io(error)),
    }
}

fn apply_read_timeout(reader: &BufReader<UnixStream>, deadline: Instant) -> Result<(), IoFailure> {
    let remaining = remaining_until(deadline)?.max(Duration::from_millis(1));
    if !reader.buffer().is_empty() {
        return Ok(());
    }
    match reader.get_ref().set_read_timeout(Some(remaining)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::InvalidInput => Ok(()),
        Err(error) => Err(IoFailure::Io(error)),
    }
}

fn sanitize_header_field(value: &str) -> String {
    value
        .chars()
        .filter(|ch| *ch != '\r' && *ch != '\n')
        .collect()
}

fn encode_request(route: &str, headers: &[(String, String)], body: &[u8]) -> Vec<u8> {
    let mut request = Vec::with_capacity(256 + body.len());
    let _ = write!(request, "POST {route} HTTP/1.1\r\n");

    if !headers.iter().any(|(name, _)| name == "host") {
        request.extend_from_slice(b"host: localhost\r\n");
    }

    for (name, value) in headers {
        if name == "connection" || name == "content-length" {
            continue;
        }
        let clean_name = sanitize_header_field(name);
        let clean_value = sanitize_header_field(value);
        let _ = write!(request, "{clean_name}: {clean_value}\r\n");
    }

    let _ = write!(request, "content-length: {}\r\n", body.len());
    request.extend_from_slice(b"connection: close\r\n\r\n");
    request.extend_from_slice(body);
    request
}

fn write_all_with_deadline(
    stream: &mut UnixStream,
    data: &[u8],
    deadline: Instant,
) -> Result<(), IoFailure> {
    let mut offset = 0;
    while offset < data.len() {
        apply_write_timeout(stream, deadline)?;

        match stream.write(&data[offset..]) {
            Ok(0) => {
                return Err(IoFailure::Io(io::Error::new(
                    ErrorKind::BrokenPipe,
                    "write zero bytes",
                )));
            }
            Ok(written) => offset += written,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) if is_timeout(&error) => return Err(IoFailure::Timeout),
            Err(error) => return Err(IoFailure::Io(error)),
        }
    }
    Ok(())
}

fn read_line_with_deadline(
    reader: &mut BufReader<UnixStream>,
    deadline: Instant,
    max_len: usize,
) -> Result<Option<Vec<u8>>, IoFailure> {
    let mut line = Vec::new();
    loop {
        apply_read_timeout(reader, deadline)?;

        let chunk = match reader.fill_buf() {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) if is_timeout(&error) => return Err(IoFailure::Timeout),
            Err(error) => return Err(IoFailure::Io(error)),
        };

        if chunk.is_empty() {
            if line.is_empty() {
                return Ok(None);
            }
            return Err(IoFailure::Malformed("unexpected EOF in header".to_string()));
        }

        if let Some(newline_index) = chunk.iter().position(|byte| *byte == b'\n') {
            let take = newline_index + 1;
            if line.len() + take > max_len {
                return Err(IoFailure::Malformed("line exceeded limit".to_string()));
            }
            line.extend_from_slice(&chunk[..take]);
            reader.consume(take);
            if line.ends_with(b"\n") {
                line.pop();
            }
            if line.ends_with(b"\r") {
                line.pop();
            }
            return Ok(Some(line));
        }

        let len = chunk.len();
        if line.len() + len > max_len {
            return Err(IoFailure::Malformed("line exceeded limit".to_string()));
        }
        line.extend_from_slice(chunk);
        reader.consume(len);
    }
}

fn read_exact_with_deadline(
    reader: &mut BufReader<UnixStream>,
    mut remaining_bytes: usize,
    deadline: Instant,
    out: &mut Vec<u8>,
) -> Result<(), IoFailure> {
    let mut scratch = [0u8; 8192];
    while remaining_bytes > 0 {
        apply_read_timeout(reader, deadline)?;

        let to_read = remaining_bytes.min(scratch.len());
        match reader.read(&mut scratch[..to_read]) {
            Ok(0) => {
                return Err(IoFailure::Malformed(
                    "unexpected EOF reading response body".to_string(),
                ));
            }
            Ok(read_count) => {
                out.extend_from_slice(&scratch[..read_count]);
                remaining_bytes -= read_count;
            }
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) if is_timeout(&error) => return Err(IoFailure::Timeout),
            Err(error) => return Err(IoFailure::Io(error)),
        }
    }
    Ok(())
}

fn read_to_eof_with_deadline(
    reader: &mut BufReader<UnixStream>,
    deadline: Instant,
) -> Result<Vec<u8>, IoFailure> {
    let mut out = Vec::new();
    let mut scratch = [0u8; 8192];
    loop {
        apply_read_timeout(reader, deadline)?;

        match reader.read(&mut scratch) {
            Ok(0) => return Ok(out),
            Ok(read_count) => out.extend_from_slice(&scratch[..read_count]),
            Err(error) if error.kind() == ErrorKind::Interrupted => continue,
            Err(error) if is_timeout(&error) => return Err(IoFailure::Timeout),
            Err(error) => return Err(IoFailure::Io(error)),
        }
    }
}

fn read_chunked_body(
    reader: &mut BufReader<UnixStream>,
    deadline: Instant,
) -> Result<Vec<u8>, IoFailure> {
    let mut out = Vec::new();
    loop {
        let Some(size_line) = read_line_with_deadline(reader, deadline, MAX_CHUNK_LINE_BYTES)?
        else {
            return Err(IoFailure::Malformed(
                "unexpected EOF reading chunk size".to_string(),
            ));
        };
        let size_text = std::str::from_utf8(&size_line)
            .map_err(|_| IoFailure::Malformed("non-UTF8 chunk size".to_string()))?;
        let hex = size_text.split(';').next().unwrap_or("").trim();
        let chunk_size = usize::from_str_radix(hex, 16)
            .map_err(|_| IoFailure::Malformed(format!("invalid chunk size: {hex}")))?;

        if chunk_size == 0 {
            loop {
                match read_line_with_deadline(reader, deadline, MAX_CHUNK_LINE_BYTES)? {
                    Some(trailer) if !trailer.is_empty() => continue,
                    _ => return Ok(out),
                }
            }
        }

        read_exact_with_deadline(reader, chunk_size, deadline, &mut out)?;
        match read_line_with_deadline(reader, deadline, MAX_CHUNK_LINE_BYTES)? {
            Some(ending) if ending.is_empty() => {}
            _ => {
                return Err(IoFailure::Malformed(
                    "missing CRLF after chunk payload".to_string(),
                ));
            }
        }
    }
}

fn parse_status_line(line: &[u8]) -> Result<u16, IoFailure> {
    let text = std::str::from_utf8(line)
        .map_err(|_| IoFailure::Malformed("non-UTF8 status line".to_string()))?;
    let mut parts = text.split_ascii_whitespace();
    let version = parts
        .next()
        .ok_or_else(|| IoFailure::Malformed("empty status line".to_string()))?;
    if !version.starts_with("HTTP/") {
        return Err(IoFailure::Malformed(format!(
            "invalid HTTP version: {version}"
        )));
    }
    let code_text = parts
        .next()
        .ok_or_else(|| IoFailure::Malformed("missing HTTP status code".to_string()))?;
    code_text
        .parse::<u16>()
        .map_err(|_| IoFailure::Malformed(format!("invalid HTTP status code: {code_text}")))
}

fn read_response_head(
    reader: &mut BufReader<UnixStream>,
    deadline: Instant,
) -> Result<Option<ResponseHead>, IoFailure> {
    loop {
        let Some(status_line) = read_line_with_deadline(reader, deadline, MAX_HEADER_BYTES)? else {
            return Ok(None);
        };
        let status = parse_status_line(&status_line)?;
        let mut total_bytes = status_line.len();
        let mut content_length = None;
        let mut chunked = false;

        loop {
            let Some(header_line) = read_line_with_deadline(reader, deadline, MAX_HEADER_BYTES)?
            else {
                return Err(IoFailure::Malformed(
                    "unexpected EOF reading response headers".to_string(),
                ));
            };
            if header_line.is_empty() {
                break;
            }
            total_bytes += header_line.len();
            if total_bytes > MAX_HEADER_BYTES {
                return Err(IoFailure::Malformed(
                    "response headers exceeded limit".to_string(),
                ));
            }
            if let Ok(text) = std::str::from_utf8(&header_line)
                && let Some((name, value)) = text.split_once(':')
            {
                let lower = name.trim().to_ascii_lowercase();
                let trimmed = value.trim();
                if lower == "content-length" {
                    let parsed = trimmed.parse::<usize>().map_err(|_| {
                        IoFailure::Malformed(format!("invalid content-length: {trimmed}"))
                    })?;
                    content_length = Some(parsed);
                } else if lower == "transfer-encoding"
                    && trimmed
                        .split(',')
                        .any(|token| token.trim().eq_ignore_ascii_case("chunked"))
                {
                    chunked = true;
                }
            }
        }

        if (100..200).contains(&status) && status != 101 {
            continue;
        }

        return Ok(Some(ResponseHead {
            status,
            content_length,
            chunked,
        }));
    }
}

pub fn post(
    socket_path: &Path,
    route: &str,
    headers: &[(String, String)],
    body: &[u8],
    timeout: Duration,
) -> Attempt {
    let deadline = Instant::now() + timeout;

    let mut stream = match UnixStream::connect(socket_path) {
        Ok(stream) => stream,
        Err(error) => return classify_request_error(&error),
    };

    let request_bytes = encode_request(route, headers, body);
    if let Err(failure) = write_all_with_deadline(&mut stream, &request_bytes, deadline) {
        return match failure {
            IoFailure::Timeout => timeout_attempt(),
            IoFailure::Io(error) => classify_request_error(&error),
            IoFailure::Malformed(message) => response_error_attempt(message),
        };
    }

    let mut reader = BufReader::new(stream);
    let head = match read_response_head(&mut reader, deadline) {
        Ok(Some(head)) => head,
        Ok(None) => {
            return classify_request_error(&io::Error::new(
                ErrorKind::ConnectionReset,
                "socket hang up",
            ));
        }
        Err(IoFailure::Timeout) => return timeout_attempt(),
        Err(IoFailure::Io(error)) => return classify_request_error(&error),
        Err(IoFailure::Malformed(message)) => return response_error_attempt(message),
    };

    let response_body = if head.status == 204 || head.status == 304 {
        Ok(Vec::new())
    } else if head.chunked {
        read_chunked_body(&mut reader, deadline)
    } else if let Some(len) = head.content_length {
        let mut buf = Vec::with_capacity(len.min(64 * 1024));
        read_exact_with_deadline(&mut reader, len, deadline, &mut buf).map(|()| buf)
    } else {
        read_to_eof_with_deadline(&mut reader, deadline)
    };

    let response_body = match response_body {
        Ok(bytes) => bytes,
        Err(IoFailure::Timeout) => return timeout_attempt(),
        Err(IoFailure::Io(error)) => return response_error_attempt(error.to_string()),
        Err(IoFailure::Malformed(message)) => return response_error_attempt(message),
    };

    if (200..300).contains(&head.status) {
        Attempt::Ok {
            body: response_body,
        }
    } else {
        let text = String::from_utf8_lossy(&response_body);
        failed(
            head.status == 503,
            format!("vibest harness hook failed (HTTP {})", head.status),
            format!("http={}: {text}", head.status),
        )
    }
}
