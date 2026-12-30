//! Floating comment bar and comment list wiring over a live HTML page, including the 4-second `"Sent to <agent>"`
//! status notice and screen-reader announcements.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{El, LiveRegion, Tx, WakeKey};
use rune_kit::{Kit, MenuState};
use vibest_client::store::{STORE, doc_review_key};
use vibest_kernel::App;
use vibest_state::identity::RowId;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::marks::{BarActions, BarState, BarView, FieldAgent, ListItem, floating_bar};

use super::WEB;
use super::field::{field_agent_of, settle_writing, stop_marking};
use super::marks::{is_gone, open_comment, part_name, reconcile, rest_key, visible_viewport};
use super::page::Live;
use crate::preview::Target;

const SENT_FOR: f64 = 4.0;
const SENT_WAKE: WakeKey = WakeKey::new(0x7669_6265_7061_6765);

struct SentNotice {
    agent_name: String,
    until: f64,
}

struct QueuedSend {
    file: PanelFile,
    agent: RowId,
    loaded: Option<(String, Option<String>)>,
}

/// Floating bar state shared across open live HTML targets.
#[derive(Default)]
pub(super) struct Bars {
    list_open: HashMap<Target, bool>,
    /// Review keys with an in-flight page comment send and the recipient's display name.
    sending_to: HashMap<String, String>,
    /// Second send requested while a first message for the same review key is still in flight.
    queued_send: HashMap<String, QueuedSend>,
    /// Review keys currently showing `"Sent to <agent>"` for 4 seconds.
    sent: HashMap<String, SentNotice>,
}

fn bar_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-bar".into(),
        Target::Slot(slot) => format!("hub-page-bar-{slot}"),
    }
}

pub(super) fn is_list_open(app: &App, id: Target) -> bool {
    app[&WEB].bars.list_open.get(&id).copied().unwrap_or(false)
}

pub(super) fn close_list(app: &mut App, id: Target) {
    app[&WEB].bars.list_open.remove(&id);
}

pub(super) fn drop_target(app: &mut App, id: Target) {
    app[&WEB].bars.list_open.remove(&id);
}

pub(super) fn clear_sent(app: &mut App, review_key: &str) {
    app[&WEB].bars.sent.remove(review_key);
}

pub(super) fn note_sending(app: &mut App, review_key: String, agent_name: String) {
    let bars = &mut app[&WEB].bars;
    bars.sent.remove(&review_key);
    bars.sending_to.insert(review_key, agent_name);
}

pub(super) fn queue_send(
    app: &mut App,
    review_key: String,
    file: PanelFile,
    agent: RowId,
    loaded: Option<(String, Option<String>)>,
) {
    app[&WEB]
        .bars
        .queued_send
        .insert(review_key, QueuedSend { file, agent, loaded });
}

/// Advances in-flight send completions to `"Sent to <agent>"` (4 s), dispatches any queued second send, or announces
/// failure, and expires old notices.
pub(super) fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut changed = false;
    let finished: Vec<(String, String)> = app[&WEB]
        .bars
        .sending_to
        .iter()
        .filter(|(key, _)| !app[&STORE].is_sending_comments(key))
        .map(|(key, name)| (key.clone(), name.clone()))
        .collect();
    for (key, agent_name) in finished {
        let succeeded = app[&STORE].review_send_succeeded(&key);
        app[&WEB].bars.sending_to.remove(&key);
        if succeeded {
            let queued = app[&WEB].bars.queued_send.remove(&key);
            if let Some(queued) = queued {
                let can_follow = app[&STORE]
                    .review(&key)
                    .is_some_and(|review| review.writing.is_none() && !review.unsent().is_empty());
                let follow_agent = can_follow
                    .then(|| {
                        let store = &app[&STORE];
                        store
                            .document_comment_agent(&key, &queued.file)
                            .or_else(|| {
                                store
                                    .document_sessions(&queued.file)
                                    .iter()
                                    .find(|session| session.key() == queued.agent)
                            })
                            .cloned()
                    })
                    .flatten();
                if let Some(agent) = follow_agent {
                    super::sending::dispatch_send(app, key, queued.file, agent, queued.loaded);
                    changed = true;
                    continue;
                }
            }
            let until = now + SENT_FOR;
            app[&WEB].bars.sent.insert(
                key,
                SentNotice {
                    agent_name: agent_name.clone(),
                    until,
                },
            );
            tx.announce(format!("Sent to {agent_name}"), LiveRegion::Polite);
        } else {
            app[&WEB].bars.queued_send.remove(&key);
            tx.announce("Couldn't send the comments", LiveRegion::Assertive);
        }
        changed = true;
    }
    let before = app[&WEB].bars.sent.len();
    app[&WEB].bars.sent.retain(|_, notice| notice.until > now);
    if app[&WEB].bars.sent.len() != before {
        changed = true;
    }
    if let Some(next_due) = app[&WEB].bars.sent.values().map(|notice| notice.until).reduce(f64::min) {
        tx.wake_at_key(SENT_WAKE, next_due);
    }
    changed
}

/// Renders the centred floating bar and optional comment list over `live`.
pub(super) fn view(app: &App, id: Target, live: &Live, size: [f32; 2], k: &Kit) -> El {
    let viewport = visible_viewport(live, size);
    let review_key = doc_review_key(&live.file);
    let review = app[&STORE].review(&review_key);
    let items: Vec<ListItem> = review.map_or(vec![], |review| {
        review
            .comments
            .iter()
            .filter(|comment| comment.is_unsent())
            .filter_map(|comment| {
                let number = review.message_number(comment)?;
                let label = match comment.page() {
                    Some(page) => part_name(comment, is_gone(app, page.mark_id)),
                    None => comment.location_label(id.places(app).get(&comment.id), false),
                };
                Some(ListItem {
                    id: comment.id,
                    number,
                    text: comment.text.clone(),
                    part_name: label,
                })
            })
            .collect()
    });
    let count = items.len();
    let list_open = count > 0 && is_list_open(app, id);
    let is_sending = app[&STORE].is_sending_comments(&review_key);
    let agent = field_agent_of(app, id, &live.file);
    let can_send = !matches!(agent, FieldAgent::None);
    let menu_key = matches!(agent, FieldAgent::Unchosen).then(|| id.key(crate::comments::AGENTS));
    let agents_open = id.comments(app).agents.is_open();

    let state = if live.pointing {
        if count > 0 {
            BarState::MarkingWithKept {
                count,
                list_open,
                can_send,
                agents_open,
            }
        } else {
            BarState::MarkingEmpty
        }
    } else if is_sending {
        BarState::Sending
    } else if count > 0 {
        BarState::Kept {
            count,
            list_open,
            can_send,
            agents_open,
        }
    } else if let Some(notice) = app[&WEB].bars.sent.get(&review_key) {
        BarState::Sent {
            agent_name: notice.agent_name.as_str(),
        }
    } else {
        BarState::Hidden
    };

    let actions = BarActions {
        on_toggle_list: Rc::new(move |app: &mut App, _| {
            settle_writing(app, id, false);
            id.comments_mut(app).agents = MenuState::default();
            let open = !is_list_open(app, id);
            if open {
                app[&WEB].bars.list_open.insert(id, true);
            } else {
                app[&WEB].bars.list_open.remove(&id);
            }
        }),
        on_send: Rc::new(move |app: &mut App, tx: &mut Tx| {
            settle_writing(app, id, true);
            close_list(app, id);
            stop_marking(app, id);
            super::sending::send_comments(app, id);
            crate::comments::sync_target(app, id);
            tx.focus_when_shown(rest_key(id), false);
        }),
        on_toggle_agents: Rc::new(move |app: &mut App| {
            settle_writing(app, id, false);
            close_list(app, id);
            let agents = &mut id.comments_mut(app).agents;
            *agents = MenuState::with_open(!agents.is_open());
        }),
        on_stop_marking: Rc::new(move |app: &mut App, tx: &mut Tx| {
            settle_writing(app, id, false);
            close_list(app, id);
            stop_marking(app, id);
            tx.focus_when_shown(rest_key(id), false);
        }),
        on_open_item: Rc::new(move |app: &mut App, comment_id: u64, tx: &mut Tx| {
            close_list(app, id);
            let is_page = id
                .review_key(app)
                .and_then(|key| app[&STORE].review(&key)?.get(comment_id))
                .is_some_and(|comment| comment.page().is_some());
            if is_page {
                open_comment(app, id, comment_id, tx);
            } else {
                crate::comments::edit_target(app, id, comment_id, tx);
            }
        }),
        on_remove_item: Rc::new(move |app: &mut App, comment_id: u64, _| {
            let Some(key) = id.review_key(app) else { return };
            app[&STORE].remove_comment(&key, comment_id);
            reconcile(app, id);
            crate::comments::sync_target(app, id);
            let has_unsent = app[&STORE]
                .review(&key)
                .is_some_and(|review| review.comments.iter().any(|c| c.is_unsent()));
            if !has_unsent {
                close_list(app, id);
            }
        }),
    };

    let key = bar_key(id);
    floating_bar(
        &BarView {
            key: &key,
            viewport,
            state,
            menu_key: menu_key.as_deref(),
            items: &items,
        },
        &actions,
        k,
    )
}
