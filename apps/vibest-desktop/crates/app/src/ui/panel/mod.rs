//! The panel beside the conversation (herdr-app vibest-panel-tabs): its tabs and buttons, over the page that is open. The
//! row has the built-in tabs that are open, and after them the files and pull requests. In full screen the tabs stand
//! over the whole page, with one that leads back to the conversation.

pub mod agents;
pub mod changes;
pub mod files;
pub mod issues;
pub mod library;
pub mod notes;
pub mod overview;
pub mod pulls;

use std::collections::HashMap;

use gpui_kit::base::{ElementExt as _, Tab, Tabs, TestSupportExt as _};
use gpui_kit::component::menu::{ContextMenuExt as _, DropdownMenu as _, PopupMenu, PopupMenuItem};
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, AnyView, App, AppContext as _, ClickEvent, Context, Div, DragMoveEvent,
    Empty, Entity, FocusHandle, InteractiveElement, IntoElement, ParentElement, Render, StatefulInteractiveElement,
    Styled, Window, div, linear_color_stop, linear_gradient, relative,
};
use vibest_state::model::Session;
use vibest_state::panel_data::folder_unavailable;
use vibest_state::panel_state::{PanelItem, PanelState, panel_child};
use vibest_state::panel_tabs::{
    ALL_TABS, PANEL_TAB_GAP, PanelFile, PanelTab, PanelTabSize, active_panel_tab, file_name, move_tab, tab_closable,
};
use vibest_state::pulls::{PullState, github_repositories};

use super::Slot;
use super::overlay::peek;
use super::parts::{
    Reveal, TabMark, bar, card_tab, color, file_badge, file_glyph, icon, icon_button, id, menu_button, pane, tab_text,
    tip,
};
use super::shell::bar_beside_lights;
use crate::keys::CloseTab;
use crate::motion;
use crate::store::{PanelMode, Store};
use crate::style::{
    BODY, HIT_BOX, INLINE_GAP, INLINE_ICON, LIGHTS_INSET, META, TAB_HEIGHT, palette, scaled, themed, zoom,
};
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

/// Opens a session from a page: a subagent in a look over the window, which leaves the conversation on screen.
pub fn open_session(store: &Entity<Store>, session: &Session, window: &mut Window, cx: &mut App) {
    let (environment_id, session_id) = (session.environment_id(), session.id());
    match peek::OPEN.filter(|_| session.parent.is_some()) {
        Some(peek) => peek(store.clone(), environment_id, session_id, window, cx),
        None => store.update(cx, |store, cx| store.open_session(environment_id, session_id, cx)),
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

/// Why the project on screen has no folder to read; None when it has one.
fn no_folder(store: &Store) -> Option<String> {
    let place = &store.project()?.member.place;
    let none = store.project_place().is_none();
    none.then(|| folder_unavailable(&store.snapshot().state, place))
}

/// The tabs the project on screen can have: those that are built, and pull requests only with a repository on GitHub.
fn offered(store: &Store) -> Vec<PanelTab> {
    let github = store
        .project()
        .is_some_and(|data| !github_repositories(&data.member.project.project.repositories).is_empty());
    ALL_TABS
        .into_iter()
        .filter(|tab| slot(*tab).is_some() && (github || *tab != PanelTab::Prs))
        .collect()
}

/// Changes the panel of the project on screen.
fn change(store: &Entity<Store>, change: impl FnOnce(&mut PanelState), cx: &mut App) {
    store.update(cx, |store, cx| {
        if let Some(project) = store.group().map(|group| group.key.clone()) {
            store.update_panel(&project, change, cx);
        }
    });
}

pub struct Panel {
    store: Entity<Store>,
    tabs: Entity<PanelTabs>,
    /// The pages shown so far.
    pages: HashMap<PanelTab, AnyView>,
    /// Has the keyboard after a click in the panel, so that its keys are the panel's.
    focus: FocusHandle,
}

impl Panel {
    pub fn new(store: Entity<Store>, tabs: Entity<PanelTabs>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            tabs,
            pages: HashMap::new(),
            focus: cx.focus_handle(),
        }
    }

    /// The page on screen, which is made the first time.
    fn page(&mut self, window: &mut Window, cx: &mut Context<Self>) -> Option<(PanelTab, AnyView)> {
        let tab = match &self.store.read(cx).panel().active {
            PanelItem::Tab(tab) => *tab,
            file => panel_child(file),
        };
        if let Some(page) = self.pages.get(&tab) {
            return Some((tab, page.clone()));
        }
        let page = slot(tab)?(self.store.clone(), window, cx);
        self.pages.insert(tab, page.clone());
        Some((tab, page))
    }

    fn close_tab(&mut self, _: &CloseTab, window: &mut Window, cx: &mut Context<Self>) {
        change(&self.store, |panel| panel.close_item(&panel.active.clone()), cx);
        self.focus.focus(window, cx);
    }
}

impl Render for Panel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let page = self.page(window, cx).map(|(tab, page)| {
            let fade = Animation::new(motion::FAST);
            v_flex().flex_1().min_h_0().child(page).with_animation(
                id(format!("page-{}", tab.label())),
                fade,
                |page, at| page.opacity(at),
            )
        });
        pane(cx)
            .flex_1()
            .min_w_0()
            .track_focus(&self.focus)
            .on_action(cx.listener(Self::close_tab))
            .child(self.tabs.clone())
            .children(page)
    }
}

/// The bar of the panel's tabs. In full screen it stands over the conversation too.
pub struct PanelTabs {
    store: Entity<Store>,
    strip: Reveal,
    /// The tab the last drag moves.
    dragged: Option<PanelTab>,
}

impl PanelTabs {
    pub fn new(store: Entity<Store>, cx: &mut Context<Self>) -> Self {
        cx.observe(&store, |_, _, cx| cx.notify()).detach();
        Self {
            store,
            strip: Reveal::after(1),
            dragged: None,
        }
    }

    /// The dragged tab takes the place of the one the pointer is over.
    fn drag_over(&mut self, dragged: PanelTab, onto: PanelTab, cx: &mut Context<Self>) {
        self.dragged = Some(dragged);
        change(
            &self.store,
            |panel| panel.open = move_tab(&panel.open, dragged, onto),
            cx,
        );
        cx.notify();
    }

    fn tab(&self, item: PanelItem, on: bool, size: PanelTabSize, cx: &Context<Self>) -> AnyElement {
        let p = palette(cx);
        let store = self.store.read(cx);
        let Label {
            name,
            title,
            about,
            glyph,
            count,
            closable,
            preview,
        } = label(&item, size, store, p);
        let group = format!("{name}-group");
        let dragged = self.dragged.filter(|_| cx.has_active_drag());
        let close = closable && dragged.is_none();
        let slot = (!size.compact).then(|| {
            let button = close.then(|| {
                let (store, item) = (self.store.clone(), item.clone());
                let hint = match &item {
                    PanelItem::Tab(_) => "Close tab",
                    PanelItem::File(_) => "Close file",
                };
                icon_button(format!("{name}-close"), "x", hint, false, cx)
                    .absolute()
                    .left(scaled((CLOSE_SLOT - HIT_BOX) / 2.))
                    .invisible()
                    .group_hover(group.clone(), |s| s.visible())
                    .on_click(move |_, _, cx| {
                        cx.stop_propagation();
                        change(&store, |panel| panel.close_item(&item), cx);
                    })
                    .test_support()
            });
            let count = (count > 0).then(|| {
                let count = div().child(count.to_string());
                count.when(close, |count| count.group_hover(group.clone(), |s| s.invisible()))
            });
            h_flex()
                .relative()
                .flex_none()
                .min_w(scaled(CLOSE_SLOT))
                .h(scaled(HIT_BOX))
                .text_size(scaled(META))
                .text_color(color(p.dim))
                .children(count)
                .children(button)
        });
        let built_in = match &item {
            PanelItem::Tab(tab) => Some(*tab),
            PanelItem::File(_) => None,
        };
        let body = tab_body(&name, &about, size, on, p)
            .group(group)
            .when(dragged.is_some() && dragged == built_in, |body| body.opacity(0.6))
            .child(glyph)
            .when(!size.compact, |body| {
                body.child(
                    // One line high: the word wraps out of sight when the name takes the room.
                    h_flex()
                        .flex_1()
                        .min_w_0()
                        .h(scaled(HIT_BOX))
                        .line_height(scaled(HIT_BOX))
                        .gap_x(scaled(INLINE_GAP))
                        .flex_wrap()
                        .overflow_hidden()
                        .child(
                            div()
                                .max_w_full()
                                .truncate()
                                .when(preview, |title| title.italic())
                                .child(title),
                        )
                        .when(preview, |text| {
                            text.child(
                                div()
                                    .flex_none()
                                    .text_size(scaled(META))
                                    .text_color(color(p.muted))
                                    .child("Preview"),
                            )
                        }),
                )
            })
            .children(slot)
            .when_some(built_in, |body, tab| {
                body.on_drag(tab, |_, _, _, cx| cx.new(|_| Empty))
                    .on_drag_move(cx.listener(move |this, drag: &DragMoveEvent<PanelTab>, _, cx| {
                        if drag.bounds.contains(&drag.event.position) {
                            let dragged = *drag.drag(cx);
                            this.drag_over(dragged, tab, cx);
                        }
                    }))
            })
            .on_click({
                let (store, item) = (self.store.clone(), item.clone());
                move |click: &ClickEvent, _, cx| {
                    let keep = click.click_count() == 2;
                    store.update(cx, |store, cx| store.open_item(item.clone(), keep, cx));
                }
            });
        let others = others(&item, store.panel());
        let store = self.store.clone();
        tip(body, about)
            .context_menu(move |menu, _, _| tab_menu(menu, &item, closable, others, &store))
            .into_any_element()
    }
}

/// Whether tabs beside this one can be closed.
fn others(item: &PanelItem, panel: &PanelState) -> bool {
    let files = panel.files.iter().map(|file| PanelItem::File(file.clone()));
    let tabs = panel.open.iter().map(|tab| PanelItem::Tab(*tab));
    let pinned = PanelItem::Tab(PanelTab::Overview);
    files.chain(tabs).any(|each| each != *item && each != pinned)
}

fn entry(label: &'static str, glyph: &str, on_click: impl Fn(&mut App) + 'static) -> PopupMenuItem {
    PopupMenuItem::new(label)
        .icon(icon(glyph, INLINE_ICON))
        .on_click(move |_, _, cx| on_click(cx))
}

fn tab_menu(menu: PopupMenu, item: &PanelItem, closable: bool, others: bool, store: &Entity<Store>) -> PopupMenu {
    let close = {
        let (store, item) = (store.clone(), item.clone());
        entry("Close tab", "x", move |cx| {
            change(&store, |panel| panel.close_item(&item), cx);
        })
    };
    let close_others = {
        let (store, item) = (store.clone(), item.clone());
        entry("Close other tabs", "x", move |cx| {
            change(&store, |panel| panel.keep_only(item.clone()), cx);
        })
    };
    let store = store.clone();
    let hide = entry("Hide panel", "panel-right", move |cx| {
        store.update(cx, |store, cx| store.set_panel_mode(PanelMode::Hidden, cx));
    });
    menu.when(closable, |menu| menu.item(close))
        .when(others, |menu| menu.item(close_others))
        .separator()
        .item(hide)
}

/// What a tab says of its item.
struct Label {
    name: String,
    title: String,
    about: String,
    glyph: AnyElement,
    count: usize,
    closable: bool,
    /// The next file takes its place.
    preview: bool,
}

fn name(tab: PanelTab) -> String {
    format!("tab-{}", tab.label().to_lowercase())
}

fn label(item: &PanelItem, size: PanelTabSize, store: &Store, p: &Palette) -> Label {
    let panel = store.panel();
    match item {
        PanelItem::Tab(tab) => {
            let title = tab.label().to_string();
            let count = store.project().map_or(0, |project| match tab {
                PanelTab::Agents => project.agents.len(),
                PanelTab::Issues => project.open_issues,
                _ => 0,
            });
            Label {
                name: name(*tab),
                about: match count {
                    0 => title.clone(),
                    _ => format!("{title} {count}"),
                },
                title,
                glyph: icon(glyph(*tab), INLINE_ICON).into_any_element(),
                count,
                closable: tab_closable(*tab, &panel.open),
                preview: false,
            }
        }
        PanelItem::File(file) => {
            let preview = panel.preview.as_ref().is_some_and(|each| each.same(file));
            let (title, glyph) = file_mark(file, size, p);
            Label {
                name: format!("tab-file-{}:{}", file.on.as_deref().unwrap_or_default(), file.path),
                title,
                about: match preview {
                    true => format!("{} · Double-click to keep", file.path),
                    false => file.path.clone(),
                },
                glyph,
                count: 0,
                closable: true,
                preview,
            }
        }
    }
}

fn file_mark(file: &PanelFile, size: PanelTabSize, p: &Palette) -> (String, AnyElement) {
    let Some(pull) = &file.pull else {
        let glyph = match size.compact {
            true => file_glyph(&file.path, p),
            false => file_badge(&file.path, true, p),
        };
        return (file_name(&file.path).into(), glyph);
    };
    let glyph = match pull.state {
        PullState::Open => "mods/vibest-agents/pull-request.svg",
        PullState::Draft => "mods/vibest-prs/pull-request-draft.svg",
        PullState::Merged => "mods/vibest-prs/git-merge.svg",
        PullState::Closed => "mods/vibest-prs/pull-request-closed.svg",
    };
    let glyph = icon(glyph, INLINE_ICON).text_color(themed(pull.state.color(), p));
    (format!("#{}", pull.number), glyph.into_any_element())
}

fn tab_body(name: &str, about: &str, size: PanelTabSize, on: bool, p: &Palette) -> Tab {
    let (left, right) = match size.compact {
        true => (2., 2.),
        false => (6., (HIT_BOX - CLOSE_SLOT) / 2.),
    };
    tab_text(Tab::new(id(name)), on, p)
        .selected(on)
        .accessibility_label(about.to_string())
        .justify_start()
        .line_height(relative(1.5))
        .flex_none()
        .h(scaled(TAB_HEIGHT))
        .w(scaled(size.width))
        .pl(scaled(left))
        .pr(scaled(right))
        .gap(scaled(3.))
        .text_size(scaled(BODY))
        .cursor_pointer()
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
        let p = palette(cx);
        let store = self.store.read(cx);
        let (mode, panel) = (store.panel_mode(), store.panel());
        let (chat, full) = (mode == PanelMode::Chat, mode.is_full());
        let (project, title) = store
            .group()
            .map(|group| (group.key.clone(), group.full_name()))
            .unwrap_or_default();
        let offered = offered(store);
        let open: Vec<PanelTab> = panel
            .open
            .iter()
            .copied()
            .filter(|tab| *tab != PanelTab::Overview && offered.contains(tab))
            .collect();
        let closed: Vec<PanelTab> = offered.into_iter().filter(|tab| !panel.open.contains(tab)).collect();
        let shown = match &panel.active {
            PanelItem::Tab(tab) => Some(*tab),
            PanelItem::File(_) => None,
        };
        let doc = panel.visible_doc();
        let (key, selected) = match active_panel_tab(&open, &panel.files, shown, doc) {
            Some((at, key)) if !chat => (key, Some(at + usize::from(full))),
            _ => (format!("{mode:?}"), chat.then_some(0)),
        };
        self.strip
            .show(Some((format!("{project}:{key}"), selected.unwrap_or(0))));
        let count = usize::from(full) + open.len() + panel.files.len();
        let (size, strip) = self.strip.strip(count, zoom(window));
        let conversation = full.then(|| {
            let body = tab_body("tab-chat", &title, size, chat, p)
                .child(icon("terminal", INLINE_ICON))
                .when(!size.compact, |body| {
                    body.child(div().flex_initial().min_w_0().truncate().child(title.clone()))
                })
                .on_click(Store::on(&self.store, |store, cx| {
                    store.set_panel_mode(PanelMode::Chat, cx);
                }));
            tip(body, title.clone())
        });
        let tabs: Vec<AnyElement> = open
            .iter()
            .map(|tab| (PanelItem::Tab(*tab), shown == Some(*tab)))
            .chain(panel.files.iter().map(|file| {
                let on = doc.is_some_and(|doc| doc.same(file));
                (PanelItem::File(file.clone()), on)
            }))
            .map(|(item, on)| self.tab(item, on && !chat, size, cx))
            .collect();
        let overview = PanelTab::Overview;
        let on = store.shows(overview);
        let overview = card_tab(Tab::new(id(name(overview))), on, p)
            .selected(on)
            .accessibility_label(overview.label())
            .flex_none()
            .size(scaled(TAB_HEIGHT))
            .cursor_pointer()
            .child(icon(glyph(overview), INLINE_ICON))
            .on_click(Store::on(&self.store, move |store, cx| store.show_tab(overview, cx)));
        // Each button has an id of its own, or the tooltip on screen would keep the words of the other.
        let (grow, glyph_of, hint, next) = match full {
            true => (
                "panel-restore",
                "mods/vibest-panel-tabs/minimize.svg",
                "Exit full screen",
                PanelMode::Split,
            ),
            false => (
                "panel-full",
                "mods/vibest-panel-tabs/maximize.svg",
                "Enter full screen",
                PanelMode::Panel,
            ),
        };
        let grow = icon_button(grow, glyph_of, hint, false, cx)
            .on_click(Store::on(&self.store, move |store, cx| {
                store.set_panel_mode(next, cx);
            }))
            .test_support();
        let hide = icon_button("hide-panel", "panel-right", "Hide panel", false, cx)
            .on_click(Store::on(&self.store, |store, cx| {
                store.set_panel_mode(PanelMode::Hidden, cx);
            }))
            .test_support();
        let add = (!closed.is_empty()).then(|| {
            let store = self.store.clone();
            menu_button("panel-add", "plus", "Add panel tab").dropdown_menu(move |menu, _, _| {
                closed.iter().fold(menu, |menu, tab| {
                    let (store, tab) = (store.clone(), *tab);
                    menu.item(entry(tab.label(), glyph(tab), move |cx| {
                        store.update(cx, |store, cx| store.show_tab(tab, cx));
                    }))
                })
            })
        });
        let row = h_flex()
            .relative()
            .flex_1()
            .min_w_0()
            .child(
                h_flex()
                    .id("panel-tab-strip")
                    .relative()
                    .flex_1()
                    .min_w_0()
                    .h(scaled(TAB_HEIGHT))
                    .gap(scaled(PANEL_TAB_GAP))
                    .overflow_x_scroll()
                    .track_scroll(&self.strip.scroll)
                    .child(TabMark {
                        name: "panel-tab-mark",
                        project,
                        at: selected,
                        width: size.width,
                    })
                    .children(conversation)
                    .children(tabs),
            )
            .when(strip.fade_left, |row| row.child(edge_fade(false, p)))
            .when(strip.fade_right, |row| row.child(edge_fade(true, p)))
            .on_prepaint(self.strip.measure(|size| size.width, cx));
        let bar = match full {
            true => bar_beside_lights(&self.store, LIGHTS_INSET, "mods/vibest-panel-tabs/panel-left.svg", cx),
            false => bar(),
        };
        bar.overflow_hidden()
            .child(
                Tabs::new("panel-tabs")
                    .flex()
                    .items_center()
                    .flex_1()
                    .min_w_0()
                    .gap(scaled(PANEL_TAB_GAP))
                    .child(tip(overview, PanelTab::Overview.label()))
                    .child(row),
            )
            .children(add)
            .child(grow)
            .child(hide)
    }
}
