//! The panel's Overview (herdr-app vibest-agents overview-panel.ts).

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, Entity, FontWeight, Hsla, InteractiveElement, IntoElement,
    ParentElement, Render, StatefulInteractiveElement, Styled, Window, div,
};
use vibest_state::branch::short_folder;
use vibest_state::focus::{FocusItem, FocusKind, waits_for_you};
use vibest_state::model::is_disconnected;
use vibest_state::panel_data::{FocusTarget, ISSUES_NOT_LOADED, focus_card_target};
use vibest_state::panel_tabs::PanelTab;

use crate::store::{ProjectData, Store};
use crate::style::{
    BODY, CARD_INSET_X, CARD_PART_GAP, CARD_STACK_GAP, INLINE_GAP, INLINE_ICON, META, PANEL_INSET, RADIUS_SMALL,
    ROW_HEIGHT, SECTION_GAP, palette, scaled,
};
use crate::theme::Palette;
use crate::ui::Slot;
use crate::ui::parts::{card, color, icon, id, pane_text, raised, section_label, small};

const DETAIL_ROW: f32 = 28.;

pub const VIEW: Slot = Some(|store, _, cx| cx.new(|cx| Overview::new(store, cx)).into());

pub struct Overview {
    store: Entity<Store>,
}

fn focus_card(item: &FocusItem, disconnected: bool, store: &Entity<Store>, cx: &App) -> AnyElement {
    let p = palette(cx);
    let unanswerable = disconnected && item.kind == FocusKind::Attention;
    let detail = match (unanswerable, item.detail.as_str()) {
        (true, "") => "disconnected".to_string(),
        (true, detail) => format!("disconnected · {detail}"),
        (false, detail) => detail.to_string(),
    };
    let hover = color(p.hover);
    let card = card(format!("focus-{}", item.id), p)
        .gap(scaled(CARD_PART_GAP))
        .child(
            div()
                .text_size(scaled(BODY))
                .text_color(color(if unanswerable { p.dim } else { p.foreground }))
                .child(item.title.clone()),
        )
        .when(!detail.is_empty(), |el| {
            el.child(
                div()
                    .truncate()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(detail),
            )
        });
    match focus_card_target(item) {
        Some(FocusTarget::Issues) => card
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .on_click(Store::on(store, |store, cx| store.show_tab(PanelTab::Issues, cx)))
            .test_support()
            .into_any_element(),
        _ => card.into_any_element(),
    }
}

fn focus_section(
    title: &str,
    tone: Hsla,
    items: &[FocusItem],
    disconnected: bool,
    store: &Entity<Store>,
    cx: &App,
) -> impl IntoElement + use<> {
    let cards: Vec<AnyElement> = items
        .iter()
        .map(|item| focus_card(item, disconnected, store, cx))
        .collect();
    v_flex()
        .flex_none()
        .gap(scaled(CARD_STACK_GAP))
        .child(section_label(title, tone))
        .children(cards)
}

fn jump(name: &'static str, tab: PanelTab, label: String, store: &Entity<Store>, cx: &App) -> impl IntoElement + use<> {
    let p = palette(cx);
    let foreground = color(p.foreground);
    h_flex()
        .id(name)
        .h(scaled(ROW_HEIGHT))
        .text_size(scaled(META))
        .text_color(color(p.dim))
        .hover(move |s| s.text_color(foreground))
        .cursor_pointer()
        .on_click(Store::on(store, move |store, cx| store.show_tab(tab, cx)))
        .child(label)
        .test_support()
}

fn elsewhere(working: usize, open_issues: usize, store: &Entity<Store>, cx: &App) -> impl IntoElement + use<> {
    let p = palette(cx);
    let agents = (working > 0).then(|| {
        jump(
            "overview-agents",
            PanelTab::Agents,
            format!("{working} working"),
            store,
            cx,
        )
    });
    let issues = (open_issues > 0).then(|| {
        let label = match open_issues {
            1 => "1 open issue".into(),
            n => format!("{n} open issues"),
        };
        jump("overview-issues", PanelTab::Issues, label, store, cx)
    });
    let dot = (agents.is_some() && issues.is_some())
        .then(|| div().text_size(scaled(META)).text_color(color(p.dim)).child("·"));
    h_flex()
        .flex_none()
        .px(scaled(CARD_INSET_X))
        .gap(scaled(INLINE_GAP))
        .children(agents)
        .children(dot)
        .children(issues)
}

fn detail_row(name: &str, glyph: &str, value: String, detail: &str, p: &Palette) -> impl IntoElement + use<> {
    h_flex()
        .id(id(format!("context-{name}")))
        .flex_none()
        .h(scaled(DETAIL_ROW))
        .px(scaled(CARD_INSET_X - CARD_PART_GAP))
        .rounded(scaled(RADIUS_SMALL))
        .gap(scaled(INLINE_GAP))
        .child(icon(glyph, INLINE_ICON).text_color(color(p.dim)))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .truncate()
                .text_size(scaled(BODY))
                .text_color(color(p.foreground))
                .child(value),
        )
        .child(small(detail, p).flex_none())
}

/// Where the open conversation works: its machine and its folder.
fn context_section(data: &ProjectData, p: &Palette) -> impl IntoElement + use<> {
    let machine = data.member.place.label.clone();
    let root = data.member.project.project.directory.as_str();
    let glyph = if machine.is_some() { "server" } else { "monitor" };
    let worktree = if data.directory == root { "" } else { "worktree" };
    raised(v_flex(), p)
        .flex_none()
        .p(scaled(CARD_PART_GAP))
        .child(detail_row(
            "machine",
            glyph,
            machine.unwrap_or_else(|| "This machine".into()),
            "",
            p,
        ))
        .child(detail_row(
            "folder",
            "folder",
            short_folder(&data.directory, root),
            worktree,
            p,
        ))
}

impl Overview {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self { store }
    }
}

impl Render for Overview {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let Some(data) = store.project().filter(|data| !data.loading) else {
            return pane_text("Loading…", p).into_any_element();
        };
        let disconnected = is_disconnected(&store.snapshot().state, &data.member.place.environment_id);
        let focus = &data.focus;
        let section = |title: &str, tone: Hsla, items: &[FocusItem]| {
            (!items.is_empty()).then(|| focus_section(title, tone, items, disconnected, &self.store, cx))
        };
        v_flex()
            .id("overview")
            .flex_1()
            .min_h_0()
            .p(scaled(PANEL_INSET))
            .gap(scaled(SECTION_GAP))
            .overflow_y_scroll()
            .child(context_section(data, p))
            .when(data.load_failed, |page| page.child(small(ISSUES_NOT_LOADED, p)))
            .when(waits_for_you(focus.status), |page| {
                page.child(
                    div()
                        .text_size(scaled(BODY))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(color(p.foreground))
                        .child(focus.headline.clone()),
                )
            })
            .children(section("Waiting for you", color(p.blocked), &focus.needs_you))
            .children(section("Ready to review", color(p.done), &focus.to_review))
            .child(elsewhere(focus.working.len(), data.open_issues, &self.store, cx))
            .into_any_element()
    }
}
