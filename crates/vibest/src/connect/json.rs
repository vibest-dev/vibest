use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct ReqHead {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
}

#[derive(Serialize)]
struct ResHead<'a> {
    status: u16,
    headers: &'a [(String, String)],
}

pub fn decode_req_head(bytes: &[u8]) -> Option<ReqHead> {
    serde_json::from_slice(bytes).ok()
}

pub fn encode_res_head(status: u16, headers: &[(String, String)]) -> Vec<u8> {
    serde_json::to_vec(&ResHead { status, headers }).expect("response head serializes")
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
            assert!(decode_req_head(case).is_none(), "case={case:?}");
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
