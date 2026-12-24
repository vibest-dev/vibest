//! The line over each pane of a split tab: what runs there, its folder and branch, and what can be done with the pane. A
//! drag on it moves the pane.

use std::collections::HashMap;
use std::time::Duration;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::h_flex;
use gpui_kit::component::menu::{ContextMenuExt as _, DropdownMenu as _};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, ClickEvent, Context, CursorStyle, Empty, Entity, InteractiveElement, IntoElement,
    MouseButton, ParentElement, StatefulInteractiveElement, Styled, Task, div,
};
use vibest_state::branch::short_folder;
use vibest_state::groups::ProjectGroup;
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{Side, SplitLayout, environment_of};

use super::split::DraggedPane;
use super::tabs::app_of;
use super::{new_menu, tab_menu};
use crate::icons::Tile;
use crate::store::{Beside, Store};
use crate::style::{
    CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS_SMALL, ROW_HEIGHT, palette, scaled,
};
use crate::terminals;
use crate::ui::parts::{color, icon_button, id, menu_button, status_word, tip};

const REFRESH: Duration = Duration::from_secs(10);

/// A folder, and its machine as herdr-core knows it.
type Folder = (String, Option<String>);

/// The branches of the folders that the panes on screen are in.
pub struct Branches {
    store: Entity<Store>,
    shown: Vec<Folder>,
    known: HashMap<Folder, String>,
    reading: Option<Task<()>>,
}

impl Branches {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |this, _, cx| this.follow(cx)).detach();
        let mut branches = Self {
            store,
            shown: vec![],
            known: HashMap::new(),
            reading: None,
        };
        branches.follow(cx);
        branches
    }

    /// Asks git every few seconds while the split tab is on screen, and at once about another folder.
    fn follow(&mut self, cx: &mut Context<Self>) {
        let store = self.store.read(cx);
        let layout = store
            .shown_layout()
            .filter(|layout| layout.is_split() && store.visible());
        let panes = layout.iter().flat_map(SplitLayout::shown);
        let mut shown: Vec<Folder> = panes
            .filter_map(|(pane, _)| terminals::folder_of(pane, store))
            .collect();
        shown.sort();
        shown.dedup();
        if self.shown == shown {
            return;
        }
        self.shown = shown.clone();
        let exec = store.exec().clone();
        self.reading = Some(cx.spawn(async move |this, cx| {
            while !shown.is_empty() {
                for folder in &shown {
                    let (path, on) = folder;
                    let branch = exec.git(on.as_deref(), path, &["branch", "--show-current"]).await;
                    let branch = branch.unwrap_or_default().trim().to_string();
                    let told = this.update(cx, |this, cx| {
                        if this.known.get(folder) != Some(&branch) {
                            this.known.insert(folder.clone(), branch);
                            cx.notify();
                        }
                    });
                    if told.is_err() {
                        return;
                    }
                }
                cx.background_executor().timer(REFRESH).await;
            }
        }));
    }

    /// The branch of a folder; None until git named one.
    fn of(&self, folder: &Folder) -> Option<&str> {
        self.known
            .get(folder)
            .map(String::as_str)
            .filter(|branch| !branch.is_empty())
    }
}

/// The pane a line is over, and what it is drawn from.
pub struct Head<'a> {
    pub store: &'a Entity<Store>,
    pub branches: &'a Branches,
    pub group: &'a ProjectGroup,
    pub tab: &'a TabEntry,
    pub layout: &'a SplitLayout,
    pub pane: &'a str,
    /// It is dragged now.
    pub held: bool,
}

/// The name of the elements that show while the pointer is over a pane.
pub fn hover_group(pane: &str) -> String {
    format!("pane-{pane}")
}

impl Head<'_> {
    pub fn draw(&self, cx: &App) -> AnyElement {
        let p = palette(cx);
        let (store, pane) = (self.store.read(cx), self.pane);
        let zoomed = self.layout.zoomed().is_some();
        let app = Tile {
            app: app_of(store, self.group, pane),
            size: INLINE_ICON,
            badge: None,
            ring: color(p.background),
        };
        let name = div()
            .id(id(format!("pane-name-{pane}")))
            .flex_initial()
            .min_w_0()
            .truncate()
            .text_color(color(p.muted))
            .child(store.pane_title(self.layout, pane).to_string())
            .test_support();
        let ended = store
            .has_ended(pane)
            .then(|| div().flex_none().text_color(color(p.dim)).child("Ended"));
        let menu = tab_menu::of_split(self.store, &self.group.key, self.tab, pane);
        let (renamed, own) = (self.store.clone(), pane.to_string());
        h_flex()
            .id(id(format!("pane-head-{pane}")))
            .relative()
            .flex_none()
            .w_full()
            .min_w_0()
            .h(scaled(ROW_HEIGHT))
            .pl(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP))
            .text_size(scaled(META))
            .when(self.held, |head| head.opacity(0.6))
            .child(app)
            .child(name)
            .children(zoomed.then(|| self.zoom_chip(cx)))
            .child(self.place(cx))
            .children(store.status_of(pane).and_then(|status| status_word(status, cx)))
            .children(ended)
            .child(self.buttons(zoomed, cx))
            .when(!zoomed, |head| {
                head.cursor(if self.held {
                    CursorStyle::ClosedHand
                } else {
                    CursorStyle::OpenHand
                })
                .on_drag(DraggedPane(pane.to_string()), |_, _, _, cx| cx.new(|_| Empty))
            })
            // The keyboard stays with the terminal.
            .on_mouse_down(MouseButton::Left, |_, window, _| window.prevent_default())
            .on_click(move |event: &ClickEvent, window, cx| {
                if event.click_count() == 2 {
                    terminals::rename_pane(&renamed, Some(&own), window, cx);
                }
            })
            .test_support()
            .context_menu(menu)
            .into_any_element()
    }

    /// Says that the other panes are behind this one. A click shows them again.
    fn zoom_chip(&self, cx: &App) -> AnyElement {
        let p = palette(cx);
        let (store, pane) = (self.store.clone(), self.pane.to_string());
        let hover = color(p.selected);
        let chip = div()
            .id("pane-zoomed")
            .flex_none()
            .px(scaled(INLINE_GAP_TIGHT))
            .rounded(scaled(RADIUS_SMALL))
            .bg(color(p.hover))
            .text_color(color(p.muted))
            .cursor_pointer()
            .hover(move |s| s.bg(hover))
            .child(format!("Zoomed · {} panes", self.layout.panes().len()))
            .on_click(move |_, _, cx| tab_menu::zoom(&store, &pane, cx));
        tip(chip, "Show all panes").test_support().into_any_element()
    }

    /// The folder and its branch. The pointer over them tells the whole path.
    fn place(&self, cx: &App) -> AnyElement {
        let place = div()
            .id(id(format!("pane-place-{}", self.pane)))
            .flex_1()
            .min_w_0()
            .truncate()
            .text_color(color(palette(cx).dim));
        let Some(folder) = terminals::folder_of(self.pane, self.store.read(cx)) else {
            return place.into_any_element();
        };
        let mut members = self.group.members.iter();
        let member = members.find(|member| Some(member.place.environment_id.as_str()) == environment_of(self.pane));
        let root = member.map_or("", |member| member.project.project.directory.as_str());
        let short = short_folder(&folder.0, root);
        let text = match self.branches.of(&folder) {
            Some(branch) => format!("{short} · {branch}"),
            None => short,
        };
        tip(place, folder.0).child(text).test_support().into_any_element()
    }

    /// They stay on the pane with the keyboard, and show under the pointer on another one.
    fn buttons(&self, zoomed: bool, cx: &App) -> AnyElement {
        let (store, pane) = (self.store, self.pane);
        let focused = self.layout.focused() == pane;
        let split = |glyph: &'static str, label: &'static str, side: Side| {
            let to = Beside {
                project: self.group.key.clone(),
                tab: self.tab.key(),
                pane: pane.into(),
                side,
            };
            menu_button(format!("pane-{glyph}-{pane}"), glyph, label).dropdown_menu(new_menu::fill(
                store,
                &self.group.key,
                Some(to),
            ))
        };
        let (glyph, label) = if zoomed {
            ("unzoom", "Show all panes")
        } else {
            ("zoom", "Zoom pane")
        };
        let zoom = icon_button(format!("pane-zoom-{pane}"), glyph, label, false, cx).on_click({
            let (store, pane) = (store.clone(), pane.to_string());
            move |_, _, cx| tab_menu::zoom(&store, &pane, cx)
        });
        let close = tab_menu::can_close(self.tab, pane).then(|| {
            let (store, own) = (store.clone(), pane.to_string());
            icon_button(format!("pane-close-{pane}"), "x", "Close pane", false, cx)
                .on_click(move |_, window, cx| terminals::close_pane(&store, Some(&own), window, cx))
                .test_support()
        });
        h_flex()
            .flex_none()
            .when(!focused, |row| {
                // Then they lie over the end of the line, which has all its room for the name until then.
                row.absolute()
                    .top_0()
                    .bottom_0()
                    .right_0()
                    .bg(color(palette(cx).background))
                    .invisible()
                    .group_hover(hover_group(pane), |s| s.visible())
            })
            .child(split("split-right", "Split right", Side::Right))
            .child(split("split-down", "Split down", Side::Down))
            .child(zoom.test_support())
            .children(close)
            .into_any_element()
    }
}
