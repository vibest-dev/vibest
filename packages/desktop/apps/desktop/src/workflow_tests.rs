//! Headless workflow tests exercising the full desktop client without a window or screen.

use std::time::{Duration, UNIX_EPOCH};

use rune::Key;
use serde_json::{Value, json};
use vibest_client::store::STORE;
use vibest_state::watch::List;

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

fn pills_text_in(client: &Client, key: &str) -> Vec<String> {
    let prefix = format!("{key}/");
    client
        .elements()
        .into_iter()
        .filter(|el| !el.exiting && el.path.contains(&prefix))
        .filter_map(|el| el.text)
        .collect()
}

#[test]
fn pills_over_the_field_stay_one_row_narrow_in_order_and_float_waiting_messages() {
    let row = shop_row();
    let helpers_key = format!("chat-helpers-{row}");
    let todo_key = format!("chat-todo-{row}");
    let others_key = format!("chat-others-{row}");
    let opened_key = format!("chat-opened-{row}");
    let waiting_key = format!("chat-waiting-{row}");
    let dock_key = format!("chat-dock-{row}");
    let frame_key = format!("chat-frame-{row}");
    let field_key = format!("chat-field-{row}");
    let list_key = format!("chat-{row}");
    let context_key = format!("chat-context-{row}");

    let mut client = Client::open_script("features/chat/scripts/pills-over-the-field.json");
    client.click("project-github.com/me/shop");
    client.click(&format!("pane-chat-{row}"));
    client.click("toggle-panel");
    client.wait_until(|c| {
        c.has_element(&helpers_key)
            && c.has_element(&todo_key)
            && c.has_element(&others_key)
            && c.has_element(&context_key)
    });

    // Wide viewport with right panel hidden: agents, to-do, messages sit on one row flush left with the field.
    client.set_viewport((1200.0, 800.0), 1.0);
    client.settle();
    let a = client.element(&helpers_key).unwrap().rect;
    let t = client.element(&todo_key).unwrap().rect;
    let m = client.element(&others_key).unwrap().rect;
    let own = client.element(&waiting_key).unwrap().rect;
    let frame = client.element(&frame_key).unwrap().rect;
    assert!(a[0] < t[0] && t[0] < m[0], "order must be agents, to-do, messages");
    assert_eq!(a[1], t[1]);
    assert_eq!(t[1], m[1]);
    assert_eq!(a[3], 32.0);
    assert!((a[0] - frame[0]).abs() < 0.5, "first pill aligns with field left edge");
    assert!((t[0] - (a[0] + a[2]) - 8.0).abs() < 0.5);
    assert!((m[0] - (t[0] + t[2]) - 8.0).abs() < 0.5);
    assert!((own[1] - (a[1] + a[3]) - 8.0).abs() < 0.5);
    assert!((frame[1] - (own[1] + own[3]) - 8.0).abs() < 0.5);
    let context = client.element(&format!("chat-context-{row}")).unwrap().rect;
    let page = client.element(&format!("chat-page-{row}")).unwrap().rect;
    assert!(
        (context[1] - (frame[1] + frame[3]) - 8.0).abs() < 0.5,
        "8 pt above the context ring"
    );
    assert!(
        ((page[1] + page[3]) - (context[1] + context[3]) - 8.0).abs() < 0.5,
        "8 pt below the context ring"
    );
    assert!(
        pills_text_in(&client, &helpers_key)
            .iter()
            .any(|s| s == "3 agents · 2 working · 1 needs you")
    );
    assert!(
        pills_text_in(&client, &todo_key)
            .iter()
            .any(|s| s == "Cover a wait of zero")
    );
    assert!(
        pills_text_in(&client, &others_key)
            .iter()
            .any(|s| s == "6 messages waiting")
    );

    // Opening the waiting list floats above the pill without moving anything above or below it.
    let before_dock = client.element(&dock_key).unwrap().rect;
    let before_list = client.element(&list_key).unwrap().rect;
    let before_frame = client.element(&frame_key).unwrap().rect;
    let before_own = client.element(&waiting_key).unwrap().rect;
    let before_others = client.element(&others_key).unwrap().rect;

    client.click(&others_key);
    client.wait_until(|c| c.has_element(&opened_key));

    let opened = client.element(&opened_key).unwrap().rect;
    let fifth = client.element("chat-message-25").unwrap().rect;
    let sixth = client.element("chat-message-26").unwrap().rect;
    assert!(
        opened[1] + opened[3] <= before_others[1],
        "floating list must sit above the pill"
    );
    assert!(
        fifth[1] + fifth[3] <= opened[1] + opened[3] + 0.5,
        "all five wrapped waiting messages must fit in sight"
    );
    assert!(
        sixth[1] + sixth[3] > opened[1] + opened[3] + 1.0,
        "sixth waiting message must scroll past the five in sight"
    );
    assert!(client.has_text("Ask the warehouse"));
    assert_eq!(client.element(&dock_key).unwrap().rect, before_dock);
    assert_eq!(client.element(&list_key).unwrap().rect, before_list);
    assert_eq!(client.element(&frame_key).unwrap().rect, before_frame);
    assert_eq!(client.element(&waiting_key).unwrap().rect, before_own);
    assert_eq!(client.element(&others_key).unwrap().rect, before_others);

    // Escape closes the list without stopping the busy agent or taking focus from the field.
    client.press(Key::Escape);
    client.settle();
    assert!(!client.has_element(&opened_key));
    assert!(client.has_focus(&field_key));
    assert!(
        client
            .request_bodies(&format!("POST /api/session/{SHOP_LEAD}/interrupt"))
            .is_empty()
    );

    // Pressing elsewhere closes the list too.
    client.click(&others_key);
    client.wait_until(|c| c.has_element(&opened_key));
    client.click(&field_key);
    client.settle();
    assert!(!client.has_element(&opened_key));

    // Narrowing keeps one row at every width and cuts to-do name, then agents, then messages.
    let mut saw_todo_cut = false;
    let mut saw_agents_short_messages_full = false;
    let mut saw_all_short = false;
    let full_todo_w = t[2];

    for win_w in (500u16..=1100).step_by(20).rev() {
        client.set_viewport((win_w as f32, 800.0), 1.0);
        client.settle();
        let a = client.element(&helpers_key).unwrap().rect;
        let t = client.element(&todo_key).unwrap().rect;
        let m = client.element(&others_key).unwrap().rect;
        let frame = client.element(&frame_key).unwrap().rect;
        assert!(a[0] < t[0] && t[0] < m[0], "order at width {win_w}");
        assert_eq!(a[1], t[1], "one row at width {win_w}");
        assert_eq!(t[1], m[1], "one row at width {win_w}");
        assert!(
            m[0] + m[2] <= frame[0] + frame[2] + 0.5,
            "inside column at width {win_w}"
        );

        let a_texts = pills_text_in(&client, &helpers_key);
        let t_texts = pills_text_in(&client, &todo_key);
        let m_texts = pills_text_in(&client, &others_key);
        let a_full = a_texts.iter().any(|s| s == "3 agents · 2 working · 1 needs you");
        let a_short = a_texts.iter().any(|s| s == "3");
        let m_full = m_texts.iter().any(|s| s == "6 messages waiting");
        let m_short = m_texts.iter().any(|s| s == "6");
        let t_bare = t_texts.iter().any(|s| s == "2 of 3");

        assert!(a_full || a_short);
        assert!(m_full || m_short);
        assert!(t_bare || t_texts.iter().any(|s| s == "· 2 of 3"));

        if a_full && m_full && (t[2] < full_todo_w - 1.0 || t_bare) {
            saw_todo_cut = true;
        }
        if a_short && t_bare && m_full {
            saw_agents_short_messages_full = true;
        }
        if a_short && t_bare && m_short {
            saw_all_short = true;
        }
    }
    assert!(saw_todo_cut, "expected to-do name to cut before agents or messages");
    assert!(
        saw_agents_short_messages_full,
        "expected agents to shorten before messages"
    );
    assert!(saw_all_short, "expected messages to shorten at narrowest widths");

    // Leaving the conversation clears open state so returning does not pop the list open by itself.
    client.set_viewport((1200.0, 800.0), 1.0);
    client.settle();
    client.click(&others_key);
    client.wait_until(|c| c.has_element(&opened_key));
    client.click(&format!("pane-terminal-{row}"));
    client.settle();
    client.click(&format!("pane-chat-{row}"));
    client.settle();
    assert!(!client.has_element(&opened_key));

    // Emptying the waiting queue clears open state so a later message does not pop the list open by itself.
    client.click(&others_key);
    client.wait_until(|c| c.has_element(&opened_key));
    let inbox_route = format!("GET /api/experimental/session/{SHOP_LEAD}/inbox");
    client.set_answer(&inbox_route, json!({ "data": [], "cursor": {} }));
    client.say(&[json!({
        "type": "session.execution.completed",
        "eventId": "evt_0000000000a1FixtureFixture",
        "createdAt": 1_799_999_940_000_i64,
        "environmentId": LOCAL_ENV,
        "durable": { "aggregateId": SHOP_LEAD, "seq": 100, "version": 1 },
        "data": { "sessionId": SHOP_LEAD, "executionId": 5 }
    })]);
    client.wait_until(|c| !c.has_element(&others_key));
    assert!(!client.has_element(&opened_key));
    client.set_answer(
        &inbox_route,
        json!({
            "data": [{
                "id": 27,
                "type": "user",
                "payload": { "text": "A fresh report arrived.", "files": [] },
                "delivery": "queue",
                "sender": {
                    "type": "session",
                    "environmentId": LOCAL_ENV,
                    "sessionId": "ses_2ab7c01f4001Kq8ZtW3nXcVbLm",
                    "agent": "reviewer",
                    "title": "Check the retry"
                },
                "time": { "created": 1_799_999_950_000_i64 }
            }],
            "cursor": {}
        }),
    );
    client.say(&[json!({
        "type": "session.inbox.enqueued",
        "eventId": "evt_0000000000a2FixtureFixture",
        "createdAt": 1_799_999_950_000_i64,
        "environmentId": LOCAL_ENV,
        "durable": { "aggregateId": SHOP_LEAD, "seq": 101, "version": 4 },
        "data": {
            "sessionId": SHOP_LEAD,
            "messageId": 27,
            "requestId": "req-27",
            "sender": {
                "type": "session",
                "environmentId": LOCAL_ENV,
                "sessionId": "ses_2ab7c01f4001Kq8ZtW3nXcVbLm",
                "agent": "reviewer",
                "title": "Check the retry"
            },
            "text": "A fresh report arrived.",
            "delivery": "queue",
            "sourceEnvironmentId": LOCAL_ENV
        }
    })]);
    client.wait_until(|c| c.has_element(&others_key));
    assert!(
        !client.has_element(&opened_key),
        "new waiting message must not auto-open the list"
    );
}

#[test]
fn unlock_and_unlocked_wake_reconnect_only_disconnected_environments() {
    const CONNECTED: &str = "00000000-0000-4000-8000-000000000002";
    const NEEDS_LOGIN: &str = "00000000-0000-4000-8000-000000000003";
    const HC_DROPPED: &str = "00000000-0000-4000-8000-000000000004";
    const HERDR_OFF: &str = "00000000-0000-4000-8000-000000000005";
    let connect_connected = format!("POST /api/environment/{CONNECTED}/connect");
    let connect_login = format!("POST /api/environment/{NEEDS_LOGIN}/connect");
    let connect_hc = format!("POST /api/environment/{HC_DROPPED}/connect");
    let connect_herdr = format!("POST /api/environment/{HERDR_OFF}/connect");
    let peer = |id: &str, name: &str, status: &str, here: Option<Value>| {
        let mut row = json!({
            "name": name,
            "environmentId": id,
            "target": { "type": "ssh", "destination": name },
            "status": status,
        });
        if let Some(here) = here {
            row["here"] = here;
        }
        row
    };
    let connected = peer(
        CONNECTED,
        "mac-mini",
        "connected",
        Some(json!([{ "runtime": "hc", "visible": true, "as": "mini-hc" }])),
    );
    let needs_login = peer(NEEDS_LOGIN, "devbox", "needs_login", None);
    let hc_up = peer(
        HC_DROPPED,
        "studio",
        "connected",
        Some(json!([{ "runtime": "hc", "visible": true, "as": "studio" }])),
    );
    let hc_down = peer(
        HC_DROPPED,
        "studio",
        "connected",
        Some(json!([{
            "runtime": "hc",
            "visible": false,
            "as": "studio",
            "note": "hc here reaches studio as studio: needs_login; fix: hc machine login studio",
        }])),
    );
    let herdr_off = peer(
        HERDR_OFF,
        "oldbox",
        "connected",
        Some(json!([{
            "runtime": "herdr",
            "visible": false,
            "as": "oldbox/default",
            "note": "herdr here has oldbox/default disabled; fix: herdr machine enable 1",
        }])),
    );
    let list = |rows: Value| {
        json!({
            "data": rows,
            "cursor": {},
            "environmentId": LOCAL_ENV,
            "guests": [],
        })
    };
    let overrides = json!({
        "answers": {
            "GET /api/environment": list(json!([connected.clone(), needs_login.clone(), hc_up, herdr_off.clone()])),
            connect_connected.clone(): connected.clone(),
            connect_login.clone(): { "_tag": "EnvironmentUnavailable", "message": "still locked" },
            connect_hc.clone(): hc_down.clone(),
            connect_herdr.clone(): herdr_off.clone(),
        }
    });
    let mut client = Client::open_with("../state/fixtures/machines.json", overrides);
    // The cached picture still says studio's hc mirror is visible, while fresh environment.list reports it down.
    client.set_answer(
        "GET /api/environment",
        list(json!([connected, needs_login, hc_down, herdr_off])),
    );

    // Waking while still locked must not dial yet.
    client.power(rune::PowerEvent::ScreenLocked);
    client.power(rune::PowerEvent::WillSleep);
    client.power(rune::PowerEvent::DidWake { user: false });
    client.power(rune::PowerEvent::DidWake { user: true });
    assert!(client.request_bodies(&connect_login).is_empty());
    assert!(client.request_bodies(&connect_hc).is_empty());
    assert!(client.request_bodies(&connect_connected).is_empty());
    assert!(client.request_bodies(&connect_herdr).is_empty());

    // Unlocking reads fresh environment.list and dials only disconnected peers and down hc mirrors.
    client.power(rune::PowerEvent::ScreenUnlocked);
    client.wait_until(|c| c.request_bodies(&connect_login).len() == 1 && c.request_bodies(&connect_hc).len() == 1);
    assert!(client.request_bodies(&connect_connected).is_empty());
    assert!(client.request_bodies(&connect_herdr).is_empty());
    assert!(!client.has_text("still locked"));

    // Dark wake while unlocked must not dial; an interactive wake without a prior lock does.
    client.power(rune::PowerEvent::WillSleep);
    client.power(rune::PowerEvent::DidWake { user: false });
    assert_eq!(client.request_bodies(&connect_login).len(), 1);
    assert_eq!(client.request_bodies(&connect_hc).len(), 1);

    client.power(rune::PowerEvent::DidWake { user: true });
    client.wait_until(|c| c.request_bodies(&connect_login).len() == 2 && c.request_bodies(&connect_hc).len() == 2);
    assert!(client.request_bodies(&connect_connected).is_empty());
    assert!(client.request_bodies(&connect_herdr).is_empty());
}

#[test]
fn colleague_waiting_message_offers_send_now_and_steers_on_press() {
    let row = shop_row();
    let others_key = format!("chat-others-{row}");
    let opened_key = format!("chat-opened-{row}");
    let field_key = format!("chat-field-{row}");
    let inbox_route = format!("GET /api/experimental/session/{SHOP_LEAD}/inbox");
    let steer_route = format!("PATCH /api/experimental/session/{SHOP_LEAD}/inbox/21");
    let colleague_item = |delivery: &str| {
        json!({
            "id": 21,
            "type": "user",
            "payload": { "text": "Handoff complete.", "files": [] },
            "delivery": delivery,
            "sender": {
                "type": "session",
                "environmentId": LOCAL_ENV,
                "sessionId": "ses_2ab7c01f4001Kq8ZtW3nXcVbLm",
                "agent": "reviewer",
                "title": "Check the retry"
            },
            "time": { "created": 1_799_999_930_000_i64 }
        })
    };
    let overrides = json!({
        "answers": {
            inbox_route.clone(): { "data": [colleague_item("queue")], "cursor": {} },
            steer_route.clone(): "",
        },
        "after": {
            steer_route.clone(): [{
                "answers": {
                    inbox_route.clone(): { "data": [colleague_item("steer")], "cursor": {} }
                }
            }]
        }
    });
    let (mut client, _) = open_shop_chat(overrides);
    client.wait_until(|c| c.has_element(&others_key));

    client.click(&others_key);
    client.wait_until(|c| c.has_element(&opened_key));
    assert!(client.has_element("chat-now-21"));
    assert!(!client.has_element("chat-back-21"));

    let before = client.request_bodies(&inbox_route).len();
    client.click("chat-now-21");
    client.wait_until(|c| {
        !c.request_bodies(&steer_route).is_empty()
            && c.request_bodies(&inbox_route).len() > before
            && !c.has_element("chat-now-21")
    });
    assert!(!client.has_text("Waiting for the next step"));
    assert_eq!(
        client.request_bodies(&steer_route),
        [Some(json!({ "delivery": "steer" }))]
    );
    assert!(client.has_focus(&field_key));
}

#[test]
fn sidebar_hides_automation_count_when_only_target_archived_automations_remain() {
    let mut client = Client::open_script("features/hub/scripts/automation-finished-and-archived.json");
    client.wait_until(|c| {
        let lists = &c.state[&STORE].snapshot().state.lists;
        [List::Sessions, List::Earlier, List::Automations]
            .into_iter()
            .all(|list| matches!(lists.get(&(LOCAL_ENV.into(), list)), Some(Ok(()))))
    });
    assert!(client.has_element("automation"));
    assert!(!client.has_element("automation-count"));
}

#[test]
fn chat_colleague_cards_keep_harness_mark_when_stopped_or_archived() {
    const STOPPED: &str = "ses_2ab7c01f4001Kq8ZtW3nXcVbLm";
    const ARCHIVED: &str = "ses_2ab7c0999001ArchivedHelper";
    let session = |id: &str, parent: Option<&str>, title: &str, agent: &str, harness: &str, state: &str| {
        json!({
            "environmentId": LOCAL_ENV, "sessionId": id, "projectId": "prj_2ab7c0000001ShopShopShopSh",
            "parentSessionId": parent, "title": title, "agent": agent, "harness": harness,
            "provider": null, "model": (state == "running").then_some("claude-opus-5-6"),
            "variant": (state == "running").then_some("high"), "runtime": "hc", "directory": "/home/me/shop",
            "terminal": (state == "running").then(|| json!({ "runtime": "hc", "target": { "address": "t1" } })),
            "to": [], "task": null, "execution": null, "state": state,
            "createdAt": 1_799_996_400_000_i64, "activeAt": 1_799_996_400_000_i64,
        })
    };
    let from = |id: u64, session_id: &str, title: &str, text: &str| {
        json!({
            "messageId": id, "text": text,
            "sender": {
                "type": "session", "environmentId": LOCAL_ENV, "sessionId": session_id,
                "agent": "reviewer", "title": title,
            },
        })
    };
    let archived_route = format!("GET /api/session/{ARCHIVED}");
    let overrides = json!({
        "answers": {
            format!("GET /api/session {LOCAL_ENV}"): {
                "data": [
                    session(SHOP_LEAD, None, "Fix the retry test", "general", "claude", "running"),
                    session(STOPPED, Some(SHOP_LEAD), "Check the retry", "reviewer", "pi", "stopped"),
                ],
                "cursor": {},
            },
            format!("{archived_route} {LOCAL_ENV}"): {
                "session": session(ARCHIVED, Some(SHOP_LEAD), "Verify the deploy", "reviewer", "grok", "archived"),
                "reply": null,
            },
            format!("GET /api/experimental/session/{SHOP_LEAD}/message"): {
                "data": [
                    {
                        "id": "c41:4096", "role": "user", "parts": [],
                        "metadata": {
                            "harness": "claude", "time": 1_799_999_928_000_i64, "executionId": 5,
                            "delivered": [
                                from(8, STOPPED, "Check the retry", "Please also cover a wait of zero."),
                                from(9, ARCHIVED, "Verify the deploy", "Deploy verified."),
                                from(10, SHOP_LEAD, "Fix the retry test", "Check the reply before you go on."),
                            ],
                        },
                    },
                    {
                        "id": "c41:0", "role": "user",
                        "metadata": {
                            "harness": "claude", "time": 1_799_999_868_000_i64, "executionId": 4,
                            "delivered": [{ "messageId": 7, "text": "The retry test fails. Fix it." }],
                        },
                        "parts": [{ "type": "text", "text": "The retry test fails. Fix it." }],
                    },
                ],
                "cursor": { "previous": "newer:c41:4096", "next": null },
            },
            format!("GET /api/experimental/session/{STOPPED}/message"): {
                "data": [{
                    "id": "p1:0", "role": "assistant",
                    "metadata": { "harness": "pi", "time": 1_799_999_920_000_i64, "executionId": 1 },
                    "parts": [{ "type": "text", "text": "Retry checked." }],
                }],
                "cursor": { "previous": null, "next": null },
            },
        }
    });
    let has_mark = |client: &Client, card_key: &str, mark_key: &str| {
        client.element(card_key).is_some_and(|card| {
            client.elements().into_iter().any(|el| {
                !el.exiting
                    && el.key.as_deref() == Some(mark_key)
                    && el
                        .path
                        .strip_prefix(&card.path)
                        .is_some_and(|rest| rest.starts_with('/'))
            })
        })
    };
    let (mut client, _) = open_shop_chat(overrides);
    client.wait_until(|c| c.has_element("chat-message-message-8") && c.has_element("chat-message-message-9"));
    assert!(has_mark(&client, "chat-message-message-8", "-pi"));
    assert!(!has_mark(&client, "chat-message-message-8", "-agent"));
    assert!(client.request_bodies(&format!("GET /api/session/{STOPPED}")).is_empty());

    client.wait_until(|c| has_mark(c, "chat-message-message-9", "-grok"));
    assert!(!has_mark(&client, "chat-message-message-9", "-agent"));
    assert_eq!(client.request_bodies(&archived_route).len(), 1);
    assert!(client.has_element("chat-sender-message-8"));
    assert!(!client.has_element("chat-sender-message-9"));
    assert!(!client.has_element("chat-sender-message-10"));

    client.click("chat-sender-message-8");
    let stopped_field = format!("chat-field-session:{LOCAL_ENV}:{STOPPED}");
    client.wait_until(|c| c.has_element(&stopped_field) && c.has_text("Retry checked."));
}
