//! A `text/event-stream` reader: `data:` lines (joined with newlines) and an optional `event:` make a frame, which a
//! blank line ends. Comments (`: keepalive`) and other fields are skipped.

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Frame {
    pub event: Option<String>,
    pub data: String,
}

#[derive(Debug, Default)]
pub struct SseReader {
    line: Vec<u8>,
    event: Option<String>,
    data: Option<String>,
}

impl SseReader {
    /// Feeds the next bytes of the stream; returns the frames they complete.
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Frame> {
        let mut frames = vec![];
        for &byte in bytes {
            if byte != b'\n' {
                self.line.push(byte);
                continue;
            }
            let line = String::from_utf8_lossy(&self.line).trim_end_matches('\r').to_owned();
            self.line.clear();
            if line.is_empty() {
                let event = self.event.take();
                if let Some(data) = self.data.take() {
                    frames.push(Frame { event, data });
                }
                continue;
            }
            let (field, value) = line.split_once(':').unwrap_or((&line, ""));
            let value = value.strip_prefix(' ').unwrap_or(value);
            match field {
                "data" => match &mut self.data {
                    Some(data) => {
                        data.push('\n');
                        data.push_str(value);
                    }
                    None => self.data = Some(value.to_owned()),
                },
                "event" => self.event = Some(value.to_owned()),
                _ => {}
            }
        }
        frames
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(event: Option<&str>, data: &str) -> Frame {
        Frame {
            event: event.map(String::from),
            data: data.into(),
        }
    }

    #[test]
    fn reads_frames_split_across_chunks() {
        let mut reader = SseReader::default();
        assert_eq!(reader.push(b"data: {\"a\""), vec![]);
        assert_eq!(reader.push(b":1}\n"), vec![]);
        assert_eq!(
            reader.push(b"\ndata: 2\n\n"),
            vec![frame(None, "{\"a\":1}"), frame(None, "2")]
        );
    }

    #[test]
    fn skips_comments_and_joins_data_lines() {
        let mut reader = SseReader::default();
        let frames = reader.push(b": keepalive\n\nid: 7\ndata: one\ndata:two\r\n\r\n");
        assert_eq!(frames, vec![frame(None, "one\ntwo")]);
    }

    #[test]
    fn keeps_the_event_name() {
        let mut reader = SseReader::default();
        let frames = reader.push(b"event: effect/http-api/stream/failure\ndata: {}\n\ndata: next\n\n");
        assert_eq!(
            frames,
            vec![frame(Some("effect/http-api/stream/failure"), "{}"), frame(None, "next")]
        );
    }
}
