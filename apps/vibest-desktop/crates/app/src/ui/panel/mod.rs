//! The panel beside the conversation (herdr-app vibest-panel-tabs): its tabs and buttons, over the page that is open. In
//! full screen the tabs stand over the whole page, with one that leads back to the conversation.

pub mod agents;
pub mod changes;
pub mod files;
pub mod issues;
pub mod library;
pub mod notes;
pub mod overview;
pub mod pulls;

use std::collections::HashMap;

use gpui_kit::base::{ElementExt as _, TestSupportExt as _};
use gpui_kit::component::h_flex;
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, AnyView, App, Context, Div, Entity, InteractiveElement, IntoElement, ParentElement, Render, Stateful,
    StatefulInteractiveElement, Styled, Window, div, linear_color_stop, linear_gradient,
};
use vibest_state::panel_state::{PanelItem, panel_child};
use vibest_state::panel_tabs::{PANEL_TAB_GAP, PanelTab, PanelTabSize};

use super::Slot;
use super::parts::{Reveal, bar, card_tab, color, icon, icon_button, id, pane, tip};
use super::shell::bar_beside_lights;
use crate::store::{PanelMode, Store};
use crate::style::{BODY, HIT_BOX, INLINE_ICON, LIGHTS_INSET, META, PANEL_MIN, TAB_HEIGHT, palette, scaled, zoom};
use crate::theme::Palette;

const CLOSE_SLOT: f32 = 16.;
const FADE: f32 = 12.;

/// The page of a tab. A file and a pull request are shown by the page of their kind.
pub fn slot(tab: PanelTab) -> Slot {
    match tab {
        PanelTab::Overview => overview::VIEW,
        PanelTab::Agents => agents::VIEW,
        PanelTab::Issues => issues::VIEW,
        PanelTab::Notes => notes::VIEW,
        PanelTab::Library => library::VIEW,
        PanelTab::Files => files::VIEW,
        PanelTab::Changes => changes::VIEW,
        PanelTab::Prs => pulls::VIEW,
    }
}

fn glyph(tab: PanelTab) -> &'static str {
    match tab {
        PanelTab::Overview => "mods/vibest-panel-tabs/overview.svg",
        PanelTab::Agents => "layers",
        PanelTab::Issues => "circle-check",
        PanelTab::Notes => "file-text",
        PanelTab::Library => "files",
        PanelTab::Files => "folder",
        PanelTab::Changes => "git-compare",
        PanelTab::Prs => "mods/vibest-agents/pull-request.svg",
    }
}

pub struct Panel {
    store: Entity<Store>,
    tabs: Entity<PanelTabs>,
    /// The pages shown so far.
    pages: HashMap<PanelTab, AnyView>,
}

impl Panel {
    pub fn new(store: Entity<Store>, tabs: Entity<PanelTabs>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            tabs,
            pages: HashMap::new(),
        }
    }

    /// The page on screen, which is made the first time.
    fn page(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyView> {
        let tab = match &self.store.read(cx).panel().active {
            PanelItem::Tab(tab) => *tab,
            file => panel_child(file),
        };
        if let Some(page) = self.pages.get(&tab) {
            return Some(page.clone());
        }
        let page = slot(tab)?(self.store.clone(), window, cx);
        self.pages.insert(tab, page.clone());
        Some(page)
    }
}

impl Render for Panel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let page = self.page(window, cx);
        let store = self.store.read(cx);
        pane(cx)
            .flex_1()
            .when(store.panel_mode() == PanelMode::Split, |el| {
                el.flex_grow(1. - store.main_share()).min_w(scaled(PANEL_MIN))
            })
            .child(self.tabs.clone())
            .children(page)
    }
}

/// The bar of the panel's tabs. In full screen it stands over the conversation too.
pub struct PanelTabs {
    store: Entity<Store>,
    strip: Reveal,
}

impl PanelTabs {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            strip: Reveal::default(),
        }
    }

    /// The tabs of the row, which has all but Overview.
    fn row(&self, cx: &App) -> Vec<PanelTab> {
        let open = self.store.read(cx).panel().open.iter().copied();
        open.filter(|tab| *tab != PanelTab::Overview && slot(*tab).is_some())
            .collect()
    }

    /// The selected tab of the row, to keep in view. In full screen the conversation comes first.
    fn selected(&self, row: &[PanelTab], cx: &App) -> Option<(String, usize)> {
        let store = self.store.read(cx);
        let mode = store.panel_mode();
        let first = usize::from(mode.is_full());
        let active = match &store.panel().active {
            PanelItem::Tab(tab) => row.iter().position(|open| open == tab),
            PanelItem::File(_) => None,
        };
        let at = match mode {
            PanelMode::Chat => 0,
            _ => active.map_or(0, |at| first + at),
        };
        Some((format!("{}:{mode:?}", store.group()?.key), at))
    }

    fn tab(&self, tab: PanelTab, size: PanelTabSize, cx: &App) -> AnyElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let count = store.project().map_or(0, |project| match tab {
            PanelTab::Agents => project.agents.len(),
            PanelTab::Issues => project.open_issues,
            _ => 0,
        });
        let label = tab.label();
        let about = match count {
            0 => label.to_string(),
            n => format!("{label} {n}"),
        };
        let body = tab_body(name(tab), glyph(tab), size, store.shows(tab), p)
            .child(div().flex_1().min_w_0().truncate().child(label))
            .when(!size.compact, |el| {
                el.child(
                    h_flex()
                        .flex_none()
                        .min_w(scaled(CLOSE_SLOT))
                        .h(scaled(HIT_BOX))
                        .text_size(scaled(META))
                        .text_color(color(p.dim))
                        .when(count > 0, |slot| slot.child(count.to_string())),
                )
            })
            .on_click(Store::on(&self.store, move |store, cx| store.show_tab(tab, cx)));
        tip(body, about).test_support().into_any_element()
    }
}

fn name(tab: PanelTab) -> String {
    format!("tab-{}", tab.label().to_lowercase())
}

fn tab_body(name: String, glyph: &str, size: PanelTabSize, on: bool, p: &Palette) -> Stateful<Div> {
    card_tab(h_flex().id(id(name)), on, p)
        .flex_none()
        .h(scaled(TAB_HEIGHT))
        .w(scaled(size.width))
        .pl(scaled(if size.compact { 2. } else { 6. }))
        .pr(scaled(if size.compact { 2. } else { (HIT_BOX - CLOSE_SLOT) / 2. }))
        .gap(scaled(3.))
        .text_size(scaled(BODY))
        .cursor_pointer()
        .child(icon(glyph, INLINE_ICON))
}

/// Shows that the row goes on at this edge: dim, from clear to a third.
fn edge_fade(right: bool, p: &Palette) -> Div {
    let dim = color(p.dim);
    div()
        .absolute()
        .top_0()
        .h_full()
        .w(scaled(FADE))
        .when(right, |el| el.right_0())
        .when(!right, |el| el.left_0())
        .bg(linear_gradient(
            if right { 90. } else { 270. },
            linear_color_stop(dim.alpha(0.), 0.),
            linear_color_stop(dim.alpha(85. / 255.), 1.),
        ))
}

impl Render for PanelTabs {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let row = self.row(cx);
        let selected = self.selected(&row, cx);
        self.strip.show(selected);
        let p = palette(cx);
        let store = self.store.read(cx);
        let mode = store.panel_mode();
        let full = mode.is_full();
        let (size, strip) = self.strip.strip(row.len() + usize::from(full), zoom(window));
        let overview = PanelTab::Overview;
        let overview = card_tab(h_flex().id(id(name(overview))), store.shows(overview), p)
            .flex_none()
            .size(scaled(TAB_HEIGHT))
            .justify_center()
            .cursor_pointer()
            .child(icon(glyph(overview), INLINE_ICON))
            .on_click(Store::on(&self.store, move |store, cx| store.show_tab(overview, cx)));
        let conversation = store.group().filter(|_| full).map(|group| {
            let body = tab_body("tab-chat".into(), "terminal", size, mode == PanelMode::Chat, p)
                .child(div().flex_initial().min_w_0().truncate().child(group.label.clone()))
                .on_click(Store::on(&self.store, |store, cx| {
                    store.set_panel_mode(PanelMode::Chat, cx);
                }));
            tip(body, group.label.clone()).test_support()
        });
        let tabs: Vec<AnyElement> = row.iter().map(|tab| self.tab(*tab, size, cx)).collect();
        let (grow, label, next) = match full {
            true => (
                "mods/vibest-panel-tabs/minimize.svg",
                "Exit full screen",
                PanelMode::Split,
            ),
            false => (
                "mods/vibest-panel-tabs/maximize.svg",
                "Enter full screen",
                PanelMode::Panel,
            ),
        };
        let grow = icon_button("panel-full", grow, label, false, cx)
            .on_click(Store::on(&self.store, move |store, cx| {
                store.set_panel_mode(next, cx);
            }))
            .test_support();
        let hide = icon_button("hide-panel", "panel-right", "Hide panel", false, cx)
            .on_click(Store::on(&self.store, |store, cx| {
                store.set_panel_mode(PanelMode::Hidden, cx);
            }))
            .test_support();
        let bar = match full {
            true => bar_beside_lights(&self.store, LIGHTS_INSET, "mods/vibest-panel-tabs/panel-left.svg", cx),
            false => bar(),
        };
        bar.overflow_hidden()
            .child(tip(overview, PanelTab::Overview.label()).test_support())
            .child(
                h_flex()
                    .relative()
                    .flex_1()
                    .min_w_0()
                    .child(
                        h_flex()
                            .id("panel-tab-strip")
                            .flex_1()
                            .min_w_0()
                            .h(scaled(TAB_HEIGHT))
                            .gap(scaled(PANEL_TAB_GAP))
                            .overflow_x_scroll()
                            .track_scroll(&self.strip.scroll)
                            .children(conversation)
                            .children(tabs),
                    )
                    .when(strip.fade_left, |row| row.child(edge_fade(false, p)))
                    .when(strip.fade_right, |row| row.child(edge_fade(true, p)))
                    .on_prepaint(self.strip.measure(|size| size.width, cx)),
            )
            .child(grow)
            .child(hide)
    }
}
