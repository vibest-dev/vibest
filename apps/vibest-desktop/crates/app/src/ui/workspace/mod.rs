//! The conversation of a project's page: the tabs of its sessions and terminals over the one on screen, or its start page.

pub mod new_menu;
pub mod split;
pub mod start;
mod tab_menu;
pub mod tabs;
pub mod terminal;

use gpui_kit::{AppContext as _, Context, Entity, IntoElement, ParentElement, Render, Styled, Window, div};

use super::panel::PanelTabs;
use super::parts::{empty_state, pane};
use crate::store::{PanelMode, Store};
use start::StartPage;
use tabs::Tabs;
use terminal::TerminalPane;

pub struct Workspace {
    store: Entity<Store>,
    panel_tabs: Entity<PanelTabs>,
    tabs: Entity<Tabs>,
    terminal: Entity<TerminalPane>,
    start: Entity<StartPage>,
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
            start: cx.new(|cx| StartPage::new(store.clone(), window, cx)),
            store,
            panel_tabs,
        }
    }
}

impl Render for Workspace {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let store = self.store.read(cx);
        let mode = store.panel_mode();
        let shown = if store.start().is_some() {
            self.start.clone().into_any_element()
        } else if store.tab().is_some() {
            self.terminal.clone().into_any_element()
        } else {
            let start = "The plus button above opens an agent or a terminal.";
            div()
                .flex_1()
                .min_h_0()
                .child(empty_state("No conversation is running", start, cx))
                .into_any_element()
        };
        pane(cx)
            .flex_1()
            .min_w_0()
            // The panel's tabs stand above it while they lead back to the conversation.
            .children((mode == PanelMode::Chat).then(|| self.panel_tabs.clone()))
            .child(self.tabs.clone())
            .child(shown)
    }
}
