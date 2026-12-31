//! Headless workflow tests exercising the full desktop client without a window or screen.

use std::time::{Duration, UNIX_EPOCH};

use rune::Key;
use serde_json::{Value, json};

use crate::testing::Client;

const LOCAL_ENV: &str = "00000000-0000-4000-8000-000000000001";
const SHOP_LEAD: &str = "ses_2ab7c0315001Qm4RtY8uIoPaSd";

fn shop_row() -> String {
    format!("session:{LOCAL_ENV}:{SHOP_LEAD}")
}

fn chat_send_overrides(sent_text: &str) -> Value {
    let send = format!("POST /api/session/{SHOP_LEAD}/send");
    let newer = format!("GET /api/experimental/session/{SHOP_LEAD}/message?cursor=newer%3Ac41%3A4096");
    let inbox = format!("GET /api/experimental/session/{SHOP_LEAD}/inbox");
    json!({
        "answers": {
            send.clone(): { "sessionId": SHOP_LEAD },
            newer: {
                "data": [],
                "cursor": { "previous": "newer:c41:4096", "next": null },
            },
        },
        "after": {
            send: [
                {
                    "answers": {
                        inbox: {
                            "data": [
                                {
                                    "id": 9,
                                    "type": "user",
                                    "payload": { "text": "Then open a pull request.", "files": [] },
                                    "delivery": "queue",
                                    "sender": { "type": "user" },
                                    "time": { "created": 1799999930000_i64 },
                                },
                                {
                                    "id": 10,
                                    "type": "user",
                                    "payload": { "text": sent_text, "files": [] },
                                    "delivery": "queue",
                                    "sender": { "type": "user" },
                                    "time": { "created": 1799999931000_i64 },
                                },
                            ],
                            "cursor": {},
                        }
                    }
                }
            ]
        },
    })
}

fn open_shop_chat(overrides: Value) -> (Client, String) {
    let row = shop_row();
    let field = format!("chat-field-{row}");
    let mut client = Client::open_with("crates/state/fixtures/chat.json", overrides);
    client.click("project-github.com/me/shop");
    client.click(&format!("pane-chat-{row}"));
    client.wait_until(|c| c.has_focus(&field) && c.has_text("The retry test fails. Fix it."));
    (client, field)
}

#[test]
fn write_to_a_lead_and_send() {
    let send = format!("POST /api/session/{SHOP_LEAD}/send");
    let (mut client, field) = open_shop_chat(chat_send_overrides("On Windows too."));

    client.type_text("On Windows too.");
    assert_eq!(
        client.focused().and_then(|el| el.text).as_deref(),
        Some("On Windows too.")
    );

    client.press(Key::Enter);
    client.wait_until(|c| !c.request_bodies(&send).is_empty() && c.has_text("On Windows too."));

    let sent = client.request_bodies(&send);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].as_ref().unwrap()["text"], "On Windows too.");
    assert!(client.has_focus(&field));
    assert_eq!(client.focused().and_then(|el| el.text).as_deref(), Some(""));
    assert!(client.has_text("On Windows too."));
}

#[test]
fn compose_chinese_and_send_without_losing_or_doubling_a_character() {
    let send = format!("POST /api/session/{SHOP_LEAD}/send");
    let message = "请帮我看一下";
    let (mut client, field) = open_shop_chat(chat_send_overrides(message));

    client.ime_preedit("qingbangwo");
    assert_eq!(client.focused_preedit().map(|(text, _)| text), Some("qingbangwo"));
    client.ime_commit("请帮我");
    assert_eq!(client.focused().and_then(|el| el.text).as_deref(), Some("请帮我"));

    client.ime_preedit("kanyixia");
    assert_eq!(client.focused_preedit().map(|(text, _)| text), Some("kanyixia"));
    client.ime_commit("看一下");
    assert_eq!(client.focused_preedit(), None);
    assert_eq!(client.focused().and_then(|el| el.text).as_deref(), Some(message));

    client.press(Key::Enter);
    client.wait_until(|c| !c.request_bodies(&send).is_empty() && c.has_text(message));

    let sent = client.request_bodies(&send);
    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].as_ref().unwrap()["text"], message);
    assert!(client.has_focus(&field));
    assert_eq!(client.focused().and_then(|el| el.text).as_deref(), Some(""));
    assert!(client.has_text(message));
}

#[test]
fn switch_between_two_projects_and_find_unsent_words_again() {
    let lead = "ses_000000000001FixtureFixture";
    let row = format!("session:{LOCAL_ENV}:{lead}");
    let field = format!("chat-field-{row}");
    let overrides = json!({
        "answers": {
            format!("GET /api/experimental/session/{lead}/message"): { "data": [], "cursor": { "previous": null, "next": null } },
            format!("GET /api/experimental/session/{lead}/inbox"): { "data": [], "cursor": {} },
            format!("GET /api/experimental/session/{lead}/permission"): { "data": [], "cursor": {} },
            format!("GET /api/experimental/session/{lead}/form"): { "data": [], "cursor": {} },
            "GET /api/experimental/command": { "data": [], "cursor": {} },
            "GET /api/harness/pi/model": { "data": [], "cursor": {} },
        }
    });
    let mut client = Client::open_with("crates/state/fixtures/project-groups.json", overrides);

    client.click(&format!("session-row-{row}"));
    client.click(&format!("pane-chat-{row}"));
    client.wait_until(|c| c.has_focus(&field));

    client.type_text("Keep the draft safe.");
    assert_eq!(
        client.focused().and_then(|el| el.text).as_deref(),
        Some("Keep the draft safe.")
    );

    client.click("project-github.com/acme/notebook");
    client.wait_until(|c| !c.has_element(&field));
    assert!(!client.has_text("Keep the draft safe."));

    client.click(&format!("session-row-{row}"));
    client.wait_until(|c| c.has_focus(&field));
    assert_eq!(
        client.focused().and_then(|el| el.text).as_deref(),
        Some("Keep the draft safe.")
    );
}

#[test]
fn open_and_answer_a_question_in_attention() {
    let stuck = "ses_000000000020FixtureFixture";
    let reply = format!("POST /api/experimental/session/{stuck}/permission/req_1/reply");
    let mut client = Client::open_script("features/hub/scripts/attention-says-yes.json");

    let ask_key = format!("ask-{stuck}");
    let allow_once = format!("chat-option-once-attention:session:{LOCAL_ENV}:{stuck}");

    client.click("attention");
    client.wait_until(|c| c.has_element(&ask_key));

    client.click(&ask_key);
    client.wait_until(|c| c.has_element(&allow_once) && c.has_text("Check the migration"));

    client.click(&allow_once);
    client.wait_until(|c| !c.request_bodies(&reply).is_empty() && !c.has_element(&ask_key));
    assert_eq!(client.request_bodies(&reply), vec![Some(json!({ "decision": "once" }))]);
}

#[test]
fn open_and_close_the_command_list_by_keyboard() {
    let overrides = json!({
        "answers": {
            "GET /api/experimental/command": {
                "data": [
                    { "name": "compact", "description": "Clear the conversation but keep a summary of it", "terminal": false },
                    { "name": "context", "description": "Show what fills the context", "terminal": false },
                ],
                "cursor": {},
            }
        }
    });
    let (mut client, field) = open_shop_chat(overrides);

    client.type_text("/");
    client.wait_until(|c| c.has_element("chat-commands-option-compact"));
    assert!(client.has_text("/compact"));
    assert!(client.has_focus(&field));

    client.press(Key::Escape);
    assert!(!client.has_element("chat-commands-option-compact"));
    assert!(client.has_focus(&field));
}

#[test]
fn a_quiet_window_asks_for_no_wake_and_no_redraw() {
    let mut client = Client::open("../state/fixtures/attention.json");
    client.set_wall_time(UNIX_EPOCH + Duration::from_secs(1_800_000_000));

    client.click("settings");
    client.pointer_leave();
    client.wait_until(|c| c.has_text("Appearance"));

    assert_eq!(client.next_wake(), None);
    let redrew = client.advance(60.0);
    assert!(!redrew, "quiet window must not redraw");
    assert!(!client.animating(), "quiet window must not animate");
    assert_eq!(client.next_wake(), None);
}

#[test]
fn a_machine_that_begins_to_connect_moves_no_project() {
    let sidebar = |status: &str| {
        let devbox = "00000000-0000-4000-8000-000000000003";
        let listed = json!({
            "data": [{
                "name": "devbox", "environmentId": devbox, "status": status,
                "target": { "type": "ssh", "destination": "devbox" },
            }],
            "cursor": {},
            "environmentId": LOCAL_ENV,
            "guests": [],
        });
        let client = Client::open_with(
            "../state/fixtures/machines.json",
            json!({ "answers": { "GET /api/environment": listed } }),
        );
        let rect = |key: &str| client.element(key).map(|element| element.rect);
        let first = rect("project-github.com/acme/vibest").expect("the first project");
        let settings = rect("settings").expect("the settings button");
        (first, settings, rect("connection"))
    };
    let (before, settings, line) = sidebar("unreachable");
    assert_eq!(line, None);

    let (after, stays, line) = sidebar("connecting");
    assert_eq!(after, before);
    assert_eq!(stays, settings);
    let line = line.expect("the line beside Settings");
    assert!(line[0] >= settings[0] + settings[2]);
    assert!(line[1] >= settings[1] && line[1] + line[3] <= settings[1] + settings[3]);
}
