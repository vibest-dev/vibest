//! The panel's Agents (herdr-app vibest-agents agents-panel.ts): those under the open conversation.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::menu::ContextMenuExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Div, Entity, FontWeight, InteractiveElement, IntoElement, ParentElement,
    Render, StatefulInteractiveElement, Styled, Window, div,
};
use vibest_api::types::IssueInfo;
use vibest_state::focus::{AgentCard, first_branch};
use vibest_state::groups::ProjectGroup;
use vibest_state::machine_links::away;
use vibest_state::model::{AgentStatus, Session, is_busy, relative_time, shown_status, status_label};
use vibest_state::panel_data::project_offline_environments;
use vibest_state::panel_tabs::PanelTab;

use super::open_session;
use crate::live::now;
use crate::model::label_of;
use crate::motion::Rows;
use crate::store::{Store, pane_of};
use crate::style::{
    BODY, CARD_INSET_X, CARD_PART_GAP, CARD_STACK_GAP, INLINE_GAP, INLINE_GAP_TIGHT, META, PANEL_INSET, RADIUS_SMALL,
    ROW_HEIGHT, TAG_HEIGHT, TAG_INSET_X, palette, scaled,
};
use crate::theme::Palette;
use crate::ui::Slot;
use crate::ui::feedback::connection_note;
use crate::ui::parts::{card, color, harness_tile, hover_fill, icon, id, status_icon, tone, working_mark};
use crate::ui::workspace::tab_menu;

const AGENT_TILE: f32 = 20.;
const TAG_ICON: f32 = 12.;

pub const VIEW: Slot = Some(|store, _, cx| cx.new(|cx| Agents::new(store, cx)).into());

pub struct Agents {
    store: Entity<Store>,
    rows: Rows<AgentCard>,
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

fn is_pinned(store: &Store, item: &AgentCard) -> bool {
    store.pinned(&pane_of(&item.session)) == Some(true)
}

fn agent_card(item: &AgentCard, group: &ProjectGroup, store: &Entity<Store>, cx: &App) -> AnyElement {
    let p = palette(cx);
    let s = &item.session;
    let status = shown_status(s);
    let pinned = is_pinned(store.read(cx), item);
    let issues: Vec<AnyElement> = item
        .issues
        .iter()
        .map(|issue| issue_tag(issue, &s.key(), store, cx))
        .collect();
    let branch = first_branch(&s.branch);
    let from = item.started_by.as_ref().map(|from| format!("from {from}"));
    let machine = (!s.local).then(|| {
        let id = s.environment_id();
        label_of(group, id).unwrap_or(id).to_string()
    });
    let placed = !issues.is_empty() || !branch.is_empty() || from.is_some() || machine.is_some();
    card(format!("agent-{}", s.key()), p)
        .text_color(color(p.muted))
        .gap(scaled(CARD_PART_GAP))
        .child(
            h_flex()
                .gap(scaled(INLINE_GAP))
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
                .children(pinned.then(|| icon("pin", TAG_ICON).text_color(color(p.dim))))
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
                    .children(issues)
                    .when(!branch.is_empty(), |row| row.child(card_attribute(branch, p)))
                    .children(from.map(|from| card_attribute(from, p)))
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
        .context_menu(tab_menu::of_agent(store, &group.key, s))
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
        }
    }
}

impl Render for Agents {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let state = &store.snapshot().state;
        let (cards, offline): (Vec<Div>, Vec<String>) = match store.group().zip(store.project()) {
            Some((group, data)) => {
                let mut agents: Vec<&AgentCard> = data.agents.iter().collect();
                agents.sort_by_key(|item| !is_pinned(store, item));
                (
                    self.rows
                        .follow(
                            store.session().filter(|_| state.note.is_empty()).map(Session::key),
                            agents.into_iter().map(|item| (item.session.key(), item.clone())),
                            cx,
                        )
                        .iter()
                        .map(|row| {
                            let card = agent_card(&row.item, group, &self.store, cx);
                            row.draw(CARD_STACK_GAP, card, window, cx)
                        })
                        .collect(),
                    project_offline_environments(group, &state.environments)
                        .into_iter()
                        .filter_map(|environment| away(&state.environments, environment))
                        .collect(),
                )
            }
            None => (vec![], vec![]),
        };
        let list = v_flex()
            .id("agents-list")
            .flex_1()
            .min_h_0()
            .p(scaled(PANEL_INSET))
            .gap(scaled(CARD_STACK_GAP))
            .overflow_y_scroll()
            .when(cards.is_empty(), |el| {
                el.child(
                    div()
                        .text_size(scaled(BODY))
                        .text_color(color(p.muted))
                        .child("No agents under this conversation."),
                )
            })
            .children(cards)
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
