//! Headless full-client tests for a project's Attention panel tab: opening with the pressed question, showing the
//! waiting count once, keeping no list beside at wide panel widths, Escape ordering, and staying open when empty.

use rune::Key;
use serde_json::{Value, json};
use vibest_client::store::STORE;
use vibest_state::panel_tabs::PanelTab;

use crate::testing::Client;

const LOCAL_ENV: &str = "00000000-0000-4000-8000-000000000001";
const FOCUS_SESSION: &str = "ses_00000000001fFixtureFixture";
const FOCUS_PROJECT: &str = "prj_00000000000cFixtureFixture";
const ATT_TWO: &str = "att_000000000002FixtureFixture";
const ATT_THREE: &str = "att_000000000003FixtureFixture";

fn focus_session_row() -> String {
    format!("session-row-session:{LOCAL_ENV}:{FOCUS_SESSION}")
}

fn attention_row(id: &str, summary: &str, has_ui: bool, at: i64) -> Value {
    json!({
        "attentionId": id,
        "projectId": FOCUS_PROJECT,
        "sessionId": FOCUS_SESSION,
        "issueId": null,
        "summary": summary,
        "ui": if has_ui { json!({ "type": "a2ui", "source": "" }) } else { Value::Null },
        "createdAt": at,
        "updatedAt": at,
        "resolvedAt": null,
    })
}

fn text_inside(client: &Client, key: &str) -> Vec<String> {
    let prefix = format!("{key}/");
    client
        .elements()
        .into_iter()
        .filter(|el| !el.exiting && el.path.contains(&prefix))
        .filter_map(|el| el.text)
        .collect()
}

#[test]
fn project_attention_tab_opens_with_pressed_question_and_count_stands_once() {
    let overrides = json!({
        "answers": {
            format!("GET /api/attention {LOCAL_ENV}"): {
                "data": [
                    attention_row(ATT_TWO, "Which branch?", false, 20),
                    attention_row(ATT_THREE, "How long should somebody stay signed in?", false, 10),
                ],
                "cursor": {},
            }
        }
    });
    let mut client = Client::open_with("../state/fixtures/focus.json", overrides);
    client.click(&focus_session_row());
    client.wait_until(|c| c.has_element(&format!("ask-{ATT_THREE}")));

    // Before opening Attention, the waiting count stands on Overview and no Attention tab exists.
    assert_eq!(
        client.element("tab-overview").and_then(|el| el.label).as_deref(),
        Some("Overview 3")
    );
    assert!(!client.has_element("tab-attention"));

    // Pressing a question in Overview opens the Attention tab with that question and moves the count there.
    client.click(&format!("ask-{ATT_THREE}"));
    client.wait_until(|c| c.has_element(&format!("question-body-{ATT_THREE}")));
    assert!(client.state[&STORE].shows(PanelTab::Attention));
    assert_eq!(
        client.element("tab-attention").and_then(|el| el.label).as_deref(),
        Some("Attention 3")
    );
    assert_eq!(
        client.element("tab-overview").and_then(|el| el.label).as_deref(),
        Some("Overview")
    );
    assert!(!client.has_element("attention-back"));
    let overview_rect = client.element("tab-overview").expect("tab-overview").rect;
    let attention_rect = client.element("tab-attention").expect("tab-attention").rect;
    let agents_rect = client.element("tab-agents").expect("tab-agents").rect;
    assert!(overview_rect[0] < attention_rect[0] && attention_rect[0] < agents_rect[0]);

    client.click("tab-agents");
    client.wait_until(|c| c.state[&STORE].shows(PanelTab::Agents));
    let strip_rect = client.element("panel-tab-strip").expect("panel-tab-strip").rect;
    let attention_rect = client.element("tab-attention").expect("tab-attention").rect;
    assert!(
        attention_rect[0] >= strip_rect[0] - 0.5
            && attention_rect[0] + attention_rect[2] <= strip_rect[0] + strip_rect[2] + 0.5
    );
    assert_eq!(
        client.element("tab-attention").and_then(|el| el.label).as_deref(),
        Some("Attention 3")
    );
    assert_eq!(
        client.element("tab-overview").and_then(|el| el.label).as_deref(),
        Some("Overview")
    );

    // Switching back to Overview keeps the count only on the open Attention tab.
    client.click("tab-overview");
    client.wait_until(|c| c.has_element(&format!("ask-{ATT_TWO}")));
    assert!(client.state[&STORE].shows(PanelTab::Overview));
    assert_eq!(
        client.element("tab-overview").and_then(|el| el.label).as_deref(),
        Some("Overview")
    );
    assert_eq!(
        client.element("tab-attention").and_then(|el| el.label).as_deref(),
        Some("Attention 3")
    );

    // Pressing another question reuses the open Attention tab with that question.
    client.click(&format!("ask-{ATT_TWO}"));
    client.wait_until(|c| c.has_element(&format!("question-body-{ATT_TWO}")));
    assert!(client.state[&STORE].shows(PanelTab::Attention));

    // Closing the Attention tab puts the waiting count back on Overview.
    client.click("tab-attention-close");
    client.wait_until(|c| !c.has_element("tab-attention"));
    assert_eq!(
        client.element("tab-overview").and_then(|el| el.label).as_deref(),
        Some("Overview 3")
    );
}

#[test]
fn project_attention_has_no_list_beside_at_1400_wide_and_follows_escape_order() {
    let overrides = json!({
        "answers": {
            format!("GET /api/session/status {LOCAL_ENV}"): {},
            "GET /api/project/current": {
                "directory": "/home/project",
                "preferences": "/home/project/preferences.md",
                "notes": "/home/project/notes.md",
                "memory": "/home/project/memory",
                "artifacts": "/home/project/artifacts",
            },
            format!("GET /api/attention {LOCAL_ENV}"): {
                "data": [
                    attention_row(ATT_THREE, "Add Apple Pay to checkout?", true, 20),
                    attention_row(ATT_TWO, "How long should somebody stay signed in?", false, 10),
                ],
                "cursor": {},
            },
            format!("GET /api/experimental/attention/{ATT_THREE}/ui"): {
                "type": "a2ui",
                "messages": [{
                    "version": "v1.0",
                    "createSurface": {
                        "surfaceId": "main",
                        "dataModel": { "note": "" },
                        "components": [
                            { "id": "root", "component": "Column", "children": ["text", "note", "send"] },
                            {
                                "id": "text",
                                "component": "Text",
                                "text": "Review [the rollout plan](artifacts/plan.md) before enabling Apple Pay."
                            },
                            { "id": "note", "component": "TextField", "label": "Reply", "value": { "@path": "/note" } },
                            {
                                "id": "send",
                                "component": "Button",
                                "child": "send-label",
                                "variant": "primary",
                                "action": { "event": { "name": "reply", "userMessage": "Ship it." } }
                            },
                            { "id": "send-label", "component": "Text", "text": "Build it" }
                        ]
                    }
                }]
            }
        },
        "programs": [
            {
                "words": ["markdown-link", "/home/project/artifacts/plan.md"],
                "stdout": "1\u{0000}text\u{0000}/home/project/artifacts/plan.md"
            },
            {
                "words": ["files", "/home/project/artifacts/plan.md"],
                "stdout": "# Payments rollout plan\n\nApple Pay uses the existing Stripe merchant account.\n"
            }
        ]
    });
    let mut client = Client::open_with("../state/fixtures/focus.json", overrides);
    client.set_viewport((1700.0, 900.0), 1.0);
    client.settle();

    client.click(&focus_session_row());
    client.wait_until(|c| c.has_element(&format!("ask-{ATT_THREE}")));
    client.click("panel-full");
    client.settle();
    client.click(&format!("ask-{ATT_THREE}"));
    client.wait_until(|c| c.has_element("artifacts/plan.md"));

    // Inside a project, even past 1,400 points wide, no sidebar list stands beside the question.
    let view = client.element("attention-view").expect("attention-view");
    assert!(
        view.rect[2] >= 1400.0,
        "expected full panel width >= 1400, got {}",
        view.rect[2]
    );
    assert!(!client.has_element("attention-sidebar-list"));
    assert!(!client.has_element("attention-back"));
    assert_eq!(
        client
            .element("attention-list-toggle")
            .and_then(|el| el.label)
            .as_deref(),
        Some("Questions, 1 of 2")
    );

    // Opening a linked document shows the back button in the top row and the question title on the folded card.
    client.click("artifacts/plan.md");
    client.wait_until(|c| c.has_element("attention-stage") && c.has_text("Payments rollout plan"));
    assert!(client.has_element("attention-close-thing"));
    assert_eq!(
        client
            .element("attention-card-handle")
            .and_then(|el| el.label)
            .as_deref(),
        Some("Add Apple Pay to checkout?")
    );
    assert!(
        text_inside(&client, "attention-card-handle")
            .iter()
            .any(|text| text == "Add Apple Pay to checkout?")
    );
    assert!(!client.has_text("Review the rollout plan"));

    // Unfold the floating card, then press Escape: folds card -> closes document -> does nothing.
    client.click("attention-card-handle");
    client.wait_until(|c| c.has_element(&format!("attention-card-body-{ATT_THREE}")));

    client.press(Key::Escape);
    client.settle();
    assert!(!client.has_element(&format!("attention-card-body-{ATT_THREE}")));
    assert!(client.has_element("attention-stage"));

    client.press(Key::Escape);
    client.settle();
    assert!(!client.has_element("attention-stage"));
    assert!(client.has_element(&format!("question-body-{ATT_THREE}")));

    client.press(Key::Escape);
    client.settle();
    assert!(client.state[&STORE].shows(PanelTab::Attention));
    assert!(client.has_element("attention-view"));
    assert!(client.has_element(&format!("question-body-{ATT_THREE}")));
    assert!(!client.has_element("overview-needs-you"));
}

#[test]
fn project_attention_tab_stays_open_after_last_answer() {
    let overrides = json!({
        "answers": {
            format!("GET /api/session/status {LOCAL_ENV}"): {},
            format!("GET /api/attention {LOCAL_ENV}"): {
                "data": [attention_row(ATT_TWO, "Which branch?", false, 10)],
                "cursor": {},
            }
        }
    });
    let mut client = Client::open_with("../state/fixtures/focus.json", overrides);
    client.click(&focus_session_row());
    client.wait_until(|c| c.has_element(&format!("ask-{ATT_TWO}")));
    client.click(&format!("ask-{ATT_TWO}"));
    client.wait_until(|c| c.has_element("attention-dismiss"));

    client.click("attention-dismiss");
    client.wait_until(|c| !c.has_element(&format!("question-body-{ATT_TWO}")));

    assert!(client.state[&STORE].shows(PanelTab::Attention));
    assert_eq!(
        client.element("tab-attention").and_then(|el| el.label).as_deref(),
        Some("Attention")
    );
    assert!(client.has_text("Nothing needs you right now."));
}

#[test]
fn overview_shows_waiting_count_when_attention_tab_overflows_and_menu_lists_counts() {
    let drawn_count = |c: &Client, key: &str, count: &str| {
        let prefix = format!("/{key}/");
        c.elements()
            .into_iter()
            .any(|el| !el.exiting && el.opacity > 0.5 && el.path.contains(&prefix) && el.text.as_deref() == Some(count))
    };

    let mut client = Client::open("../state/fixtures/focus.json");
    client.click(&focus_session_row());
    client.wait_until(|c| c.has_element(&format!("ask-{ATT_TWO}")));
    client.click(&format!("ask-{ATT_TWO}"));
    client.wait_until(|c| c.has_element("tab-attention"));
    assert!(!drawn_count(&client, "tab-overview", "2"));

    client.click("tab-agents");
    client.settle();
    assert!(drawn_count(&client, "tab-attention", "2"));
    assert!(!drawn_count(&client, "tab-overview", "2"));

    client.set_viewport((740.0, 760.0), 1.0);
    client.settle();
    let tight = client.element("tab-attention").expect("tab-attention");
    assert_eq!(tight.opacity, 1.0);
    assert!(tight.rect[2] <= 29.0);
    assert!(!drawn_count(&client, "tab-attention", "2"));
    assert!(drawn_count(&client, "tab-overview", "2"));

    client.set_viewport((1200.0, 760.0), 1.0);
    client.settle();
    assert!(drawn_count(&client, "tab-attention", "2"));
    assert!(!drawn_count(&client, "tab-overview", "2"));

    for _ in 0..2 {
        client.click("panel-add-button");
        client.settle();
        client.click("panel-add-item0");
        client.settle();
    }
    assert!(drawn_count(&client, "tab-overview", "2"));
    assert!(!drawn_count(&client, "tab-attention", "2"));

    client.click("panel-tabs-before");
    client.settle();
    assert_eq!(
        text_inside(&client, "listed-tab-attention"),
        vec!["Attention".to_owned(), "2".to_owned()]
    );
    assert_eq!(text_inside(&client, "listed-tab-agents"), vec!["Agents".to_owned()]);
    assert_eq!(
        text_inside(&client, "listed-tab-issues"),
        vec!["Issues".to_owned(), "2".to_owned()]
    );
    client.press(Key::Escape);
    client.settle();

    for width in [1100.0, 960.0, 840.0, 760.0, 740.0, 700.0, 840.0, 1200.0] {
        client.set_viewport((width, 760.0), 1.0);
        client.settle();
        assert_ne!(
            drawn_count(&client, "tab-attention", "2"),
            drawn_count(&client, "tab-overview", "2"),
            "width={width}"
        );
    }

    client.click("panel-tabs-before");
    client.settle();
    client.click("listed-tab-attention");
    client.settle();
    assert_eq!(client.element("tab-attention").map(|el| el.opacity), Some(1.0));
    assert!(!drawn_count(&client, "tab-overview", "2"));
}

#[test]
fn single_unasked_question_omits_switcher_keeps_bar_height_and_hides_fallback_asker() {
    let unasked = |id: &str, summary: &str, at: i64| {
        let mut row = attention_row(id, summary, false, at);
        row["sessionId"] = Value::Null;
        row
    };
    let overrides = json!({
        "answers": {
            format!("GET /api/session/status {LOCAL_ENV}"): {},
            format!("GET /api/attention {LOCAL_ENV}"): {
                "data": [
                    unasked(ATT_TWO, "Restock mystery pack?", 20),
                    unasked(ATT_THREE, "Check display window?", 10),
                ],
                "cursor": {},
            }
        }
    });
    let mut client = Client::open_with("../state/fixtures/focus.json", overrides);
    client.click(&focus_session_row());
    client.wait_until(|c| c.has_element(&format!("ask-{ATT_TWO}")));
    client.click(&format!("ask-{ATT_TWO}"));
    client.wait_until(|c| c.has_element("attention-list-toggle"));

    let bar_h = client.element("attention-qbar").expect("attention-qbar").rect[3];
    assert!(client.has_element("attention-prev") && client.has_element("attention-next"));
    // Where the question is from comes a moment after the bar.
    client.wait_until(|c| text_inside(c, "attention-qbar").iter().any(|t| t == "on this computer"));
    assert!(!text_inside(&client, "attention-qbar").iter().any(|t| t == "Attention"));

    client.click("attention-list-toggle");
    client.wait_until(|c| c.has_element("attention-flyout"));
    assert!(
        !text_inside(&client, &format!("ask-{ATT_TWO}"))
            .iter()
            .any(|t| t == "Attention")
    );
    client.press(Key::Escape);
    client.settle();

    client.click("attention-dismiss");
    client.wait_until(|c| c.has_element(&format!("question-body-{ATT_THREE}")));
    assert!(!client.has_element("attention-list-toggle"));
    assert!(!client.has_element("attention-prev"));
    assert!(!client.has_element("attention-next"));
    assert!(!client.has_element("attention-flyout"));
    assert!(!client.has_text("1 of 1"));
    let single_bar_h = client.element("attention-qbar").expect("attention-qbar").rect[3];
    assert!((single_bar_h - bar_h).abs() < 0.1);
    assert!(!text_inside(&client, "attention-qbar").iter().any(|t| t == "Attention"));
}

#[test]
fn new_issue_dialog_shows_title_placeholder_and_disables_create_until_typed() {
    let mut client = Client::open("../state/fixtures/focus.json");
    client.click("project-h/cards");
    client.settle();
    client.click("tab-issues");
    client.settle();
    client.click("issues-new");
    client.settle();

    assert!(client.element("question-yes").expect("question-yes").disabled);
    assert!(
        client
            .accessibility_tree()
            .nodes
            .iter()
            .any(|(_, node)| node.placeholder() == Some("Title"))
    );

    client.press(Key::Enter);
    client.settle();
    assert!(client.has_element("question-name"));

    client.type_text("   ");
    client.settle();
    assert!(client.element("question-yes").expect("question-yes").disabled);
    client.press(Key::Enter);
    client.settle();
    assert!(client.has_element("question-name"));

    client.type_text("Fix");
    client.settle();
    assert!(!client.element("question-yes").expect("question-yes").disabled);
}
