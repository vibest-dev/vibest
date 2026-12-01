pub const PIPE_MAGIC: &[u8; 8] = b"VBHTTP01";

pub const FRAME_REQ_HEAD: u8 = 1;
pub const FRAME_REQ_DATA: u8 = 2;
pub const FRAME_REQ_END: u8 = 3;
pub const FRAME_RES_HEAD: u8 = 4;
pub const FRAME_RES_DATA: u8 = 5;
pub const FRAME_RES_END: u8 = 6;
pub const FRAME_RST: u8 = 7;
pub const FRAME_PING: u8 = 8;
pub const FRAME_PONG: u8 = 9;

pub const HEADER_BYTES: usize = 9;

const COMPACT_THRESHOLD: usize = 65_536;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub kind: u8,
    pub stream_id: u32,
    pub payload: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MagicStatus {
    Pending,
    Ok,
    Mismatch,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PushResult {
    pub magic: MagicStatus,
    pub frames: Vec<Frame>,
}

pub fn encode_frame(kind: u8, stream_id: u32, payload: &[u8]) -> Vec<u8> {
    let payload_len = u32::try_from(payload.len()).expect("frame payload exceeds u32::MAX");
    let mut out = Vec::with_capacity(HEADER_BYTES + payload.len());
    out.push(kind);
    out.extend_from_slice(&stream_id.to_be_bytes());
    out.extend_from_slice(&payload_len.to_be_bytes());
    out.extend_from_slice(payload);
    out
}

pub struct FrameParser {
    buffer: Vec<u8>,
    offset: usize,
    magic_checked: bool,
}

impl Default for FrameParser {
    fn default() -> Self {
        Self::new()
    }
}

impl FrameParser {
    pub fn new() -> Self {
        Self {
            buffer: Vec::new(),
            offset: 0,
            magic_checked: false,
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> PushResult {
        if !chunk.is_empty() {
            self.buffer.extend_from_slice(chunk);
        }

        if !self.magic_checked {
            let unread = &self.buffer[self.offset..];
            let check_len = unread.len().min(PIPE_MAGIC.len());
            if unread[..check_len] != PIPE_MAGIC[..check_len] {
                return PushResult {
                    magic: MagicStatus::Mismatch,
                    frames: Vec::new(),
                };
            }
            if unread.len() < PIPE_MAGIC.len() {
                return PushResult {
                    magic: MagicStatus::Pending,
                    frames: Vec::new(),
                };
            }
            self.offset += PIPE_MAGIC.len();
            self.magic_checked = true;
        }

        let mut frames = Vec::new();
        loop {
            let unread = &self.buffer[self.offset..];
            if unread.len() < HEADER_BYTES {
                break;
            }
            let kind = unread[0];
            let stream_id = u32::from_be_bytes([unread[1], unread[2], unread[3], unread[4]]);
            let length = u32::from_be_bytes([unread[5], unread[6], unread[7], unread[8]]) as usize;
            let Some(frame_len) = HEADER_BYTES.checked_add(length) else {
                break;
            };
            if unread.len() < frame_len {
                break;
            }
            let payload = unread[HEADER_BYTES..frame_len].to_vec();
            self.offset += frame_len;
            frames.push(Frame {
                kind,
                stream_id,
                payload,
            });
        }

        self.compact_if_needed();

        PushResult {
            magic: MagicStatus::Ok,
            frames,
        }
    }

    fn compact_if_needed(&mut self) {
        if self.offset == self.buffer.len() {
            self.buffer.clear();
            self.offset = 0;
            if self.buffer.capacity() > COMPACT_THRESHOLD {
                self.buffer.shrink_to(COMPACT_THRESHOLD);
            }
        } else if self.offset >= COMPACT_THRESHOLD {
            self.buffer.drain(..self.offset);
            self.offset = 0;
            if self.buffer.len() <= COMPACT_THRESHOLD && self.buffer.capacity() > COMPACT_THRESHOLD
            {
                self.buffer.shrink_to(COMPACT_THRESHOLD);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constants_match_typescript_pipe_frame() {
        let ts = include_str!("../../../packages/client/src/pipe-frame.ts");
        let magic = std::str::from_utf8(PIPE_MAGIC).expect("utf8 magic");
        assert!(ts.contains(&format!("encode(\"{magic}\")")));
        assert!(ts.contains(&format!("FRAME_REQ_HEAD = {FRAME_REQ_HEAD}")));
        assert!(ts.contains(&format!("FRAME_REQ_DATA = {FRAME_REQ_DATA}")));
        assert!(ts.contains(&format!("FRAME_REQ_END = {FRAME_REQ_END}")));
        assert!(ts.contains(&format!("FRAME_RES_HEAD = {FRAME_RES_HEAD}")));
        assert!(ts.contains(&format!("FRAME_RES_DATA = {FRAME_RES_DATA}")));
        assert!(ts.contains(&format!("FRAME_RES_END = {FRAME_RES_END}")));
        assert!(ts.contains(&format!("FRAME_RST = {FRAME_RST}")));
        assert!(ts.contains(&format!("FRAME_PING = {FRAME_PING}")));
        assert!(ts.contains(&format!("FRAME_PONG = {FRAME_PONG}")));
        assert!(ts.contains(&format!("HEADER_BYTES = {HEADER_BYTES}")));
    }

    #[test]
    fn parses_magic_and_frames_one_byte_at_a_time() {
        let mut wire = Vec::new();
        wire.extend_from_slice(PIPE_MAGIC);
        wire.extend_from_slice(&encode_frame(FRAME_PING, 0, &[]));
        wire.extend_from_slice(&encode_frame(FRAME_REQ_DATA, 42, b"hello"));

        let mut parser = FrameParser::new();
        let mut frames = Vec::new();
        let mut saw_ok = false;

        for (index, byte) in wire.iter().enumerate() {
            let result = parser.push(&[*byte]);
            if index + 1 < PIPE_MAGIC.len() {
                assert_eq!(result.magic, MagicStatus::Pending);
                assert!(result.frames.is_empty());
            } else {
                assert_eq!(result.magic, MagicStatus::Ok);
                saw_ok = true;
            }
            frames.extend(result.frames);
        }

        assert!(saw_ok);
        assert_eq!(
            frames,
            vec![
                Frame {
                    kind: FRAME_PING,
                    stream_id: 0,
                    payload: Vec::new(),
                },
                Frame {
                    kind: FRAME_REQ_DATA,
                    stream_id: 42,
                    payload: b"hello".to_vec(),
                },
            ]
        );
    }

    #[test]
    fn detects_magic_mismatch_immediately() {
        let mut parser = FrameParser::new();
        assert_eq!(parser.push(b"VBHT").magic, MagicStatus::Pending);
        assert_eq!(parser.push(b"X").magic, MagicStatus::Mismatch);

        let mut parser_first = FrameParser::new();
        assert_eq!(parser_first.push(b"{").magic, MagicStatus::Mismatch);
    }

    #[test]
    fn shrinks_buffer_capacity_after_large_frame() {
        let mut parser = FrameParser::new();
        let mut wire = Vec::new();
        wire.extend_from_slice(PIPE_MAGIC);
        let big = vec![0xABu8; 256 * 1024];
        wire.extend_from_slice(&encode_frame(FRAME_REQ_DATA, 1, &big));

        let result = parser.push(&wire);
        assert_eq!(result.magic, MagicStatus::Ok);
        assert_eq!(result.frames.len(), 1);
        assert_eq!(result.frames[0].payload.len(), big.len());
        assert!(parser.buffer.capacity() <= COMPACT_THRESHOLD);
    }
}
