//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/agents.rs at a93791f83; changed: Rune's elements.
//!
//! The panel's Agents: those under the open conversation, each under the one that started it.

use std::sync::Arc;

use rune::{Color, Cx, El, PointerPress, Tx, col, el, icon, row, spacer, text};
use rune_kit::{IconButton, IconButtonVariant, Kit, KitCx as _};
use vibest_api::types::IssueInfo;
use vibest_client::live::now;
use vibest_client::model::label_of;
use vibest_client::settings::Helpers;
use vibest_client::settings::files::FILES;
use vibest_client::store::{STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::agent_tree::{AgentFolds, AgentRow, Earlier, agent_tree, need_you};
use vibest_state::focus::first_branch;
use vibest_state::groups::ProjectGroup;
use vibest_state::machine_links::away;
use vibest_state::model::{AgentStatus, Session, failure, is_busy, relative_time, shown_status, status_label_of};
use vibest_state::panel_data::{agent_line, project_offline_environments};
use vibest_state::panel_tabs::IssueRef;
use vibest_ui::parts::{
    badge, card, chevron, counted_label, empty_state, icon_place, pill, status_icon, tinted, tone, working_mark,
    written,
};
use vibest_ui::style::{
    CARD_PADDING, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, LIST_ROW_PADDING, LIST_ROW_ROUNDED,
    SIZE_ICON_XS, SIZE_TILE_SM, SPACING_1, SPACING_4, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, icons, motion};

use crate::{open_menu, scrolls};

/// The name of the folds in state.json.
const FOLDS: &str = "agentFolds";

pub(crate) static EARLIER: Slot<Earlier> = Slot::new();

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let folds: AgentFolds = store.kept(FOLDS).unwrap_or_default();
    let start_folded = app[&FILES].settings().helpers == Helpers::Folded;
    let is_folded = |s: &Session| folds.is_folded(s, start_folded);
    let is_pinned = |s: &Session| store.pinned(&s.key()) == Some(true);
    let mut list = col().label("Agents").padding(EDGE).gap(SPACING_1);
    if let Some((group, data)) = store.group().zip(store.project()) {
        let rows = agent_tree(&data.agents, is_pinned, is_folded);
        let empty = rows.is_empty().then(|| {
            let (title, about) = match store.session() {
                Some(_) => ("No agents yet", "Agents that this conversation starts show up here."),
                None => ("No conversation open", "Open a conversation to see its agents."),
            };
            match data.earlier.is_empty() {
                true => empty_state(title, about, &p).h_fit().grow(1.0),
                false => {
                    let title = text(title).font(TEXT_SM).color(p.muted_foreground);
                    row().h(LIST_ROW_HEIGHT).px(LIST_ROW_PADDING).center_y().child(title)
                }
            }
        });
        list = list.children(empty).children(rows.iter().map(|row| {
            let indent = row.depth as f32 * SPACING_4;
            let place = col()
                .key(format!("under-{}", row.card.session.widget()))
                .w_full()
                .pl(indent);
            place
                .transition(motion::fade())
                .child(agent_card(store, cx, row, group, &k, &p))
        }));
        if !data.earlier.is_empty() {
            list = list.child(earlier(app, cx, group, &data.earlier, &k, &p));
        }
        let offline = project_offline_environments(group, &state.environments);
        let offline = offline.into_iter().filter_map(|id| away(&state.environments, id));
        list = list.children(offline.map(|note| {
            let note = text(note).font(TEXT_XS).color(p.muted_foreground).truncate();
            row().px(LIST_ROW_PADDING).child(note)
        }));
    }
    let note = store.snapshot().note();
    let note = (!note.is_empty()).then(|| {
        let note = text(note).font(TEXT_XS).color(p.muted_foreground).truncate();
        row()
            .h(LIST_ROW_HEIGHT)
            .px(EDGE + LIST_ROW_PADDING)
            .center_y()
            .child(note)
    });
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(scrolls(app, "agents", list, &k))
        .children(note)
}

/// The agents under the open conversation that have ended.
fn earlier(app: &App, cx: &Cx<App>, group: &ProjectGroup, ended: &[Arc<Session>], k: &Kit, p: &Palette) -> El {
    let pages = &app[&EARLIER];
    let open = pages.shown(&group.key) > 0;
    let key = group.key.clone();
    let heading = row()
        .key("agents-earlier")
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .center_y()
        .px(LIST_ROW_PADDING)
        .gap(INLINE_GAP)
        .radius(LIST_ROW_ROUNDED)
        .hover_fill(p.accent)
        .focusable(true)
        .expanded(open)
        .child(icon_place(chevron(open, p)))
        .child(counted_label("Earlier", &ended.len().to_string(), p))
        .on_press(move |app: &mut App| app[&EARLIER].toggle(key.clone()));
    if !open {
        return heading;
    }
    let (rows, more) = pages.rows(&group.key, ended);
    let more = more.then(|| {
        pill("Show more", false)
            .on_press(|app: &mut App| app[&EARLIER].more())
            .build(k)
            .key("agents-more")
    });
    col()
        .w_full()
        .gap(SPACING_1)
        .child(heading)
        .children(rows.iter().map(|r| agent_card(&app[&STORE], cx, r, group, k, p)))
        .children(more)
}

fn agent_card(store: &Store, cx: &Cx<App>, row_of: &AgentRow, group: &ProjectGroup, k: &Kit, p: &Palette) -> El {
    let item = &row_of.card;
    let s = &item.session;
    let key = s.widget();
    let status = if s.is_live() {
        shown_status(s)
    } else {
        AgentStatus::Unknown
    };
    let title_tone = if is_busy(status) {
        p.foreground
    } else {
        p.muted_foreground
    };
    let title = text(s.session.title.as_str()).font(TEXT_SM_MEDIUM).color(title_tone);
    let mark = (status == AgentStatus::Working).then(|| working_mark(p));
    let word = match status_label_of(status) {
        None if !s.is_live() => "Ended",
        word => word.unwrap_or("Idle"),
    };
    let word = (!s.away).then(|| text(word).font(TEXT_XS).color(tone(status, p)));
    let pin = icon(&icons::PIN, SIZE_ICON_XS).color(p.muted_foreground);
    let since = relative_time(Some(s.active_at() as i64), now());
    let first = row()
        .w_full()
        .center_y()
        .gap(INLINE_GAP)
        .child(apps::tile(apps::row_of(&s.session.harness), SIZE_TILE_SM, None, k))
        .child(title.truncate())
        .children((row_of.under > 0).then(|| fold_button(row_of, k, p)))
        .children(row_of.pinned.then_some(pin))
        .children(item.role.as_deref().map(|role| attribute(role, p)))
        .child(spacer())
        .child(row().center_y().gap(INLINE_GAP_TIGHT).children(mark).children(word))
        .child(text(since).font(TEXT_XS).color(p.muted_foreground));
    let name = format!("agent-{key}");
    let room = cx.layout_size(&name).map_or(f32::INFINITY, |[width, _]| width);
    let why = failure(s).map(|why| text(why).font(TEXT_XS).color(p.muted_foreground).truncate());
    let second = second_line(store, room - 2.0 * CARD_PADDING, row_of, group, k, p);
    let card = card(p)
        .key(name)
        .w_full()
        .gap(SPACING_1)
        .child(first)
        .children(why.map(|why| why.key("agent-failure")))
        .children(vibest_ui::recovery::recovery(s, store.at_reset(s), k))
        .children((!second.is_empty()).then(|| {
            let second = row().w_full().center_y().gap(INLINE_GAP).children(second);
            second.key("agent-about")
        }));
    let card = card.opacity(if s.away { 0.6 } else { 1.0 });
    let session = s.clone();
    let card = card.on_secondary_press(move |app: &mut App, press: PointerPress, _: &mut Tx| {
        open_menu(app, &session, press.x, press.y);
    });
    if !can_open(store, s) {
        return card.label(s.session.title.as_str());
    }
    let selected = store.session().is_some_and(|here| here.is(s.environment_id(), s.id()));
    let card = if selected {
        card.fill(p.selected)
    } else {
        card.hover(p.accent)
    };
    let session = s.clone();
    card.focusable(true)
        .focus_selected(selected)
        .a11y_selected(selected)
        .on_press(move |app: &mut App| app[&STORE].open_session(session.environment_id(), session.id()))
}

/// Where an agent works and on what, in one line of the card with so much room.
fn second_line(store: &Store, room: f32, row_of: &AgentRow, group: &ProjectGroup, k: &Kit, p: &Palette) -> Vec<El> {
    let (s, issues) = (&row_of.card.session, &row_of.card.issues);
    let machine = (!s.local).then(|| {
        let id = s.environment_id();
        let badge = tinted(label_of(group, id).unwrap_or(id), p.muted_foreground, k).truncate();
        (badge.measure_width(k).ceil(), badge.build(k))
    });
    let widths: Vec<f32> = issues.iter().map(|issue| tag_width(issue, k, p)).collect();
    let branch = first_branch(&s.branch);
    let folded = folded_words(row_of, p);
    let beside: f32 = folded.iter().chain(&machine).map(|(width, _)| width + INLINE_GAP).sum();
    let most = written(&format!("+{}", issues.len()), TEXT_XS);
    let line = agent_line(room - beside, INLINE_GAP, &widths, most, written(&branch, TEXT_XS));
    let on = store
        .project()
        .map_or("", |data| data.member.place.environment_id.as_str());
    let tags = issues.iter().take(line.issues);
    let tags = tags.map(|issue| issue_tag(on, issue, &s.widget(), k, p));
    let more = issues.len() - line.issues;
    let more = (more > 0).then(|| fact(&format!("+{more}"), p.muted_foreground));
    // The branch gives way first; without it the computer's name is cut where it has to be.
    let machine = machine.map(|(_, name)| if line.branch { name } else { name.shrink() });
    let words = |(_, words): (f32, El)| words;
    folded
        .into_iter()
        .map(words)
        .chain(tags)
        .chain(more.map(words))
        .chain(line.branch.then(|| attribute(&branch, p)))
        .chain(machine)
        .collect()
}

/// Whether a click has a conversation to show: one that is starting has no terminal yet.
pub(crate) fn can_open(store: &Store, s: &Session) -> bool {
    !s.is_live() || s.address.is_some() || store.has_place(&s.key())
}

/// Words of that line that are never cut, and how wide they are.
fn fact(words: &str, tone: Color) -> (f32, El) {
    (written(words, TEXT_XS), text(words).font(TEXT_XS).color(tone))
}

fn attribute(words: &str, p: &Palette) -> El {
    text(words).font(TEXT_XS).color(p.muted_foreground).truncate()
}

/// How wide the tag of an issue is.
fn tag_width(issue: &IssueInfo, k: &Kit, p: &Palette) -> f32 {
    // The kit counts the gap after what stands before the name, but not that itself.
    let tag = tinted(&format!("I-{}", issue.number), p.muted_foreground, k).leading(el());
    tag.measure_width(k).ceil() + SIZE_ICON_XS
}

/// An issue the agent works on; a click opens its page.
fn issue_tag(on: &str, issue: &IssueInfo, agent: &str, k: &Kit, p: &Palette) -> El {
    let at = IssueRef::of(on, issue);
    let name = format!("I-{}", issue.number);
    badge(status_icon(issue.status, SIZE_ICON_XS, p), &name, p.muted_foreground, k)
        .key(format!("agent-issue-{agent}-{}", issue.issue_id.as_str()))
        .label(name)
        .hover(p.accent)
        .focusable(true)
        .on_press(move |app: &mut App| app[&STORE].show_issue(&at))
}

/// Folds and unfolds the agents under one.
fn fold_button(row: &AgentRow, k: &Kit, p: &Palette) -> El {
    let (key, folded) = (row.card.session.key(), row.folded);
    let label = match folded {
        true => "Show the agents under it",
        false => "Hide the agents under it",
    };
    let name = format!("agent-fold-{}", row.card.session.widget());
    let fold = move |app: &mut App| {
        let store = &mut app[&STORE];
        let mut folds: AgentFolds = store.kept(FOLDS).unwrap_or_default();
        folds.set(&key, !folded);
        store.keep(FOLDS, folds);
    };
    let button = IconButton::from_el(chevron(!folded, p)).variant(IconButtonVariant::GhostMuted);
    button.help(label).side(SIZE_TILE_SM).on_press(fold).build(k).key(name)
}

/// What a folded agent says of those under it: how many they are, and how many of them wait for the person.
fn folded_words(row: &AgentRow, p: &Palette) -> Vec<(f32, El)> {
    if !row.folded {
        return vec![];
    }
    let under = match row.under {
        1 => "1 agent".to_string(),
        count => format!("{count} agents"),
    };
    let waiting = (row.waiting > 0).then(|| fact(&need_you(row.waiting), p.blocked));
    [fact(&under, p.muted_foreground)].into_iter().chain(waiting).collect()
}
