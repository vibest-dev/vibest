//! Temporary, removed in the next commit: prints the generated types the chat view reads, then fails so that the
//! hosted log keeps them.

#[test]
fn prints_the_types_of_the_chat() {
    let types = include_str!(concat!(env!("OUT_DIR"), "/types.rs"));
    let wanted = [
        "SessionTranscript",
        "VibestUi",
        "SessionQueue",
        "SessionQueued",
        "SessionRequest",
        "SessionAsked",
        "SessionPermission",
        "SessionPlan",
        "SessionQuestion",
        "SessionSend",
        "SessionAck",
        "SessionInbox",
        "EventSessionTranscript",
        "EventSessionRequest",
        "EventSessionInbox",
        "Attachment",
        "Inbox",
    ];
    let mut out = String::new();
    let mut on = false;
    let mut depth = 0i32;
    for line in types.lines() {
        if !on && (line.starts_with("pub struct ") || line.starts_with("pub enum ")) {
            let name = line.split_whitespace().nth(2).unwrap_or_default();
            let name = name.trim_end_matches(['{', '(', ';']);
            on = name == "Event" || wanted.iter().any(|w| name.starts_with(w));
            depth = 0;
        }
        if on {
            out.push_str(line);
            out.push('\n');
            depth += line.matches('{').count() as i32 - line.matches('}').count() as i32;
            if depth <= 0 && (line.ends_with('}') || line.ends_with(';')) {
                on = false;
            }
        }
    }
    panic!("\n{out}");
}
