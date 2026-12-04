use std::fmt;
use std::io;
use std::path::PathBuf;

use serde_json::{Map, Value};

const PROMPT_MAX_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub struct TaggedError {
    pub status: u16,
    pub tag: String,
    pub message: String,
    pub body: Map<String, Value>,
}

impl TaggedError {
    pub fn from_response(status: u16, body_bytes: &[u8]) -> Option<Self> {
        let parsed = serde_json::from_slice::<Value>(body_bytes).ok()?;
        let Value::Object(obj) = parsed else {
            return None;
        };
        Self::from_object(status, obj)
    }

    pub fn from_object(status: u16, obj: Map<String, Value>) -> Option<Self> {
        let tag = obj.get("_tag")?.as_str()?.to_string();
        let message = format_tagged_error_message(&tag, &obj).unwrap_or_else(|| tag.clone());
        Some(Self {
            status,
            tag,
            message,
            body: obj,
        })
    }

    pub fn is_protocol_rejected(&self) -> bool {
        self.status == 426 || (self.status == 409 && self.tag == "ProtocolRejected")
    }
}

impl fmt::Display for TaggedError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.message == self.tag || self.message.is_empty() {
            write!(f, "{}", self.tag)
        } else {
            write!(f, "{}: {}", self.tag, self.message)
        }
    }
}

fn string_array(obj: &Map<String, Value>, key: &str) -> Option<Vec<String>> {
    obj.get(key)?
        .as_array()?
        .iter()
        .map(|item| item.as_str().map(str::to_owned))
        .collect()
}

fn format_ambiguous(noun: &str, obj: &Map<String, Value>) -> Option<String> {
    let prefix = obj.get("prefix")?.as_str()?;
    let matches = string_array(obj, "matches")?;
    Some(format!(
        "{prefix} matches {}; retry with more characters of the {noun} id",
        matches.join(", ")
    ))
}

pub fn format_tagged_error_message(tag: &str, obj: &Map<String, Value>) -> Option<String> {
    match tag {
        "NotInRepository" => {
            let path = obj.get("path")?.as_str()?;
            Some(format!("{path} is not inside a git repository"))
        }
        "AmbiguousSession" => format_ambiguous("session", obj),
        "AmbiguousIssue" => format_ambiguous("issue", obj),
        "AmbiguousAttention" => format_ambiguous("attention", obj),
        "UnknownMachine" => {
            let machine = obj.get("machine")?.as_str()?;
            let machines = string_array(obj, "machines")?;
            let quoted = serde_json::to_string(machine).ok()?;
            let known = if machines.is_empty() {
                "none is added (vibest machine add)".to_string()
            } else {
                format!("machines: {}", machines.join(", "))
            };
            Some(format!("unknown machine {quoted}; {known}"))
        }
        "NoSuchIssue" => {
            let issue_ref = obj.get("ref")?.as_str()?;
            Some(format!("no issue {issue_ref} in this project"))
        }
        "NoSuchAttention" => {
            let att_ref = obj.get("ref")?.as_str()?;
            Some(format!("no attention item {att_ref} in this project"))
        }
        "NoSuchProject" => {
            let project = obj.get("project")?.as_str()?;
            Some(format!("no project {project} on this machine"))
        }
        "DaemonStopping" => {
            let method = obj.get("method")?.as_str()?;
            Some(format!(
                "vibestd is stopping to be replaced; {method} was not run and nothing was recorded. Run it again once vibestd is back (vibest server status)"
            ))
        }
        "DaemonBusy" => {
            let blockers = obj.get("blockers")?.as_array()?;
            let mut lines = Vec::with_capacity(blockers.len() + 1);
            lines.push("vibestd was not stopped; still in use by:".to_string());
            for blocker in blockers {
                let id = blocker.get("id")?.as_str()?;
                let reason = blocker.get("reason")?.as_str()?;
                lines.push(format!("  {id}: {reason}"));
            }
            Some(lines.join("\n"))
        }
        "WrongInstance" => {
            let expected = obj.get("expected")?.as_str()?;
            let actual = obj
                .get("actual")
                .and_then(Value::as_str)
                .unwrap_or("unknown");
            Some(format!(
                "vibestd instance {actual} answers, not {expected}; nothing was stopped"
            ))
        }
        "SessionRefused" => {
            let plugin = obj.get("plugin")?.as_str()?;
            let reason = obj.get("reason")?.as_str()?;
            Some(format!("refused by {plugin}: {reason}"))
        }
        "PluginsNotActive" => {
            let plugins = string_array(obj, "plugins")?;
            if plugins.is_empty() {
                Some("plugins still loading".to_string())
            } else {
                Some(format!("plugins still loading: {}", plugins.join(", ")))
            }
        }
        "NoCallingSession" => Some(
            "vibest run is run by an agent in a session; to start working, run vibest in a terminal"
                .to_string(),
        ),
        "UnknownAgent" => {
            let agent = obj.get("agent")?.as_str()?;
            if let Some(invalid) = obj.get("invalid").and_then(Value::as_str) {
                return Some(format!("agent definition {agent} is invalid: {invalid}"));
            }
            let known_items = obj.get("known")?.as_array()?;
            let mut formatted = Vec::with_capacity(known_items.len());
            for entry in known_items {
                let id = entry.get("id")?.as_str()?;
                let description = entry.get("description")?.as_str()?;
                formatted.push(format!("{id} ({description})"));
            }
            let registered = if formatted.is_empty() {
                "none".to_string()
            } else {
                formatted.join("; ")
            };
            Some(format!(
                "no agent definition {agent}; registered: {registered}"
            ))
        }
        "NoHarnessChosen" => {
            let runnable = string_array(obj, "runnable")?;
            let note = if runnable.is_empty() {
                String::new()
            } else {
                format!("; this machine can run: {}", runnable.join(", "))
            };
            Some(format!(
                "no harness to inherit: name one, for example `vibest run claude -- <prompt>`{note}"
            ))
        }
        "AlreadyAdded" => {
            let machine = obj.get("machine")?.as_str()?;
            let id = obj.get("id")?.as_str()?;
            let prefix: String = id.chars().take(8).collect();
            Some(format!(
                "this is the vibestd already added as {machine} ({prefix}); use that name"
            ))
        }
        "PromptTooLarge" => {
            let bytes = obj.get("bytes")?.as_number()?;
            Some(format!(
                "the prompt is {bytes} bytes; another machine takes at most {PROMPT_MAX_BYTES} bytes (1 MiB)"
            ))
        }
        _ => {
            let message = obj.get("message")?.as_str()?;
            (!message.is_empty()).then(|| message.to_string())
        }
    }
}

#[derive(Debug)]
pub enum ApiError {
    Http(reqwest::Error),
    Timeout(String),
    Tagged(Box<TaggedError>),
    Status {
        status: u16,
        message: String,
        body: String,
    },
    InvalidUrl(url::ParseError),
    InvalidHeader {
        name: String,
        value: String,
    },
    Serialize {
        context: String,
        source: serde_json::Error,
    },
    Decode {
        context: String,
        source: serde_json::Error,
    },
    SseProtocol(String),
    SseFailure {
        event: String,
        data: String,
        tagged: Option<Box<TaggedError>>,
    },
    ServerUnavailable {
        socket: PathBuf,
        message: String,
        exited: bool,
    },
    Io(io::Error),
}

impl ApiError {
    pub fn from_error_response(status: u16, body: &[u8]) -> Self {
        if let Some(tagged) = TaggedError::from_response(status, body) {
            return Self::Tagged(Box::new(tagged));
        }
        let body_text = String::from_utf8_lossy(body).into_owned();
        let message = serde_json::from_slice::<Value>(body)
            .ok()
            .and_then(|value| {
                value
                    .get("message")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
            })
            .filter(|text| !text.is_empty())
            .unwrap_or_else(|| {
                let trimmed = body_text.trim();
                if trimmed.is_empty() {
                    format!("HTTP {status}")
                } else {
                    format!("HTTP {status}: {trimmed}")
                }
            });
        Self::Status {
            status,
            message,
            body: body_text,
        }
    }

    pub fn status(&self) -> Option<u16> {
        match self {
            Self::Tagged(tagged) => Some(tagged.status),
            Self::Status { status, .. } => Some(*status),
            _ => None,
        }
    }

    pub fn is_protocol_rejected(&self) -> bool {
        match self {
            Self::Tagged(tagged) => tagged.is_protocol_rejected(),
            Self::Status { status, .. } => *status == 426,
            _ => false,
        }
    }

    pub fn is_connect_error(&self) -> bool {
        match self {
            Self::Http(error) => error.is_connect(),
            _ => false,
        }
    }

    pub fn is_timeout(&self) -> bool {
        match self {
            Self::Http(error) => error.is_timeout(),
            Self::Timeout(_) => true,
            _ => false,
        }
    }
}

impl fmt::Display for ApiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Http(error) => write!(f, "HTTP transport error: {error}"),
            Self::Timeout(detail) => write!(f, "Timeout: {detail}"),
            Self::Tagged(tagged) => write!(f, "{tagged}"),
            Self::Status { message, .. } => write!(f, "{message}"),
            Self::InvalidUrl(error) => write!(f, "invalid URL: {error}"),
            Self::InvalidHeader { name, value } => {
                write!(f, "invalid HTTP header {name:?} = {value:?}")
            }
            Self::Serialize { context, source } => {
                write!(f, "failed to serialize {context}: {source}")
            }
            Self::Decode { context, source } => {
                write!(f, "failed to decode {context}: {source}")
            }
            Self::SseProtocol(detail) => write!(f, "SSE protocol error: {detail}"),
            Self::SseFailure {
                event,
                data,
                tagged,
            } => {
                if let Some(tagged) = tagged {
                    write!(f, "{tagged}")
                } else if data.trim().is_empty() {
                    write!(f, "SSE stream failure ({event})")
                } else {
                    write!(f, "SSE stream failure ({event}): {}", data.trim())
                }
            }
            Self::ServerUnavailable { message, .. } => write!(f, "ServerUnavailable: {message}"),
            Self::Io(error) => write!(f, "I/O error: {error}"),
        }
    }
}

impl std::error::Error for ApiError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Http(error) => Some(error),
            Self::InvalidUrl(error) => Some(error),
            Self::Serialize { source, .. } | Self::Decode { source, .. } => Some(source),
            Self::Io(error) => Some(error),
            _ => None,
        }
    }
}

impl From<reqwest::Error> for ApiError {
    fn from(error: reqwest::Error) -> Self {
        Self::Http(error)
    }
}

impl From<url::ParseError> for ApiError {
    fn from(error: url::ParseError) -> Self {
        Self::InvalidUrl(error)
    }
}

impl From<io::Error> for ApiError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_426_with_tagged_body_is_protocol_rejected() {
        let body = br#"{"_tag":"ProtocolRejected","protocol":21,"version":"0.2.0","message":"upgrade required","action":"vibest update","method":"session.list","callerProtocol":"20"}"#;
        let err = ApiError::from_error_response(426, body);
        assert!(matches!(err, ApiError::Tagged(_)));
        assert_eq!(err.status(), Some(426));
        assert!(err.is_protocol_rejected());

        let other_tag =
            ApiError::from_error_response(426, br#"{"_tag":"Upgrade","message":"old"}"#);
        assert!(other_tag.is_protocol_rejected());

        let plain_426 = ApiError::from_error_response(426, b"upgrade required");
        assert!(plain_426.is_protocol_rejected());
    }

    #[test]
    fn formats_all_seven_domain_tagged_errors() {
        let cases = [
            (
                403,
                r#"{"_tag":"SessionRefused","plugin":"vibest.guard","reason":"branch locked"}"#,
                "SessionRefused: refused by vibest.guard: branch locked",
            ),
            (
                503,
                r#"{"_tag":"PluginsNotActive","plugins":[]}"#,
                "PluginsNotActive: plugins still loading",
            ),
            (
                503,
                r#"{"_tag":"PluginsNotActive","plugins":["vibest.claude","vibest.pi"]}"#,
                "PluginsNotActive: plugins still loading: vibest.claude, vibest.pi",
            ),
            (
                422,
                r#"{"_tag":"NoCallingSession"}"#,
                "NoCallingSession: vibest run is run by an agent in a session; to start working, run vibest in a terminal",
            ),
            (
                404,
                r#"{"_tag":"UnknownAgent","agent":"ops","known":[{"id":"general","description":"does work"},{"id":"reviewer","description":"reviews"}]}"#,
                "UnknownAgent: no agent definition ops; registered: general (does work); reviewer (reviews)",
            ),
            (
                404,
                r#"{"_tag":"UnknownAgent","agent":"ops","known":[]}"#,
                "UnknownAgent: no agent definition ops; registered: none",
            ),
            (
                404,
                r#"{"_tag":"UnknownAgent","agent":"ops","known":[],"invalid":"missing frontmatter"}"#,
                "UnknownAgent: agent definition ops is invalid: missing frontmatter",
            ),
            (
                422,
                r#"{"_tag":"NoHarnessChosen","runnable":[]}"#,
                "NoHarnessChosen: no harness to inherit: name one, for example `vibest run claude -- <prompt>`",
            ),
            (
                422,
                r#"{"_tag":"NoHarnessChosen","runnable":["claude","pi"]}"#,
                "NoHarnessChosen: no harness to inherit: name one, for example `vibest run claude -- <prompt>`; this machine can run: claude, pi",
            ),
            (
                409,
                r#"{"_tag":"AlreadyAdded","machine":"mini","id":"123456789abcdef0"}"#,
                "AlreadyAdded: this is the vibestd already added as mini (12345678); use that name",
            ),
            (
                422,
                r#"{"_tag":"PromptTooLarge","bytes":2000000}"#,
                "PromptTooLarge: the prompt is 2000000 bytes; another machine takes at most 1048576 bytes (1 MiB)",
            ),
        ];

        for (status, body, expected) in cases {
            let err = ApiError::from_error_response(status, body.as_bytes());
            assert_eq!(err.to_string(), expected);
        }
    }
}
