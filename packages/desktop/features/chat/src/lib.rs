//! The conversation of a session, in the pane that its terminal has: what was said and done, and at the lower edge the dock
//! with what the agent asks and the field to write in, which the start page has too.

#![forbid(unsafe_code)]

mod asking;
mod attach;
mod cards;
mod commands;
mod conversation;
mod field;
mod file;
mod line;
mod model;
mod own_blocks;
mod page_comments;
mod progress;
mod request;
mod rows;
mod step;
mod stories;
mod turns;
mod waiting;

use rune::Tx;
use vibest_api::types::VibestUiMessageRole as Role;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Builder};
use vibest_state::chat::Chat;
use vibest_state::identity::RowId;
use vibest_state::model::millis;

pub use asking::{follow as follow_asked, view as asked_card};
pub use attach::drops;
pub use conversation::view;
pub use field::{choose, follow_unsent, keep_unsent, ready, task};
pub use stories::STORIES;

pub fn register(app: &mut Builder) {
    field::register(app);
    model::register(app);
    request::register(app);
    waiting::register(app);
    conversation::register(app);
}

fn execution_id(store: &Store, pane: &RowId) -> Option<i64> {
    let last = store.session_at(pane)?.session.execution.as_ref()?;
    Some(millis(&last.execution_id) as i64)
}

fn has_execution(chat: &Chat, execution: i64) -> bool {
    chat.messages
        .iter()
        .rev()
        .any(|message| message.metadata.execution_id == Some(execution) && message.role != Role::User)
}

/// Scrolls a session that is in chat view to its last reply once its latest turn is read and laid
/// out. Sessions in terminal view stay as they are.
pub fn show_last_reply(app: &mut App, pane: &RowId, _: &mut Tx) {
    let store = &app[&STORE];
    if !store.is_chat(pane) {
        return;
    }
    let is_shown = store.shown_chats().any(|shown| shown == pane);
    let reads = store.chat_reads(pane);
    let is_reading = store.is_chat_reading(pane);
    let expected = execution_id(store, pane);
    let already_has = is_shown
        && !is_reading
        && store
            .chat(pane)
            .is_some_and(|chat| expected.is_none_or(|id| has_execution(chat, id)));
    if is_shown && !already_has && !is_reading {
        app[&STORE].refresh_chat(pane);
    }
    let after_reads = if already_has { 0 } else { reads };
    conversation::page_of(app, pane).to_last_reply = Some(after_reads);
    app[&conversation::CHATS].seen = None;
}

/// Runs a pending [`show_last_reply`] once the chat refresh has finished and its rows are laid out.
pub(crate) fn show_pending_reply(app: &mut App, pane: &RowId, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    if store.chat(pane).is_none() || store.is_chat_reading(pane) {
        return false;
    }
    let reads = store.chat_reads(pane);
    let Some(page) = app[&conversation::CHATS].pages.get_mut(pane) else {
        return false;
    };
    let Some(after_reads) = page.to_last_reply else {
        return false;
    };
    if reads <= after_reads {
        return false;
    }
    page.to_last_reply = None;
    tx.scroll_to_bottom(conversation::list_key(pane));
    true
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::{Duration, UNIX_EPOCH};

    use rune::{Cx, El, Env, Runtime};
    use serde_json::json;
    use tokio::sync::watch;
    use vibest_client::cores::Cores;
    use vibest_client::exec::Exec;
    use vibest_client::fake::FakeVibestd;
    use vibest_client::live::Snapshot;
    use vibest_client::store::{STORE, Store};
    use vibest_client::work::Work;
    use vibest_kernel::testing::Window;
    use vibest_kernel::{App, Slot};
    use vibest_state::asked::Ask;
    use vibest_state::chat::Doing;
    use vibest_state::identity::{Field, RowId};
    use vibest_ui::{clock, look};

    use crate::conversation::{CHATS, page_of};
    use crate::request;
    use crate::rows::{Line, NOW, Row};
    use crate::turns::{Item, Message, Sender, TurnResult};

    static TEST_PANE: Slot<RowId> = Slot::new();

    fn chat_view(app: &App, cx: &mut Cx<App>) -> El {
        look::wear(app, cx, |cx| {
            clock::draw(app, true, || crate::view(app, cx, &app[&TEST_PANE], (600.0, 400.0)))
        })
    }

    #[test]
    fn chat_with_only_untimed_rows_sets_no_wake() {
        let rt_tokio = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let (snapshots_tx, snapshots) = watch::channel(Arc::new(Snapshot::default()));
        let work = Work::new(rt_tokio.handle().clone(), Arc::new(|| {}));
        let store = Store::new(
            snapshots,
            FakeVibestd::default().client(),
            Cores::new(|_| None),
            Exec::played(&json!([])),
            work,
        );
        let start_secs: u64 = 1_768_435_200;
        let start_ms = (start_secs * 1_000) as i64;
        let env = "00000000-0000-4000-8000-000000000001";
        let pane = RowId::session(env, "ses_000000000001FixtureFixture");
        let mut app = App::new(&[vibest_ui::register, crate::register]);
        app.put(&STORE, store);
        app.put(&TEST_PANE, pane.clone());
        clock::set_now(&mut app, start_ms);
        let untimed = vec![
            Row {
                key: "own".into(),
                is_inside: false,
                line: Line::Item(Item::Message(Message {
                    id: "m1".into(),
                    from: Sender::Person,
                    text: "Hello".into(),
                    files: vec![],
                    sent_at: Some(start_ms),
                    is_on_its_way: false,
                })),
            },
            Row {
                key: "notice".into(),
                is_inside: false,
                line: Line::Item(Item::Message(Message {
                    id: "m2".into(),
                    from: Sender::System("vibest".into()),
                    text: "Heads up".into(),
                    files: vec![],
                    sent_at: Some(start_ms),
                    is_on_its_way: false,
                })),
            },
            Row {
                key: "reply".into(),
                is_inside: false,
                line: Line::Item(Item::Text {
                    id: "t1".into(),
                    text: "All done.".into(),
                }),
            },
            Row {
                key: "end".into(),
                is_inside: false,
                line: Line::Ended {
                    took: None,
                    result: TurnResult::default(),
                    answer: None,
                },
            },
        ];
        let page = page_of(&mut app, &pane);
        page.rows = untimed.clone();
        page.version = 1;
        let _keep = (rt_tokio, snapshots_tx);
        let mut rt = Runtime::new(app, chat_view, (600.0, 400.0), Env::default());
        rt.set_wall_time(UNIX_EPOCH + Duration::from_secs(start_secs));

        // Hover-only own message time, system notices, text, and turn summaries arm no wake.
        rt.frame(0.0);
        assert_eq!(rt.wake_deadline(), None);

        // Adding visible agent-to-agent message timestamps with different offsets arms one shared 60 s wake.
        rt.update(|app, tx| {
            tx.settle();
            let page = app[&CHATS].pages.get_mut(&pane).unwrap();
            for (key, id, sent_at) in [("peer", "m3", start_ms - 17_345), ("peer-2", "m4", start_ms - 43_210)] {
                page.rows.push(Row {
                    key: key.into(),
                    is_inside: false,
                    line: Line::Item(Item::Message(Message {
                        id: id.into(),
                        from: Sender::Session {
                            environment_id: env.into(),
                            session_id: "ses_000000000002FixtureFixture".into(),
                            title: "Peer".into(),
                        },
                        text: "Checking in".into(),
                        files: vec![],
                        sent_at: Some(sent_at),
                        is_on_its_way: false,
                    })),
                });
            }
            page.version = 2;
        });
        rt.frame(0.0);
        assert_eq!(rt.wake_deadline(), Some(60.0));

        // Removing the timed row cancels the wake again.
        rt.update(|app, tx| {
            tx.settle();
            let page = app[&CHATS].pages.get_mut(&pane).unwrap();
            page.rows = untimed;
            page.version = 3;
        });
        rt.frame(0.0);
        assert_eq!(rt.wake_deadline(), None);
    }

    #[test]
    fn asks_line_hides_while_card_is_shown_and_has_no_padlock_without_a_card() {
        let rt_tokio = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let (snapshots_tx, snapshots) = watch::channel(Arc::new(Snapshot::default()));
        let work = Work::new(rt_tokio.handle().clone(), Arc::new(|| {}));
        let store = Store::new(
            snapshots,
            FakeVibestd::default().client(),
            Cores::new(|_| None),
            Exec::played(&json!([])),
            work,
        );
        let env = "00000000-0000-4000-8000-000000000001";
        let pane = RowId::session(env, "ses_000000000001FixtureFixture");
        let field = Field::Message { row: pane.clone() };
        let now_key = format!("chat-now-{pane}");
        let mut app = App::new(&[vibest_ui::register, crate::register]);
        app.put(&STORE, store);
        app.put(&TEST_PANE, pane.clone());
        let set_now = |app: &mut App, doing: Doing, version: u64| {
            let page = page_of(app, &pane);
            page.rows = vec![Row {
                key: NOW.into(),
                is_inside: false,
                line: Line::Now(doing),
            }];
            page.version = version;
        };
        set_now(&mut app, Doing::Asks, 1);
        let _keep = (rt_tokio, snapshots_tx);
        let mut rt = Window::new(app, chat_view, (600.0, 400.0));

        rt.advance(0.0);
        let now_el = rt.element(&now_key).expect("fallback asking line");
        let prefix = format!("{}/", now_el.path);
        let children: Vec<_> = rt
            .elements()
            .into_iter()
            .filter(|el| !el.exiting && el.path.starts_with(&prefix))
            .collect();
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].text.as_deref(), Some("Waits for your answer"));

        let ask = Ask::Form(
            serde_json::from_value(json!({
                "id": "r1",
                "title": "Questions",
                "metadata": { "kind": "question" },
                "facts": [],
                "fields": [{
                    "key": "q0",
                    "type": "string",
                    "description": "Where should the delivery day show?",
                    "options": [{ "value": "cart", "label": "In the cart" }],
                    "custom": true
                }]
            }))
            .unwrap(),
        );
        rt.update(|app, _| request::put(app, &field, ask, 1));
        rt.settle();
        assert!(rt.has_element(&request::key(&field)));
        assert!(!rt.has_element(&now_key));
        assert!(!rt.has_text("Waits for your answer"));

        rt.update(|app, _| {
            request::let_go(app, &field);
            set_now(app, Doing::WaitsInTerminal, 2);
        });
        rt.settle();
        let terminal_now = rt.element(&now_key).expect("terminal waiting line");
        let terminal_prefix = format!("{}/", terminal_now.path);
        let terminal_children = rt
            .elements()
            .into_iter()
            .filter(|el| !el.exiting && el.path.starts_with(&terminal_prefix))
            .count();
        assert!(terminal_children > 2);
        assert!(rt.has_text("waits for you in its terminal"));
        assert!(rt.has_element(&format!("chat-to-terminal-{pane}")));
    }
}
