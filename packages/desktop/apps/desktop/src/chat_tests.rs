//! Headless full-window tests for Chat live streaming reconciliation against incoming message pages.

use serde_json::{Value, json};
use vibest_client::store::STORE;
use vibest_state::identity::RowId;

use crate::testing::Client;

const LOCAL_ENV: &str = "00000000-0000-4000-8000-000000000001";
const SHOP_LEAD: &str = "ses_2ab7c0315001Qm4RtY8uIoPaSd";
const REPLY: &str = "Verified the Mermaid diagram and HTML preview.";

fn event(kind: &str, data: Value) -> Value {
    json!({
        "type": kind,
        "eventId": "evt_000000000099FixtureFixture",
        "createdAt": 1_800_000_000_000_i64,
        "environmentId": LOCAL_ENV,
        "data": data,
    })
}

fn status_event(status: &str) -> Value {
    event(
        "session.status",
        json!({
            "status": {
                "environmentId": LOCAL_ENV,
                "sessionId": SHOP_LEAD,
                "status": status,
                "git": null,
            }
        }),
    )
}

fn live_event(kind: &str, ordinal: i64, delta: Option<&str>) -> Value {
    let mut data = json!({ "sessionId": SHOP_LEAD, "ordinal": ordinal });
    if let Some(delta) = delta {
        data["delta"] = json!(delta);
    }
    event(&format!("session.{kind}"), data)
}

fn idle_message(execution_id: i64, time: i64) -> Value {
    json!({
        "id": format!("idle:{execution_id}"),
        "role": "system",
        "metadata": { "harness": "claude", "time": time, "executionId": execution_id },
        "parts": [{
            "type": "data-vibest-idle",
            "data": {
                "outcome": "completed",
                "allocatedAt": time - 500,
                "endedAt": time,
                "files": [],
                "commands": { "total": 0, "failed": 0 },
            }
        }]
    })
}

fn count_text(client: &Client, needle: &str) -> usize {
    client
        .elements()
        .into_iter()
        .filter(|el| !el.exiting && el.text.as_deref().is_some_and(|text| text.contains(needle)))
        .count()
}

#[test]
fn finished_reply_appears_once_when_page_arrives_first_and_same_words_in_two_turns_both_stay() {
    let pane = RowId::session(LOCAL_ENV, SHOP_LEAD);
    let row = format!("session:{LOCAL_ENV}:{SHOP_LEAD}");
    let field = format!("chat-field-{row}");
    let live_route = format!("GET /api/event?sessionId={SHOP_LEAD}");
    let base_msg = format!("GET /api/experimental/session/{SHOP_LEAD}/message");
    let since = |cursor: &str| format!("{base_msg}?cursor={cursor}");
    let empty_page = |cursor: &str| json!({ "data": [], "cursor": { "previous": cursor, "next": null } });

    let mut client = Client::open("crates/state/fixtures/chat.json");
    client.click("project-github.com/me/shop");
    client.click(&format!("pane-chat-{row}"));
    client.wait_until(|c| {
        c.has_focus(&field)
            && c.has_text("The retry test fails. Fix it.")
            && c.request_bodies("GET /api/event").len() >= 2
    });

    // Turn 5 finishes and its page arrives before the live text stream events.
    let turn5_page = json!({
        "data": [
            idle_message(5, 1_799_999_940_000_i64),
            {
                "id": "c41:6000",
                "role": "assistant",
                "metadata": { "harness": "claude", "time": 1_799_999_939_000_i64, "executionId": 5 },
                "parts": [{ "type": "text", "text": REPLY }],
            },
        ],
        "cursor": { "previous": "newer:c41:6000", "next": null },
    });
    client.set_answer(&since("newer%3Ac41%3A4096"), turn5_page);
    client.set_answer(&since("newer%3Ac41%3A6000"), empty_page("newer:c41:6000"));
    client.stream(
        &live_route,
        &event("session.message.updated", json!({ "sessionId": SHOP_LEAD })),
    );
    client.wait_until(|c| c.has_text(REPLY));
    assert_eq!(count_text(&client, REPLY), 1);

    let reads = client.state[&STORE].chat_reads(&pane);
    client.stream(&live_route, &live_event("text.started", 0, None));
    client.stream(&live_route, &live_event("text.delta", 0, Some(REPLY)));
    client.stream(
        &live_route,
        &event("session.message.updated", json!({ "sessionId": SHOP_LEAD })),
    );
    client.wait_until(|c| c.state[&STORE].chat_reads(&pane) > reads);
    assert_eq!(
        count_text(&client, REPLY),
        1,
        "a finished reply already on the page must not stand twice"
    );

    let reads = client.state[&STORE].chat_reads(&pane);
    client.stream(&live_route, &live_event("text.ended", 0, None));
    client.stream(
        &live_route,
        &event("session.message.updated", json!({ "sessionId": SHOP_LEAD })),
    );
    client.wait_until(|c| c.state[&STORE].chat_reads(&pane) > reads);
    assert_eq!(count_text(&client, REPLY), 1);

    // Turn 6 asks a follow-up and replies with the exact same words: both replies must stay.
    let turn6_user = json!({
        "id": "c41:7000",
        "role": "user",
        "metadata": { "harness": "claude", "time": 1_799_999_950_000_i64, "executionId": 6 },
        "parts": [{ "type": "text", "text": "Check the Mermaid diagram again" }],
    });
    client.set_answer(
        &since("newer%3Ac41%3A6000"),
        json!({ "data": [turn6_user.clone()], "cursor": { "previous": "newer:c41:7000", "next": null } }),
    );
    client.set_answer(&since("newer%3Ac41%3A7000"), empty_page("newer:c41:7000"));
    client.stream(
        &live_route,
        &event("session.message.updated", json!({ "sessionId": SHOP_LEAD })),
    );
    client.wait_until(|c| c.has_text("Check the Mermaid diagram again"));

    client.stream(&live_route, &live_event("text.started", 0, None));
    client.stream(&live_route, &live_event("text.delta", 0, Some(REPLY)));
    client.wait_until(|c| count_text(c, REPLY) == 2);

    // Turn 6's page arrives with the same reply before session.text.ended: still exactly two replies, never three.
    client.set_answer(
        &since("newer%3Ac41%3A7000"),
        json!({
            "data": [
                idle_message(6, 1_799_999_955_000_i64),
                {
                    "id": "c41:7100",
                    "role": "assistant",
                    "metadata": { "harness": "claude", "time": 1_799_999_954_000_i64, "executionId": 6 },
                    "parts": [{ "type": "text", "text": REPLY }],
                },
                turn6_user,
            ],
            "cursor": { "previous": "newer:c41:7100", "next": null },
        }),
    );
    client.set_answer(&since("newer%3Ac41%3A7100"), empty_page("newer:c41:7100"));
    let reads = client.state[&STORE].chat_reads(&pane);
    client.stream(
        &live_route,
        &event("session.message.updated", json!({ "sessionId": SHOP_LEAD })),
    );
    client.wait_until(|c| c.state[&STORE].chat_reads(&pane) > reads);
    assert_eq!(
        count_text(&client, REPLY),
        2,
        "two turns with the same reply both stay once"
    );

    client.stream(&live_route, &live_event("text.ended", 0, None));
    client.say(&[status_event("idle")]);
    client.wait_until(|c| !c.state[&STORE].is_busy(&pane));
    assert_eq!(count_text(&client, REPLY), 2);

    // Turn 7 thinks, then the page arrives with the reasoning and a running tool before reasoning.ended.
    let turn7_user = json!({
        "id": "c41:8000",
        "role": "user",
        "metadata": { "harness": "claude", "time": 1_799_999_960_000_i64, "executionId": 7 },
        "parts": [{ "type": "text", "text": "Inspect retry.ts" }],
    });
    client.set_answer(
        &since("newer%3Ac41%3A7100"),
        json!({ "data": [turn7_user.clone()], "cursor": { "previous": "newer:c41:8000", "next": null } }),
    );
    client.set_answer(&since("newer%3Ac41%3A8000"), empty_page("newer:c41:8000"));
    client.say(&[status_event("working")]);
    client.stream(
        &live_route,
        &event("session.message.updated", json!({ "sessionId": SHOP_LEAD })),
    );
    client.wait_until(|c| c.has_text("Inspect retry.ts") && c.state[&STORE].is_busy(&pane));

    client.stream(&live_route, &live_event("reasoning.started", 0, None));
    client.wait_until(|c| c.has_text("Thinking"));

    client.set_answer(
        &since("newer%3Ac41%3A8000"),
        json!({
            "data": [
                {
                    "id": "c41:8100",
                    "role": "assistant",
                    "metadata": { "harness": "claude", "time": 1_799_999_961_000_i64, "executionId": 7 },
                    "parts": [
                        { "type": "reasoning", "text": "", "providerMetadata": { "vibest": { "ref": "c41:8100.0", "size": 10 } } },
                        {
                            "type": "dynamic-tool",
                            "toolName": "Read",
                            "toolCallId": "toolu_07",
                            "input": { "path": "src/retry.ts" },
                            "state": "input-available",
                            "callProviderMetadata": {
                                "vibest": {
                                    "ref": "c41:8100.1",
                                    "size": 12,
                                    "title": "src/retry.ts",
                                    "kind": "read",
                                    "startedAt": 1_799_999_961_000_i64,
                                }
                            }
                        }
                    ]
                },
                turn7_user,
            ],
            "cursor": { "previous": "newer:c41:8100", "next": null },
        }),
    );
    client.stream(
        &live_route,
        &event("session.message.updated", json!({ "sessionId": SHOP_LEAD })),
    );
    client.wait_until(|c| c.has_text("src/retry.ts"));
    assert!(
        !client.has_text("Thinking"),
        "a thought already recorded before a running step must not override the foot line"
    );
}
