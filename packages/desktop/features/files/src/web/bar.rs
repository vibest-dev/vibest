//! Floating comment bar and comment list wiring over a live HTML page, including the 4-second `"Sent to <agent>"`
//! status notice and screen-reader announcements.

use std::collections::HashMap;
use std::rc::Rc;

use rune::{El, LiveRegion, Tx, WakeKey};
use rune_kit::{Kit, MenuState};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_ui::marks::{BarActions, BarState, BarView, FieldAgent, ListItem, Tool, floating_bar, is_drawing};

use super::WEB;
use super::feedback::{self, BarFeedback};
use super::feedback_view;
use super::field::{Settle, choose_tool, field_agent_of, focus_layer, send_all, settle, stop_marking};
use super::marks::{is_gone, open_comment, part_name, reconcile, rest_key, visible_viewport};
use super::page::Live;
use crate::preview::Target;

const SENT_FOR: f64 = 4.0;
const SENT_WAKE: WakeKey = WakeKey::new(0x7669_6265_7061_6765);

struct SentNotice {
    agent_name: String,
    until: f64,
}

/// Floating bar state shared across open live HTML targets.
#[derive(Default)]
pub(super) struct Bars {
    list_open: HashMap<Target, bool>,
    /// Review keys with an in-flight page comment send and the recipient's display name.
    sending_to: HashMap<String, String>,
    /// Review keys currently showing `"Sent to <agent>"` for 4 seconds.
    sent: HashMap<String, SentNotice>,
}

fn bar_key(id: Target) -> String {
    match id {
        Target::Page(_) => "page-bar".into(),
        Target::Slot => "hub-page-bar-0".into(),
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

/// Shows Piece 3's 4-second `"Sent to <agent>"` notice (used for non-page sends and unconfirmed sessions).
pub(super) fn show_sent(app: &mut App, review_key: String, agent_name: String, now: f64, tx: &mut Tx) {
    let until = now + SENT_FOR;
    app[&WEB].bars.sent.insert(
        review_key,
        SentNotice {
            agent_name: agent_name.clone(),
            until,
        },
    );
    tx.announce(format!("Sent to {agent_name}"), LiveRegion::Polite);
    tx.wake_at_key(SENT_WAKE, until);
}

pub(super) fn note_sending(app: &mut App, review_key: String, agent_name: String) {
    let bars = &mut app[&WEB].bars;
    bars.sent.remove(&review_key);
    bars.sending_to.insert(review_key, agent_name);
}

/// Advances in-flight send completions to `"Sent to <agent>"` (4 s) or announces failure, and expires old notices.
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
pub(super) fn view(app: &App, id: Target, live: &Live, size: [f32; 2], bottom_inset: f32, k: &Kit) -> El {
    let viewport = visible_viewport(live, size);
    let review_key = live.review_key.as_str();
    let review = app[&STORE].review(review_key);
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
    let is_slot = id == Target::Slot;
    let is_sending = !is_slot && app[&STORE].is_sending_comments(review_key);
    let agent = live
        .file()
        .map_or(FieldAgent::None, |file| field_agent_of(app, id, file));
    let can_send = !is_slot && !is_sending && !matches!(agent, FieldAgent::None);
    let menu_key = (can_send && matches!(agent, FieldAgent::Unchosen)).then(|| id.key(crate::comments::AGENTS));
    let agents_open = id.comments(app).agents.is_open();

    let fb_state = (!is_slot).then(|| feedback::bar_state(app, review_key)).flatten();
    let state = if live.pointing {
        if !is_slot && count > 0 {
            BarState::MarkingWithKept {
                tool: live.tool,
                count,
                list_open,
                can_send,
                agents_open,
            }
        } else {
            BarState::MarkingEmpty { tool: live.tool }
        }
    } else if is_slot {
        // On an Attention-opened page, the floating answer card at the foot owns the comment count and list; the
        // page bar only keeps its tools, hint, and close button while marking is active.
        BarState::Hidden
    } else if is_sending {
        BarState::Sending
    } else if count > 0 {
        BarState::Kept {
            count,
            list_open,
            can_send,
            agents_open,
        }
    } else if let Some(fb) = fb_state {
        match fb {
            BarFeedback::Sending => BarState::Sending,
            BarFeedback::Working {
                agent_name,
                count,
                waits,
            } => BarState::Working {
                agent_name,
                count,
                waits,
            },
            BarFeedback::Answered {
                changed,
                has_before,
                before_on,
            } => BarState::Answered {
                changed,
                has_before,
                before_on,
            },
        }
    } else if let Some(notice) = app[&WEB].bars.sent.get(review_key) {
        BarState::Sent {
            agent_name: notice.agent_name.as_str(),
        }
    } else {
        BarState::Hidden
    };

    let actions = BarActions {
        on_tool: Rc::new(move |app: &mut App, tool: Tool, tx: &mut Tx| choose_tool(app, id, tool, tx)),
        on_toggle_list: Rc::new(move |app: &mut App, _| {
            settle(app, id, Settle::Keep);
            id.comments_mut(app).agents = MenuState::default();
            let open = !is_list_open(app, id);
            if open {
                app[&WEB].bars.list_open.insert(id, true);
            } else {
                app[&WEB].bars.list_open.remove(&id);
            }
        }),
        on_send: Rc::new(move |app: &mut App, tx: &mut Tx| send_all(app, id, tx)),
        on_toggle_agents: Rc::new(move |app: &mut App| {
            settle(app, id, Settle::Keep);
            close_list(app, id);
            let agents = &mut id.comments_mut(app).agents;
            *agents = MenuState::with_open(!agents.is_open());
        }),
        on_stop_marking: Rc::new(move |app: &mut App, tx: &mut Tx| {
            settle(app, id, Settle::Keep);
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
        on_remove_item: Rc::new(move |app: &mut App, comment_id: u64, tx: &mut Tx| {
            let Some(key) = id.review_key(app) else { return };
            app[&STORE].remove_comment(&key, comment_id);
            reconcile(app, id);
            crate::comments::sync_target(app, id);
            let has_unsent = app[&STORE]
                .review(&key)
                .is_some_and(|review| review.comments.iter().any(|c| c.is_unsent()));
            if has_unsent {
                tx.focus_when_shown(format!("{}-count", bar_key(id)), false);
            } else {
                close_list(app, id);
                focus_layer(app, id, tx);
            }
        }),
        on_before: Some(Rc::new(move |app: &mut App, tx: &mut Tx| {
            feedback_view::toggle_before(app, id, tx);
        })),
        on_show: Some(Rc::new(move |app: &mut App, tx: &mut Tx| {
            feedback_view::show_next_changed(app, id, tx);
        })),
        on_close_answered: Some(Rc::new(move |app: &mut App, tx: &mut Tx| {
            if let Some(key) = app[&WEB].live.get(&id).map(|live| live.review_key.clone()) {
                feedback::turn_off_before(app, &key);
                feedback::finish_answered(app, &key);
                reconcile(app, id);
            }
            tx.focus_when_shown(rest_key(id), false);
        })),
        on_bar_hover: Some(Rc::new(move |app: &mut App, inside: bool, _| {
            feedback::set_bar_hovered(app, id, inside);
        })),
        on_bar_focus: Some(Rc::new(move |app: &mut App, focused: bool, _| {
            feedback::set_bar_focused(app, id, focused);
        })),
    };

    let key = bar_key(id);
    let drawing = is_drawing(app, &live.draft_key);
    floating_bar(
        &BarView {
            key: &key,
            viewport,
            bottom_inset,
            state,
            is_drawing: drawing,
            menu_key: menu_key.as_deref(),
            items: &items,
        },
        &actions,
        k,
    )
}
