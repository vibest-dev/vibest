//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/agents.rs at a93791f83; changed: Rune's elements.
//!
//! The panel's Agents: those under the open conversation, each under the one that started it.

use rune::{Cx, El, PointerPress, TextEdit, Tx, col, icon, row, spacer, text};
use rune_kit::{IconButton, IconButtonVariant, Kit, KitCx as _, TextInput};
use vibest_api::types::IssueInfo;
use vibest_client::live::now;
use vibest_client::model::label_of;
use vibest_client::settings::Helpers;
use vibest_client::settings::files::FILES;
use vibest_client::store::{STORE, Store, pane_of};
use vibest_kernel::{App, Slot};
use vibest_state::agent_tree::{AgentFolds, AgentRow, Earlier, agent_tree};
use vibest_state::focus::first_branch;
use vibest_state::groups::ProjectGroup;
use vibest_state::machine_links::away;
use vibest_state::model::{AgentStatus, Session, failure, is_busy, relative_time, shown_status, status_label_of};
use vibest_state::panel_data::project_offline_environments;
use vibest_ui::parts::{card, chevron, hover_fill, pill, status_icon, tone, working_mark};
use vibest_ui::style::{
    BODY, BODY_MEDIUM, CARD_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS_SMALL, ROW_HEIGHT,
};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, icons, motion};

use crate::{
    CARD_PART_GAP, CARD_STACK_GAP, HEADING_HEIGHT, PANEL_INSET, TAG_HEIGHT, TAG_INSET_X, open_menu, open_session,
    scrolls,
};

/// How much further in an agent stands than the one that started it.
const INDENT: f32 = 16.0;
const AGENT_TILE: f32 = 20.0;
const TAG_ICON: f32 = 12.0;
/// The name of the folds in state.json.
const FOLDS: &str = "agentFolds";

#[derive(Default)]
pub(crate) struct History {
    pages: Earlier,
    search: TextEdit,
}

pub(crate) static EARLIER: Slot<History> = Slot::new();

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let folds: AgentFolds = store.kept(FOLDS).unwrap_or_default();
    let start_folded = app[&FILES].settings().helpers == Helpers::Folded;
    let is_folded = |s: &Session| folds.is_folded(s, start_folded);
    let is_pinned = |s: &Session| store.terminals().is_some_and(|core| core.pinned(s.id()));
    let mut list = col()
        .key("agents")
        .label("Agents")
        .padding(PANEL_INSET)
        .gap(CARD_STACK_GAP);
    if let Some((group, data)) = store.group().zip(store.project()) {
        let rows = agent_tree(&data.agents, is_pinned, is_folded);
        let empty = rows.is_empty().then(|| {
            let message = if store.session().is_some() {
                "No agents under this conversation."
            } else {
                "Open a conversation to see its helpers."
            };
            text(message).font(BODY).color(p.muted).wrap().w_full()
        });
        list = list.children(empty).children(rows.iter().map(|row| {
            let indent = row.depth as f32 * INDENT;
            let place = col()
                .key(format!("under-{}", row.card.session.key()))
                .w_full()
                .pl(indent);
            place
                .transition(motion::fade())
                .child(agent_card(store, row, group, &k, &p))
        }));
        if !group.earlier.is_empty() {
            list = list.child(earlier(app, group, &k, &p));
        }
        let offline = project_offline_environments(group, &state.environments);
        let offline = offline.into_iter().filter_map(|id| away(&state.environments, id));
        list = list.children(offline.map(|note| {
            let note = text(note).font(META).color(p.dim).truncate();
            row().px(CARD_INSET_X).child(note)
        }));
    }
    let note = (!state.note.is_empty()).then(|| {
        let note = text(state.note.as_str()).font(META).color(p.dim).truncate();
        row().h(ROW_HEIGHT).px(EDGE).center_y().child(note)
    });
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(scrolls(list, &k))
        .children(note)
}

fn earlier(app: &App, group: &ProjectGroup, k: &Kit, p: &Palette) -> El {
    let history = &app[&EARLIER];
    let open = history.pages.shown(&group.key) > 0;
    let key = group.key.clone();
    let heading = row()
        .key("agents-earlier")
        .w_full()
        .h(ROW_HEIGHT)
        .center_y()
        .px(CARD_INSET_X)
        .gap(INLINE_GAP)
        .radius(RADIUS_SMALL)
        .hover_fill(hover_fill(p))
        .focusable(true)
        .expanded(open)
        .child(chevron(open, p))
        .child(text("Earlier").font(BODY_MEDIUM).color(p.foreground))
        .child(text(group.earlier.len().to_string()).font(META).color(p.dim))
        .on_press(move |app: &mut App| {
            let history = &mut app[&EARLIER];
            history.search = TextEdit::default();
            history.pages.toggle(key.clone());
        });
    if !open {
        return heading;
    }
    let field = TextInput::new(&history.search)
        .label("Search earlier agents")
        .placeholder("Search earlier agents")
        .leading_icon(&icons::SEARCH)
        .text_style(BODY)
        .height(HEADING_HEIGHT)
        .width(None)
        .on_edit(|app: &mut App| &mut app[&EARLIER].search)
        .on_change(|app: &mut App, _: &mut Tx| app[&EARLIER].pages.first())
        .build(k);
    let (rows, more) = history.pages.rows(group, &history.search.text);
    let more = more.then(|| {
        pill("Show more", false)
            .on_press(|app: &mut App| app[&EARLIER].pages.more())
            .build(k)
            .key("agents-more")
    });
    col()
        .w_full()
        .gap(CARD_STACK_GAP)
        .child(heading)
        .child(field.key("agents-search"))
        .children(
            rows.is_empty()
                .then(|| text("No matching agents").font(BODY).color(p.muted)),
        )
        .children(rows.iter().map(|r| agent_card(&app[&STORE], r, group, k, p)))
        .children(more)
}

fn agent_card(store: &Store, row_of: &AgentRow, group: &ProjectGroup, k: &Kit, p: &Palette) -> El {
    let item = &row_of.card;
    let s = &item.session;
    let key = s.key();
    let status = if s.is_live() {
        shown_status(s)
    } else {
        AgentStatus::Unknown
    };
    let title_tone = if is_busy(status) { p.foreground } else { p.muted };
    let title = text(s.session.title.as_str()).font(BODY_MEDIUM).color(title_tone);
    let mark = (status == AgentStatus::Working).then(|| working_mark(p));
    let word = match status_label_of(status) {
        None if !s.is_live() => "Ended",
        word => word.unwrap_or("Idle"),
    };
    let word = text(word).font(META).color(tone(status, p));
    let pin = icon(&icons::PIN, TAG_ICON).color(p.dim);
    let since = relative_time(Some(s.active_at() as i64), now());
    let first = row()
        .w_full()
        .center_y()
        .gap(INLINE_GAP)
        .children((row_of.under > 0).then(|| fold_button(row_of, k, p)))
        .child(apps::tile(apps::row_of(&s.session.harness), AGENT_TILE, None, k))
        .child(title.truncate())
        .children(row_of.pinned.then_some(pin))
        .children(item.role.as_deref().map(|role| attribute(role, p)))
        .child(spacer())
        .child(row().center_y().gap(INLINE_GAP_TIGHT).children(mark).child(word))
        .child(text(since).font(META).color(p.dim));
    let branch = first_branch(&s.branch);
    let machine = (!s.local).then(|| {
        let id = s.environment_id();
        let name = text(label_of(group, id).unwrap_or(id)).font(META).color(p.muted);
        row().px(TAG_INSET_X).radius(RADIUS_SMALL).fill(p.hover).child(name)
    });
    let why = failure(s).map(|why| text(why).font(META).color(p.muted).truncate());
    let mut second = folded_words(row_of, p);
    second.extend(item.issues.iter().map(|issue| issue_tag(issue, &key, p)));
    second.extend((!branch.is_empty()).then(|| attribute(&branch, p)));
    second.extend(machine);
    let card = card(p)
        .key(format!("agent-{key}"))
        .w_full()
        .gap(CARD_PART_GAP)
        .child(first)
        .children(why.map(|why| why.key("agent-failure")))
        .children(vibest_ui::recovery::recovery(s, store.at_reset(s), k))
        .children((!second.is_empty()).then(|| {
            let second = row().w_full().center_y().gap(INLINE_GAP).children(second);
            second.key("agent-about")
        }));
    let session = s.clone();
    let card = card.on_secondary_press(move |app: &mut App, press: PointerPress, _: &mut Tx| {
        open_menu(app, &session, press.x, press.y);
    });
    let is_there = s.address.is_some();
    if s.is_live() && !is_there && !store.has_place(&pane_of(s)) {
        return card.label(s.session.title.as_str());
    }
    let session = s.clone();
    card.hover(p.hover)
        .focusable(true)
        .on_press(move |app: &mut App| match is_there {
            true => open_session(app, &session),
            false => app[&STORE].open_session(session.environment_id(), session.id()),
        })
}

fn attribute(words: &str, p: &Palette) -> El {
    text(words).font(META).color(p.dim).truncate()
}

/// An issue the agent works on; a click shows it in Issues.
fn issue_tag(issue: &IssueInfo, agent: &str, p: &Palette) -> El {
    let issue_id = issue.issue_id.to_string();
    row()
        .key(format!("agent-issue-{agent}-{issue_id}"))
        .h(TAG_HEIGHT)
        .px(TAG_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .radius(RADIUS_SMALL)
        .fill(p.hover)
        .hover(hover_fill(p))
        .child(status_icon(issue.status, TAG_ICON, p))
        .child(text(format!("I-{}", issue.number)).font(META).color(p.muted))
        .focusable(true)
        .on_press(move |app: &mut App| app[&STORE].show_issue(&issue_id))
}

/// Folds and unfolds the agents under one.
fn fold_button(row: &AgentRow, k: &Kit, p: &Palette) -> El {
    let (key, folded) = (row.card.session.key(), row.folded);
    let label = match folded {
        true => "Show the agents under it",
        false => "Hide the agents under it",
    };
    let name = format!("agent-fold-{key}");
    let fold = move |app: &mut App| {
        let store = &mut app[&STORE];
        let mut folds: AgentFolds = store.kept(FOLDS).unwrap_or_default();
        folds.set(&key, !folded);
        store.keep(FOLDS, folds);
    };
    let button = IconButton::from_el(chevron(!folded, p)).variant(IconButtonVariant::GhostMuted);
    button.help(label).side(AGENT_TILE).on_press(fold).build(k).key(name)
}

/// What a folded agent says of those under it: how many they are, and how many of them wait for the person.
fn folded_words(row: &AgentRow, p: &Palette) -> Vec<El> {
    if !row.folded {
        return vec![];
    }
    let under = match row.under {
        1 => "1 agent".to_string(),
        count => format!("{count} agents"),
    };
    let waiting = (row.waiting > 0).then(|| {
        let waiting = match row.waiting {
            1 => "1 needs you".to_string(),
            count => format!("{count} need you"),
        };
        text(waiting).font(META).color(p.blocked)
    });
    let under = text(under).font(META).color(p.dim);
    [under].into_iter().chain(waiting).collect()
}
