const MAX_JSON_DEPTH: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReqHead {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
}

struct JsonCursor<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonCursor<'a> {
    fn new(input: &'a str) -> Self {
        Self {
            bytes: input.as_bytes(),
            pos: 0,
        }
    }

    fn skip_whitespace(&mut self) {
        while let Some(&b) = self.bytes.get(self.pos) {
            if matches!(b, b' ' | b'\t' | b'\r' | b'\n') {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn next_byte(&mut self) -> Option<u8> {
        let byte = self.bytes.get(self.pos).copied()?;
        self.pos += 1;
        Some(byte)
    }

    fn consume(&mut self, expected: u8) -> Option<()> {
        self.skip_whitespace();
        if self.next_byte()? == expected {
            Some(())
        } else {
            None
        }
    }

    fn parse_hex4(&mut self) -> Option<u16> {
        let mut value: u16 = 0;
        for _ in 0..4 {
            let digit = match self.next_byte()? {
                b @ b'0'..=b'9' => (b - b'0') as u16,
                b @ b'a'..=b'f' => (b - b'a' + 10) as u16,
                b @ b'A'..=b'F' => (b - b'A' + 10) as u16,
                _ => return None,
            };
            value = (value << 4) | digit;
        }
        Some(value)
    }

    fn parse_string(&mut self) -> Option<String> {
        self.consume(b'"')?;
        let mut out = String::new();
        let mut chunk_start = self.pos;

        while let Some(byte) = self.next_byte() {
            match byte {
                b'"' => {
                    let tail = std::str::from_utf8(&self.bytes[chunk_start..self.pos - 1]).ok()?;
                    out.push_str(tail);
                    return Some(out);
                }
                b'\\' => {
                    let prefix =
                        std::str::from_utf8(&self.bytes[chunk_start..self.pos - 1]).ok()?;
                    out.push_str(prefix);
                    match self.next_byte()? {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{0008}'),
                        b'f' => out.push('\u{000C}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let code = self.parse_hex4()?;
                            if (0xD800..=0xDBFF).contains(&code) {
                                if self.next_byte()? != b'\\' || self.next_byte()? != b'u' {
                                    return None;
                                }
                                let low = self.parse_hex4()?;
                                if !(0xDC00..=0xDFFF).contains(&low) {
                                    return None;
                                }
                                let combined = 0x10000
                                    + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                                out.push(char::from_u32(combined)?);
                            } else if (0xDC00..=0xDFFF).contains(&code) {
                                return None;
                            } else {
                                out.push(char::from_u32(code as u32)?);
                            }
                        }
                        _ => return None,
                    }
                    chunk_start = self.pos;
                }
                0x00..=0x1F => return None,
                _ => {}
            }
        }
        None
    }

    fn parse_headers(&mut self) -> Option<Vec<(String, String)>> {
        self.consume(b'[')?;
        self.skip_whitespace();
        let mut headers = Vec::new();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Some(headers);
        }
        loop {
            self.consume(b'[')?;
            let name = self.parse_string()?;
            self.consume(b',')?;
            let value = self.parse_string()?;
            self.consume(b']')?;
            headers.push((name, value));
            self.skip_whitespace();
            match self.next_byte()? {
                b',' => continue,
                b']' => return Some(headers),
                _ => return None,
            }
        }
    }

    fn skip_literal(&mut self, literal: &[u8]) -> Option<()> {
        if self.bytes.get(self.pos..)?.starts_with(literal) {
            self.pos += literal.len();
            Some(())
        } else {
            None
        }
    }

    fn skip_number(&mut self) -> Option<()> {
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.next_byte()? {
            b'0' => {}
            b'1'..=b'9' => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return None,
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !self.next_byte()?.is_ascii_digit() {
                return None;
            }
            while self.peek().is_some_and(|b| b.is_ascii_digit()) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !self.next_byte()?.is_ascii_digit() {
                return None;
            }
            while self.peek().is_some_and(|b| b.is_ascii_digit()) {
                self.pos += 1;
            }
        }
        Some(())
    }

    fn skip_value(&mut self, depth: usize) -> Option<()> {
        if depth > MAX_JSON_DEPTH {
            return None;
        }
        self.skip_whitespace();
        match self.peek()? {
            b'"' => {
                let _ = self.parse_string()?;
                Some(())
            }
            b'{' => {
                self.pos += 1;
                self.skip_whitespace();
                if self.peek() == Some(b'}') {
                    self.pos += 1;
                    return Some(());
                }
                loop {
                    let _ = self.parse_string()?;
                    self.consume(b':')?;
                    self.skip_value(depth + 1)?;
                    self.skip_whitespace();
                    match self.next_byte()? {
                        b',' => continue,
                        b'}' => return Some(()),
                        _ => return None,
                    }
                }
            }
            b'[' => {
                self.pos += 1;
                self.skip_whitespace();
                if self.peek() == Some(b']') {
                    self.pos += 1;
                    return Some(());
                }
                loop {
                    self.skip_value(depth + 1)?;
                    self.skip_whitespace();
                    match self.next_byte()? {
                        b',' => continue,
                        b']' => return Some(()),
                        _ => return None,
                    }
                }
            }
            b't' => self.skip_literal(b"true"),
            b'f' => self.skip_literal(b"false"),
            b'n' => self.skip_literal(b"null"),
            b'-' | b'0'..=b'9' => self.skip_number(),
            _ => None,
        }
    }
}

pub fn decode_req_head(bytes: &[u8]) -> Option<ReqHead> {
    let text = std::str::from_utf8(bytes).ok()?;
    let mut cursor = JsonCursor::new(text);
    cursor.consume(b'{')?;
    cursor.skip_whitespace();

    let mut method: Option<String> = None;
    let mut path: Option<String> = None;
    let mut headers: Option<Vec<(String, String)>> = None;

    if cursor.peek() != Some(b'}') {
        loop {
            let key = cursor.parse_string()?;
            cursor.consume(b':')?;
            match key.as_str() {
                "method" => method = Some(cursor.parse_string()?),
                "path" => path = Some(cursor.parse_string()?),
                "headers" => headers = Some(cursor.parse_headers()?),
                _ => cursor.skip_value(0)?,
            }
            cursor.skip_whitespace();
            match cursor.next_byte()? {
                b',' => continue,
                b'}' => break,
                _ => return None,
            }
        }
    } else {
        cursor.pos += 1;
    }

    cursor.skip_whitespace();
    if cursor.pos != cursor.bytes.len() {
        return None;
    }

    Some(ReqHead {
        method: method?,
        path: path?,
        headers: headers?,
    })
}

fn push_escaped_string(out: &mut Vec<u8>, value: &str) {
    out.push(b'"');
    for ch in value.chars() {
        match ch {
            '"' => out.extend_from_slice(b"\\\""),
            '\\' => out.extend_from_slice(b"\\\\"),
            '\u{0008}' => out.extend_from_slice(b"\\b"),
            '\u{000C}' => out.extend_from_slice(b"\\f"),
            '\n' => out.extend_from_slice(b"\\n"),
            '\r' => out.extend_from_slice(b"\\r"),
            '\t' => out.extend_from_slice(b"\\t"),
            c if (c as u32) < 0x20 => {
                let hex = format!("\\u{:04x}", c as u32);
                out.extend_from_slice(hex.as_bytes());
            }
            c => {
                let mut buf = [0u8; 4];
                out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes());
            }
        }
    }
    out.push(b'"');
}

pub fn encode_res_head(status: u16, headers: &[(String, String)]) -> Vec<u8> {
    let mut out = Vec::with_capacity(64 + headers.len() * 32);
    out.extend_from_slice(b"{\"status\":");
    out.extend_from_slice(status.to_string().as_bytes());
    out.extend_from_slice(b",\"headers\":[");
    for (index, (name, value)) in headers.iter().enumerate() {
        if index > 0 {
            out.push(b',');
        }
        out.push(b'[');
        push_escaped_string(&mut out, name);
        out.push(b',');
        push_escaped_string(&mut out, value);
        out.push(b']');
    }
    out.extend_from_slice(b"]}");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_valid_req_head_with_escapes_and_extra_fields() {
        let payload = br#"{
            "extra": [1, true, null, {"nested": "ok"}],
            "headers": [
                ["content-type", "application/json"],
                ["x-note", "line1\n\"quoted\"\\path\u0020\uD83D\uDE80"]
            ],
            "path": "/api/session?a=1&b=2",
            "method": "POST"
        }"#;

        let head = decode_req_head(payload).expect("valid req head");
        assert_eq!(head.method, "POST");
        assert_eq!(head.path, "/api/session?a=1&b=2");
        assert_eq!(
            head.headers,
            vec![
                ("content-type".to_string(), "application/json".to_string()),
                (
                    "x-note".to_string(),
                    "line1\n\"quoted\"\\path \u{1F680}".to_string()
                ),
            ]
        );
    }

    #[test]
    fn rejects_malformed_req_head_payloads() {
        let invalid_cases: &[&[u8]] = &[
            b"",
            b"not json",
            b"{}",
            br#"{"method":"GET","path":"/a"}"#,
            br#"{"method":"GET","path":"/a","headers":[["only-one"]]}"#,
            br#"{"method":"GET","path":"/a","headers":[["a","b","c"]]}"#,
            br#"{"method":"GET","path":"/a","headers":[]} trailing"#,
            br#"{"method":"GET","path":"/a","headers":[["x","\uD800"]]}"#,
            b"\xff\xfe",
        ];

        for case in invalid_cases {
            assert_eq!(decode_req_head(case), None, "case={case:?}");
        }
    }

    #[test]
    fn encodes_res_head_with_escaped_strings() {
        let encoded = encode_res_head(
            200,
            &[
                ("content-type".to_string(), "text/plain".to_string()),
                (
                    "x-escaped".to_string(),
                    "a\"b\\c\nd\re\tf\u{0001}".to_string(),
                ),
            ],
        );

        assert_eq!(
            String::from_utf8(encoded).expect("utf8"),
            r#"{"status":200,"headers":[["content-type","text/plain"],["x-escaped","a\"b\\c\nd\re\tf\u0001"]]}"#
        );
    }
}
