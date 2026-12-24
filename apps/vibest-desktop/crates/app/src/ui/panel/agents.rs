//! The panel's Agents (herdr-app vibest-agents agents-panel.ts): those under the open conversation, each under the one
//! that started it.

use std::collections::HashSet;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Div, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement,
    Render, StatefulInteractiveElement, Styled, Window, div,
};
use vibest_api::types::IssueInfo;
use vibest_state::agent_tree::{AgentRow, agent_tree, finished_agents};
use vibest_state::focus::first_branch;
use vibest_state::groups::ProjectGroup;
use vibest_state::machine_links::away;
use vibest_state::model::{AgentStatus, Session, is_busy, relative_time, shown_status, status_label};
use vibest_state::panel_data::project_offline_environments;
use vibest_state::panel_tabs::PanelTab;

use super::open_session;
use crate::live::now;
use crate::model::label_of;
use crate::motion::Rows;
use crate::store::Store;
use crate::style::{
    BODY, CARD_INSET_X, CARD_PART_GAP, CARD_STACK_GAP, INLINE_GAP, INLINE_GAP_TIGHT, META, PANEL_INSET, RADIUS,
    RADIUS_SMALL, ROW_HEIGHT, TAG_HEIGHT, TAG_INSET_X, palette, scaled,
};
use crate::theme::Palette;
use crate::ui::Slot;
use crate::ui::feedback::connection_note;
use crate::ui::parts::{
    Chevron, card, color, glyph_button, harness_tile, hover_fill, id, status_icon, tone, working_mark,
};

const AGENT_TILE: f32 = 20.;
/// How much further in an agent stands than the one that started it.
const INDENT: f32 = 16.;
const TAG_ICON: f32 = 12.;

pub const VIEW: Slot = Some(|store, _, cx| cx.new(|cx| Agents::new(store, cx)).into());

pub struct Agents {
    store: Entity<Store>,
    rows: Rows<AgentRow>,
    /// The keys of the agents whose own are folded away.
    folded: HashSet<String>,
    show_finished: bool,
}

fn card_attribute(text: impl Into<String>, p: &Palette) -> Div {
    div()
        .flex_initial()
        .min_w_0()
        .truncate()
        .text_size(scaled(META))
        .text_color(color(p.dim))
        .child(text.into())
}

/// An issue the agent works on; a click shows Issues.
fn issue_tag(issue: &IssueInfo, agent: &str, store: &Entity<Store>, cx: &App) -> AnyElement {
    let p = palette(cx);
    let hover = hover_fill(p);
    h_flex()
        .id(id(format!("agent-issue-{agent}-{}", issue.issue_id.as_str())))
        .flex_none()
        .h(scaled(TAG_HEIGHT))
        .px(scaled(TAG_INSET_X))
        .gap(scaled(INLINE_GAP_TIGHT))
        .rounded(scaled(RADIUS_SMALL))
        .bg(color(p.hover))
        .text_size(scaled(META))
        .cursor_pointer()
        .hover(move |s| s.bg(hover))
        .on_click(Store::on(store, |store, cx| {
            cx.stop_propagation();
            store.show_tab(PanelTab::Issues, cx);
        }))
        .child(status_icon(issue.status, TAG_ICON, p))
        .child(format!("I-{}", issue.number))
        .test_support()
        .into_any_element()
}

/// Folds and unfolds the agents under one.
fn fold_button(row: &AgentRow, cx: &Context<Agents>) -> AnyElement {
    let key = row.card.session.key();
    let label = match row.folded {
        true => "Show the agents under it",
        false => "Hide the agents under it",
    };
    glyph_button(
        format!("agent-fold-{key}"),
        Chevron { open: !row.folded },
        label,
        false,
        cx,
    )
    .size(scaled(AGENT_TILE))
    .on_click(cx.listener(move |agents, _, _, cx| {
        cx.stop_propagation();
        if !agents.folded.remove(&key) {
            agents.folded.insert(key.clone());
        }
        cx.notify();
    }))
    .test_support()
    .into_any_element()
}

/// What a folded agent says of those under it: how many they are, and how many of them wait for the person.
fn folded_words(row: &AgentRow, cx: &App) -> Vec<Div> {
    if !row.folded {
        return vec![];
    }
    let p = palette(cx);
    let under = match row.under {
        1 => "1 agent".to_string(),
        count => format!("{count} agents"),
    };
    let mut words = vec![card_attribute(under, p).flex_none()];
    if row.waiting > 0 {
        let waiting = match row.waiting {
            1 => "1 needs you".to_string(),
            count => format!("{count} need you"),
        };
        let word = card_attribute(waiting, p).flex_none();
        words.push(word.text_color(tone(AgentStatus::Blocked, cx)));
    }
    words
}

fn agent_card(row: &AgentRow, group: &ProjectGroup, store: &Entity<Store>, cx: &Context<Agents>) -> AnyElement {
    let p = palette(cx);
    let item = &row.card;
    let s = &item.session;
    let status = shown_status(s);
    let issues: Vec<AnyElement> = item
        .issues
        .iter()
        .map(|issue| issue_tag(issue, &s.key(), store, cx))
        .collect();
    let branch = first_branch(&s.branch);
    let machine = (!s.local).then(|| {
        let id = s.environment_id();
        label_of(group, id).unwrap_or(id).to_string()
    });
    let placed = row.folded || !issues.is_empty() || !branch.is_empty() || machine.is_some();
    card(format!("agent-{}", s.key()), p)
        .text_color(color(p.muted))
        .gap(scaled(CARD_PART_GAP))
        .child(
            h_flex()
                .gap(scaled(INLINE_GAP))
                .when(row.under > 0, |line| line.child(fold_button(row, cx)))
                .child(harness_tile(&s.session.harness, AGENT_TILE, None, color(p.selected)))
                .child(
                    div()
                        .flex_initial()
                        .min_w_0()
                        .truncate()
                        .text_size(scaled(BODY))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(color(if is_busy(status) { p.foreground } else { p.muted }))
                        .child(s.session.title.clone()),
                )
                .children(item.role.clone().map(|role| card_attribute(role, p)))
                .child(div().flex_1())
                .child(
                    h_flex()
                        .flex_none()
                        .gap(scaled(INLINE_GAP_TIGHT))
                        .text_size(scaled(META))
                        .text_color(tone(status, cx))
                        .when(status == AgentStatus::Working, |word| word.child(working_mark(p)))
                        .child(status_label(status)),
                )
                .child(
                    div()
                        .flex_none()
                        .text_size(scaled(META))
                        .text_color(color(p.dim))
                        .child(relative_time(Some(s.active_at() as i64), now())),
                ),
        )
        .when(placed, |el| {
            el.child(
                h_flex()
                    .gap(scaled(INLINE_GAP))
                    .children(folded_words(row, cx))
                    .children(issues)
                    .when(!branch.is_empty(), |row| row.child(card_attribute(branch, p)))
                    .children(machine.map(|machine| {
                        div()
                            .flex_none()
                            .px(scaled(TAG_INSET_X))
                            .rounded(scaled(RADIUS_SMALL))
                            .bg(color(p.hover))
                            .text_size(scaled(META))
                            .child(machine)
                    })),
            )
        })
        .when(s.address.is_some(), |card| {
            let hover = color(p.hover);
            let (store, session) = (store.clone(), s.clone());
            card.cursor_pointer()
                .hover(move |s| s.bg(hover))
                .on_click(move |_, window, cx| open_session(&store, &session, window, cx))
        })
        .test_support()
        .into_any_element()
}

/// The last line of the panel while the client is not connected (view.ts panelNote).
fn panel_note(note: &str, p: &Palette) -> Div {
    div()
        .h(scaled(ROW_HEIGHT))
        .px(scaled(PANEL_INSET))
        .flex_none()
        .truncate()
        .text_size(scaled(META))
        .text_color(color(p.dim))
        .child(connection_note(note))
}

impl Agents {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |agents, store, cx| {
            if !store.read(cx).shows(PanelTab::Agents) {
                agents.rows = Rows::default();
            }
            cx.notify();
        })
        .detach();
        Self {
            store,
            rows: Rows::default(),
            folded: HashSet::new(),
            show_finished: false,
        }
    }

    /// The line under the list that shows and hides the finished agents.
    fn finished_line(&self, count: usize, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let hover = color(p.hover);
        h_flex()
            .id("agents-finished")
            .flex_none()
            .h(scaled(ROW_HEIGHT))
            .px(scaled(CARD_INSET_X))
            .rounded(scaled(RADIUS))
            .text_size(scaled(META))
            .text_color(color(p.muted))
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .on_click(cx.listener(|agents, _, _, cx| {
                agents.show_finished = !agents.show_finished;
                cx.notify();
            }))
            .child(match self.show_finished {
                true => "Hide finished".to_string(),
                false => format!("Show finished ({count})"),
            })
            .test_support()
            .into_any_element()
    }
}

impl Render for Agents {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let state = &store.snapshot().state;
        let agents = store.project().map_or(&[][..], |data| data.agents.as_slice());
        let finished = finished_agents(agents);
        let (cards, offline): (Vec<Div>, Vec<String>) = match store.group() {
            Some(group) => (
                self.rows
                    .follow(
                        store.session().filter(|_| state.note.is_empty()).map(Session::key),
                        agent_tree(agents, &self.folded, self.show_finished)
                            .into_iter()
                            .map(|row| (row.card.session.key(), row)),
                        cx,
                    )
                    .iter()
                    .map(|row| {
                        let card = agent_card(&row.item, group, &self.store, cx);
                        let place = div().pl(scaled(row.item.depth as f32 * INDENT)).child(card);
                        row.draw(CARD_STACK_GAP, place.into_any_element(), window, cx)
                    })
                    .collect(),
                project_offline_environments(group, &state.environments)
                    .into_iter()
                    .filter_map(|environment| away(&state.environments, environment))
                    .collect(),
            ),
            None => (vec![], vec![]),
        };
        let list = v_flex()
            .id("agents-list")
            .flex_1()
            .min_h_0()
            .p(scaled(PANEL_INSET))
            .gap(scaled(CARD_STACK_GAP))
            .overflow_y_scroll()
            .when(cards.is_empty() && finished == 0, |el| {
                el.child(
                    div()
                        .text_size(scaled(BODY))
                        .text_color(color(p.muted))
                        .child("No agents under this conversation."),
                )
            })
            .children(cards)
            .when(finished > 0, |el| el.child(self.finished_line(finished, cx)))
            .children(offline.into_iter().map(|note| {
                div()
                    .px(scaled(CARD_INSET_X))
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .truncate()
                    .child(note)
            }));
        v_flex()
            .flex_1()
            .min_h_0()
            .child(list)
            .when(!state.note.is_empty(), |el| el.child(panel_note(&state.note, p)))
    }
}
