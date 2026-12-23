//! The conversation of a project's page: the tabs of its sessions and terminals over the one on screen, or its start page.

pub mod new_menu;
pub mod split;
pub mod start;
pub mod tabs;
pub mod terminal;

use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{AnyView, AppContext as _, Context, Entity, IntoElement, ParentElement, Render, Styled, Window};

use super::panel::PanelTabs;
use super::parts::pane;
use crate::store::{PanelMode, Store};
use crate::style::{MAIN_MIN, scaled};
use tabs::Tabs;
use terminal::TerminalPane;

pub struct Workspace {
    store: Entity<Store>,
    panel_tabs: Entity<PanelTabs>,
    tabs: Entity<Tabs>,
    terminal: Entity<TerminalPane>,
    start: Option<AnyView>,
}

impl Workspace {
    pub fn new(
        store: Entity<Store>,
        panel_tabs: Entity<PanelTabs>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            tabs: cx.new(|cx| Tabs::new(store.clone(), cx)),
            terminal: cx.new(|cx| TerminalPane::new(store.clone(), window, cx)),
            start: start::VIEW.map(|view| view(store.clone(), window, cx)),
            store,
            panel_tabs,
        }
    }
}

impl Render for Workspace {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let store = self.store.read(cx);
        let mode = store.panel_mode();
        let start = self.start.clone().filter(|_| store.start().is_some());
        let shown = match start {
            Some(start) => start.into_any_element(),
            None => self.terminal.clone().into_any_element(),
        };
        pane(cx)
            .flex_1()
            .when(mode == PanelMode::Split, |el| el.flex_grow(store.main_share()))
            .min_w(scaled(MAIN_MIN))
            // The panel's tabs stand above it while they lead back to the conversation.
            .children((mode == PanelMode::Chat).then(|| self.panel_tabs.clone()))
            .child(self.tabs.clone())
            .child(shown)
    }
}
