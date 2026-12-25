//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/mod.rs at a93791f83; changed: Rune's elements, the
//! page is asked for by the window, and a tab is moved by how far it is dragged.
//!
//! The panel beside the conversation: its tabs and buttons, over the page that is open. The row has the built-in tabs
//! that are open, and after them the files and pull requests. In full screen the tabs stand over the whole page, with
//! one that leads back to the conversation.

use rune::{Cx, Drag, El, Icon, Phase, PointerPress, Span, Transition, Tx, col, icon, rich, row, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuItem, MenuState};
use vibest_client::store::{PanelMode, STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::panel_state::{PanelItem, PanelState, panel_child};
use vibest_state::panel_tabs::{
    ALL_TABS, PANEL_TAB_GAP, PanelFile, PanelTab, PanelTabSize, file_name, move_tab, panel_tab_size, tab_closable,
};
use vibest_state::pulls::PullState;
use vibest_ui::icons;
use vibest_ui::parts::{file_badge, file_glyph, icon_button, raised, tab_mark, themed};
use vibest_ui::style::{BODY, HIT_BOX, INLINE_GAP, INLINE_ICON, META, RADIUS, TAB_HEIGHT};
use vibest_ui::tab_row::{Unseen, scrolls, short_tabs};
use vibest_ui::theme::Palette;

use crate::{agents, change_panel, issues, notes, overview};

const CLOSE_SLOT: f32 = 16.0;
/// A narrower tab has no room for its name.
const NAMED: f32 = 72.0;
const STRIP: &str = "panel-tab-strip";
/// The place of the row, with what its tabs leave free.
const ROOM: &str = "panel-tab-room";
const ADD: &str = "panel-add";
/// The tab that leads back to the conversation from full screen.
const CHAT: &str = "tab-chat";

/// What the open menu is of.
#[derive(Clone, Debug, PartialEq)]
enum MenuOf {
    Add,
    /// The tabs that are out of sight before and after what shows of the row.
    Before,
    After,
    /// A right-click on a tab.
    Tab(PanelItem, f32, f32),
}

#[derive(Default)]
pub(crate) struct Tabs {
    menu: MenuState,
    menu_of: Option<MenuOf>,
    /// The tab that a drag moves.
    dragged: Option<PanelTab>,
}

pub(crate) static TABS: Slot<Tabs> = Slot::new();
pub(crate) static UNSEEN: Slot<Unseen> = Slot::new();
/// The project and the tab that were last brought into view.
pub(crate) static SHOWN: Slot<(String, String)> = Slot::new();

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let project = store.group().map(|group| group.key.as_str()).unwrap_or_default();
    let tab = chosen(store);
    let is_new = app[&SHOWN].0 != project || app[&SHOWN].1 != tab;
    if is_new {
        tx.scroll_into_view_in(STRIP, tab.as_str());
        app[&SHOWN] = (project.to_string(), tab);
    }
    is_new
}

/// The page of the tab that is open. None for a page of another feature, which the window knows.
pub fn page(app: &App, cx: &mut Cx<App>) -> Option<El> {
    let tab = match &app[&STORE].panel().active {
        PanelItem::Tab(tab) => *tab,
        file => panel_child(file),
    };
    let page = match tab {
        PanelTab::Overview => overview::view(app, cx),
        PanelTab::Agents => agents::view(app, cx),
        PanelTab::Issues => issues::view(app, cx),
        PanelTab::Notes => notes::view(app, cx),
        PanelTab::Library | PanelTab::Files | PanelTab::Changes | PanelTab::Prs => return None,
    };
    let page = col().w_full().grow(1.0).shrink().min_h(0.0).child(page);
    // Another page is there at once.
    let page = page.mount_whole().transition(Transition::none());
    Some(page.key(format!("page-{}", tab.label())))
}

/// Puts the panel's tabs and buttons into a bar. In full screen it stands over the conversation too.
pub fn tabs(app: &App, cx: &mut Cx<App>, bar: El) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (mode, panel) = (store.panel_mode(), store.panel());
    let (is_chat, is_full) = (mode == PanelMode::Chat, mode.is_full());
    // Until the row was drawn once its tabs are as wide as they get.
    let room = cx.layout_size(ROOM).map_or(f32::INFINITY, |[room, _]| room);
    let tabs = items(store);
    let count = tabs.len() + usize::from(is_full);
    let (width, wide) = short_tabs(room, count, panel_tab_size(f32::INFINITY).width);
    let size = PanelTabSize {
        width,
        compact: width < NAMED,
    };
    let conversation = is_full.then(|| {
        let title = store.group().map(|group| group.full_name()).unwrap_or_default();
        let name = ink(text(title.as_str()).font(BODY).truncate(), is_chat, &p);
        tab(CHAT, &title, size, is_chat, &p)
            .child(ink(icon(&icons::TERMINAL, INLINE_ICON), is_chat, &p))
            .children((!size.compact).then_some(name))
            .on_press(|app: &mut App| app[&STORE].set_panel_mode(PanelMode::Chat))
    });
    let selected = match is_chat {
        true => Some(0),
        false => tabs.iter().position(|item| is_shown(item, panel)),
    };
    let mark = selected.map(|at| {
        let at = if is_full && !is_chat { at + 1 } else { at };
        let project = store.group().map(|group| group.key.as_str()).unwrap_or_default();
        // Tabs of another width have their mark in place at once.
        let name = format!("panel-tab-mark-{project}-{}", size.width);
        tab_mark(at, size.width + PANEL_TAB_GAP, size.width, &p).key(name)
    });
    let tabs = tabs.into_iter().enumerate();
    let tabs = tabs.map(|(at, item)| item_tab(app, item, at, size, !is_chat, &k, &p));
    let overview = square_tab(PanelTab::Overview, store.shows(PanelTab::Overview), &p);
    let strip = row()
        .role("tablist")
        .label("Panel tabs")
        .focus_group()
        .no_focus_follows()
        .w(wide)
        .shrink()
        .min_w(0.0)
        .h(TAB_HEIGHT)
        .gap(PANEL_TAB_GAP)
        .children(mark)
        .children(conversation)
        .children(tabs);
    let stride = size.width + PANEL_TAB_GAP;
    let strip = scrolls(strip, STRIP, &UNSEEN, count, stride, Some(chosen(store)));
    let [before, after] = app[&UNSEEN].buttons("panel-tabs", &k);
    let before = before.map(|button| opens(app, MenuOf::Before, button, &k));
    let after = after.map(|button| opens(app, MenuOf::After, button, &k));
    let (name, glyph, hint, next) = match is_full {
        true => ("panel-restore", &icons::MINIMIZE, "Exit full screen", PanelMode::Split),
        false => ("panel-full", &icons::MAXIMIZE, "Enter full screen", PanelMode::Panel),
    };
    let grow = icon_button(glyph, hint, false).on_press(move |app: &mut App| app[&STORE].set_panel_mode(next));
    let hide = icon_button(&icons::PANEL_RIGHT, "Hide panel", false)
        .on_press(|app: &mut App| app[&STORE].set_panel_mode(PanelMode::Hidden));
    let add = closed(store).next().map(|_| {
        let button = icon_button(&icons::PLUS, "Add panel tab", false).build(&k);
        opens(app, MenuOf::Add, button.key("panel-add-button"), &k)
    });
    bar.child(overview)
        .children(before)
        .child(row().key(ROOM).grow(1.0).shrink().min_w(0.0).child(strip))
        .children(after)
        .children(add)
        .child(grow.build(&k).key(name))
        .child(hide.build(&k).key("hide-panel"))
}

/// A menu and the button that opens it have the same name.
fn menu(of: &MenuOf) -> Menu {
    match of {
        MenuOf::Add => Menu::new(ADD),
        MenuOf::Before => Menu::new("panel-tabs-before-menu"),
        MenuOf::After => Menu::new("panel-tabs-after-menu"),
        MenuOf::Tab(_, x, y) => Menu::new("panel-tab-menu").at(*x, *y),
    }
}

/// Makes a button open a menu.
fn opens(app: &App, of: MenuOf, button: El, k: &Kit) -> El {
    menu(&of)
        .trigger(button)
        .open(app[&TABS].is_open(&of))
        .on_toggle(move |app: &mut App| app[&TABS].open_menu(of.clone()))
        .build_trigger(k)
}

impl Tabs {
    fn is_open(&self, of: &MenuOf) -> bool {
        self.menu.is_open() && self.menu_of.as_ref() == Some(of)
    }

    fn open_menu(&mut self, of: MenuOf) {
        self.menu = MenuState::with_open(!self.is_open(&of));
        self.menu_of = Some(of);
    }
}

fn glyph(tab: PanelTab) -> &'static Icon {
    match tab {
        PanelTab::Overview => &icons::OVERVIEW,
        PanelTab::Agents => &icons::LAYERS,
        PanelTab::Issues => &icons::CIRCLE_CHECK,
        PanelTab::Notes => &icons::FILE_TEXT,
        PanelTab::Library => &icons::FILES,
        PanelTab::Files => &icons::FOLDER,
        PanelTab::Changes => &icons::GIT_COMPARE,
        PanelTab::Prs => &icons::PULL_REQUEST,
    }
}

/// The pages of the row. Overview stands before it.
fn pages(store: &Store) -> impl Iterator<Item = PanelTab> {
    let open = store.panel().open.iter().copied();
    open.filter(move |tab| *tab != PanelTab::Overview && store.offers(*tab))
}

/// The pages that can be added to the row.
fn closed(store: &Store) -> impl Iterator<Item = PanelTab> {
    let open = &store.panel().open;
    ALL_TABS
        .into_iter()
        .filter(move |tab| !open.contains(tab) && store.offers(*tab))
}

/// The pages and files of the row.
fn items(store: &Store) -> Vec<PanelItem> {
    let files = store.panel().files.iter().map(|file| PanelItem::File(file.clone()));
    pages(store).map(PanelItem::Tab).chain(files).collect()
}

/// The key of the tab that is selected.
fn chosen(store: &Store) -> String {
    match store.panel_mode() {
        PanelMode::Chat => CHAT.into(),
        _ => key(&store.panel().active),
    }
}

/// The key of a tab.
fn key(item: &PanelItem) -> String {
    match item {
        PanelItem::Tab(tab) => format!("tab-{}", tab.label().to_lowercase()),
        PanelItem::File(file) => format!("tab-file-{}:{}", file.on.as_deref().unwrap_or_default(), file.path),
    }
}

/// What a tab says of its item.
struct Label {
    title: String,
    about: String,
    glyph: El,
    count: usize,
    closable: bool,
    /// The next file takes its place.
    is_preview: bool,
}

fn label(item: &PanelItem, size: PanelTabSize, is_on: bool, store: &Store, p: &Palette) -> Label {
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
                about: match count {
                    0 => title.clone(),
                    _ => format!("{title} {count}"),
                },
                title,
                glyph: ink(icon(glyph(*tab), INLINE_ICON), is_on, p),
                count,
                closable: tab_closable(*tab, &panel.open),
                is_preview: false,
            }
        }
        PanelItem::File(file) => {
            let is_preview = panel.preview.as_ref().is_some_and(|each| each.same(file));
            let (title, glyph) = file_mark(file, size, p);
            Label {
                title,
                about: match is_preview {
                    true => format!("{} · Double-click to keep", file.path),
                    false => file.path.clone(),
                },
                glyph,
                count: 0,
                closable: true,
                is_preview,
            }
        }
    }
}

fn file_mark(file: &PanelFile, size: PanelTabSize, p: &Palette) -> (String, El) {
    let Some(pull) = &file.pull else {
        let glyph = match size.compact {
            true => file_glyph(&file.path, p),
            false => file_badge(&file.path, true, p),
        };
        return (file_name(&file.path).into(), glyph);
    };
    let glyph = match pull.state {
        PullState::Open => &icons::PULL_REQUEST,
        PullState::Draft => &icons::PULL_REQUEST_DRAFT,
        PullState::Merged => &icons::GIT_MERGE,
        PullState::Closed => &icons::PULL_REQUEST_CLOSED,
    };
    let glyph = icon(glyph, INLINE_ICON).color(themed(pull.state.color(), p));
    (format!("#{}", pull.number), glyph)
}

/// What is written on a tab.
fn ink(words: El, is_on: bool, p: &Palette) -> El {
    let tone = if is_on { p.foreground } else { p.muted };
    words.color(tone).group_color(p.foreground)
}

/// A tab's look. The mark is under the one of the row that is selected.
fn look(tab: El, is_on: bool, p: &Palette) -> El {
    let tab = tab.role("tab").focusable(true).focus_selected(is_on);
    let tab = tab.preserve_focus_on_press(true).radius(RADIUS).hover_group();
    if is_on { tab } else { tab.hover_fill(p.hover) }
}

fn is_shown(item: &PanelItem, panel: &PanelState) -> bool {
    match item {
        PanelItem::Tab(_) => *item == panel.active,
        PanelItem::File(file) => panel.visible_doc().is_some_and(|doc| doc.same(file)),
    }
}

fn tab(name: &str, about: &str, size: PanelTabSize, is_on: bool, p: &Palette) -> El {
    let (left, right) = match size.compact {
        true => (2.0, 2.0),
        false => (6.0, (HIT_BOX - CLOSE_SLOT) / 2.0),
    };
    let tab = row().w(size.width).h(TAB_HEIGHT).pl(left).pr(right).gap(3.0).center_y();
    look(tab, is_on, p).key(name).label(about).help(about)
}

/// A tab that is only its icon.
fn square_tab(tab: PanelTab, is_on: bool, p: &Palette) -> El {
    let square = look(row().size(TAB_HEIGHT, TAB_HEIGHT).center(), is_on, p);
    let square = if is_on { raised(square, p) } else { square };
    square
        .key(key(&PanelItem::Tab(tab)))
        .label(tab.label())
        .help(tab.label())
        .child(ink(icon(glyph(tab), INLINE_ICON), is_on, p))
        .on_press(move |app: &mut App| app[&STORE].show_tab(tab))
}

/// The tab of a page or a file, at this place in the row. It can be dragged to another place when it is a page's.
fn item_tab(app: &App, item: PanelItem, at: usize, size: PanelTabSize, can_show: bool, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let is_on = can_show && is_shown(&item, store.panel());
    let label = label(&item, size, is_on, store, p);
    let name = key(&item);
    let body = tab(&name, &label.about, size, is_on, p).child(label.glyph);
    let body = match size.compact {
        true => body,
        false => {
            let title = match label.is_preview {
                true => rich(label.title.as_str(), vec![Span::new(0, label.title.len()).italic()]),
                false => text(label.title.as_str()),
            };
            let preview = label.is_preview.then(|| text("Preview").font(META).color(p.muted));
            // One line high: the word wraps out of sight when the name takes the room. The name is as high as the line, so
            // that it stands the same with and without the word.
            let words = row()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .h(HIT_BOX)
                .flex_wrap()
                .center_y()
                .gap(INLINE_GAP)
                .clip_soft(0.0)
                .child(ink(title.font(BODY.lh(HIT_BOX)).truncate().max_w_full(), is_on, p))
                .children(preview);
            body.child(words)
                .child(close_slot(&item, &name, label.count, label.closable, k, p))
        }
    };
    let (shown, kept, clicked) = (item.clone(), item.clone(), item.clone());
    let body = body
        .on_press(move |app: &mut App| app[&STORE].open_item(shown.clone(), false))
        .on_double_press(move |app: &mut App| app[&STORE].open_item(kept.clone(), true))
        .on_secondary_press(move |app: &mut App, press: PointerPress, _: &mut Tx| {
            app[&TABS].open_menu(MenuOf::Tab(clicked.clone(), press.x, press.y));
        });
    let PanelItem::Tab(tab) = item else { return body };
    let is_dragged = app[&TABS].dragged == Some(tab);
    let stride = size.width + PANEL_TAB_GAP;
    row()
        .key(format!("place-{name}"))
        .child(body.opacity(if is_dragged { 0.6 } else { 1.0 }))
        .claims_drag_axis(true)
        .on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| match drag.phase {
            Phase::Down => {
                drag.data = at as f32;
                app[&TABS].dragged = Some(tab);
            }
            Phase::Move => drag_to(app, tab, drag.data + drag.dx / stride),
            Phase::Up => {
                if drag.cancelled() {
                    drag_to(app, tab, drag.data);
                }
                app[&TABS].dragged = None;
            }
        })
}

/// The dragged tab takes this place among the pages of the row.
fn drag_to(app: &mut App, tab: PanelTab, place: f32) {
    let row: Vec<PanelTab> = pages(&app[&STORE]).collect();
    let place = (place.round().max(0.0) as usize).min(row.len().saturating_sub(1));
    let onto = row.get(place).copied().filter(|onto| *onto != tab);
    if let Some(onto) = onto {
        change_panel(app, |panel| panel.open = move_tab(&panel.open, tab, onto));
    }
}

/// The number of a tab, which gives way to the button that closes it.
fn close_slot(item: &PanelItem, name: &str, count: usize, closable: bool, k: &Kit, p: &Palette) -> El {
    let hint = match item {
        PanelItem::Tab(_) => "Close tab",
        PanelItem::File(_) => "Close file",
    };
    let hovered = if closable { 0.0 } else { 1.0 };
    let count = (count > 0).then(|| {
        let count = text(count.to_string()).font(META).color(p.dim);
        count.group_opacity(1.0, hovered)
    });
    let closed = item.clone();
    let close = closable.then(|| {
        icon_button(&icons::X, hint, false)
            .on_press(move |app: &mut App| change_panel(app, |panel| panel.close_item(&closed)))
            .build(k)
            .key(format!("{name}-close"))
            .focus_group_item(false)
            .group_opacity(0.0, 1.0)
            .absolute((CLOSE_SLOT - HIT_BOX) / 2.0, 0.0)
    });
    row()
        .min_w(CLOSE_SLOT)
        .h(HIT_BOX)
        .center_y()
        .children(count)
        .children(close)
}

/// Lists the tabs that do not show in the row, to choose one. The conversation is the first tab of full screen.
fn listed(app: &App, of: &MenuOf, k: &Kit) -> Vec<MenuItem> {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let conversation = store.panel_mode().is_full().then_some(None);
    let tabs = items(store).into_iter().map(Some);
    let tabs: Vec<Option<PanelItem>> = conversation.into_iter().chain(tabs).collect();
    let tabs = match of {
        MenuOf::Before => app[&UNSEEN].before(&tabs),
        _ => app[&UNSEEN].after(&tabs),
    };
    let rows = tabs.iter().cloned().map(|item| {
        let (name, title, glyph) = match &item {
            Some(item) => {
                let label = label(item, panel_tab_size(f32::INFINITY), false, store, &p);
                (key(item), label.title, label.glyph)
            }
            None => {
                let title = store.group().map(|group| group.full_name()).unwrap_or_default();
                (CHAT.into(), title, ink(icon(&icons::TERMINAL, INLINE_ICON), false, &p))
            }
        };
        let row = MenuItem::new(title).key(format!("listed-{name}")).lead(glyph);
        row.on_select_tx(move |app: &mut App, tx: &mut Tx| {
            match item.clone() {
                Some(item) => app[&STORE].open_item(item, false),
                None => app[&STORE].set_panel_mode(PanelMode::Chat),
            }
            // The page that is open already can be out of sight too.
            tx.scroll_into_view_in(STRIP, name.as_str());
        })
    });
    rows.collect()
}

/// Whether tabs beside this one can be closed.
fn has_others(item: &PanelItem, panel: &PanelState) -> bool {
    let files = panel.files.iter().map(|file| PanelItem::File(file.clone()));
    let tabs = panel.open.iter().map(|tab| PanelItem::Tab(*tab));
    let pinned = PanelItem::Tab(PanelTab::Overview);
    files.chain(tabs).any(|each| each != *item && each != pinned)
}

/// The open menu, over the page.
pub(crate) fn menus(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let tabs = &app[&TABS];
    let Some(of) = tabs.menu_of.as_ref().filter(|_| tabs.menu.is_open()) else {
        return;
    };
    let k = cx.kit();
    let panel = app[&STORE].panel();
    let menu = match of {
        MenuOf::Add => closed(&app[&STORE]).fold(menu(of), |menu, tab| {
            let item = MenuItem::new(tab.label()).icon(glyph(tab));
            menu.item(item.on_select(move |app: &mut App| app[&STORE].show_tab(tab)))
        }),
        MenuOf::Before | MenuOf::After => listed(app, of, &k).into_iter().fold(menu(of), Menu::item),
        MenuOf::Tab(item, ..) => {
            let closable = match item {
                PanelItem::Tab(tab) => tab_closable(*tab, &panel.open),
                PanelItem::File(_) => true,
            };
            let (closed, kept) = (item.clone(), item.clone());
            let close = MenuItem::new("Close tab")
                .icon(&icons::X)
                .on_select(move |app: &mut App| change_panel(app, |panel| panel.close_item(&closed)));
            let close_others = MenuItem::new("Close other tabs")
                .icon(&icons::X)
                .on_select(move |app: &mut App| change_panel(app, |panel| panel.keep_only(kept.clone())));
            let hide = MenuItem::new("Hide panel")
                .icon(&icons::PANEL_RIGHT)
                .on_select(|app: &mut App| app[&STORE].set_panel_mode(PanelMode::Hidden));
            let closes = closable.then_some(close).into_iter();
            let closes = closes.chain(has_others(item, panel).then_some(close_others));
            closes.fold(menu(of), Menu::item).separator().item(hide)
        }
    };
    menu.open_state(&tabs.menu, |app: &mut App| &mut app[&TABS].menu)
        .build_overlay(&k, over);
}
