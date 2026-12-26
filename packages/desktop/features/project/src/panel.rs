//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/mod.rs at a93791f83; changed: Rune's elements, the
//! page is asked for by the window and each place has a row of its own.

use rune::{Cx, El, Icon, PointerPress, Span, Transition, Tx, col, el, icon, rich, row, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuItem, MenuState};
use std::collections::BTreeMap;
use vibest_client::store::{PanelMode, STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::panel_state::Moved;
use vibest_state::panel_state::{FIRST, PanelItem, PanelState, Place, TabDrop};
use vibest_state::panel_tabs::{ALL_TABS, PANEL_TAB_GAP, PanelFile, PanelTab, PanelTabSize, file_name, panel_tab_size};
use vibest_state::pulls::PullState;
use vibest_state::split_layout::Side;
use vibest_ui::icons;
use vibest_ui::parts::{file_badge, file_glyph, icon_button, picked, status_icon, tab_mark, themed};
use vibest_ui::split::movable;
use vibest_ui::style::{BUTTON_ICON_XS_SIZE, INLINE_GAP, RADIUS_MD, SIZE_ICON_SM, TAB_HEIGHT, TEXT_SM, TEXT_XS};
use vibest_ui::tab_row::{scrolls, short_tabs, takes_between, unseen};
use vibest_ui::theme::Palette;

use crate::{agents, change_panel, issue_page, issues, notes, overview, places};

const TAB_LEFT: f32 = 6.0;
const TAB_GAP: f32 = 3.0;
/// Leave the label at least 24 points beside even a file badge and a separate close button.
const WITH_CLOSE: f32 = TAB_LEFT + TAB_HEIGHT + 2.0 * TAB_GAP + 24.0 + BUTTON_ICON_XS_SIZE;
/// A narrower tab has no room for its name.
const NAMED: f32 = 64.0;
/// Enough for an icon, a short name and a count or close button.
const SHORT: f32 = 92.0;
/// From here on the count and the close button stand beside each other.
const ROOMY: f32 = 112.0;
const CLOSE_SLOT: f32 = 16.0;
const SLOT_RIGHT: f32 = (BUTTON_ICON_XS_SIZE - CLOSE_SLOT) / 2.0;
const STRIP: &str = "panel-tab-strip";
/// The place of the row, with what its tabs leave free.
const ROOM: &str = "panel-tab-room";
const ADD: &str = "panel-add";
/// The tab that leads back to the conversation from full screen.
const CHAT: &str = "tab-chat";

/// What the open menu is of.
#[derive(Clone, Debug, PartialEq)]
enum MenuOf {
    Add(String),
    /// The tabs that are out of sight before and after what shows of the row.
    Before(String),
    After(String),
    Hidden(String),
    /// A right-click on a tab.
    Tab(PanelItem, f32, f32),
}

#[derive(Default)]
pub(crate) struct Tabs {
    menu: MenuState,
    menu_of: Option<MenuOf>,
}

pub(crate) static TABS: Slot<Tabs> = Slot::new();
pub(crate) static SHOWN: Slot<BTreeMap<String, String>> = Slot::new();

fn named(name: &str, id: &str) -> String {
    if id == FIRST {
        name.into()
    } else {
        format!("{name}-{id}")
    }
}

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let project = store.group().map_or("", |group| group.key.as_str());
    let mut shown = BTreeMap::new();
    for (id, place) in &store.panel().layout.places {
        let tab = chosen(store, place);
        let selected = format!("{project}:{tab}");
        if app[&SHOWN].get(id) != Some(&selected) {
            tx.scroll_into_view_in(named(STRIP, id), tab);
        }
        shown.insert(id.clone(), selected);
    }
    if app[&SHOWN] == shown {
        return false;
    }
    app[&SHOWN] = shown;
    true
}

pub fn page(app: &App, cx: &mut Cx<App>, item: &PanelItem) -> Option<El> {
    let (page, name) = match (item.page(), item.file().and_then(|file| file.issue.as_ref())) {
        (_, Some(at)) => (issue_page::view(app, cx, at), at.issue_id.as_str()),
        (tab, None) => {
            let page = match tab {
                PanelTab::Overview => overview::view(app, cx),
                PanelTab::Agents => agents::view(app, cx),
                PanelTab::Issues => issues::view(app, cx),
                PanelTab::Notes => notes::view(app, cx),
                PanelTab::Library | PanelTab::Files | PanelTab::Changes | PanelTab::Prs => return None,
            };
            (page, tab.label())
        }
    };
    let page = col().w_full().grow(1.0).shrink().min_h(0.0).child(page);
    Some(
        page.mount_whole()
            .transition(Transition::none())
            .key(format!("page-{name}")),
    )
}

pub fn tabs(app: &App, cx: &mut Cx<App>, bar: El, id: &str, first: bool, last: bool) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let mode = store.panel_mode();
    let layout = &store.panel().layout;
    let place = &layout.places[id];
    let is_chat = mode == PanelMode::Chat;
    let with_chat = first && mode.is_full();
    let room_key = named(ROOM, id);
    let room = cx.layout_size(&room_key).map_or(f32::INFINITY, |[room, _]| room);
    let tabs = items(store, place);
    let count = tabs.len() + usize::from(with_chat);
    let movable = layout.tree.is_split() && !is_chat;
    let bar_key = named("panel-bar", id);
    let bar_width = cx.layout_size(&bar_key).map_or(f32::INFINITY, |[width, _]| width);
    let combined = movable && bar_width < 320.;
    let bar = if combined { bar.gap(2.) } else { bar };
    let grip = if combined { 12. } else { TAB_HEIGHT };
    let room = if movable { room - grip } else { room };
    let usual = panel_tab_size(room / count.clamp(1, 3) as f32).width.max(SHORT);
    let (width, wide) = short_tabs(room, count, usual);
    let compact = width < NAMED;
    let (width, wide) = if compact {
        (TAB_HEIGHT, TAB_HEIGHT)
    } else {
        (width, wide)
    };
    let size = PanelTabSize { width, compact };
    let conversation = with_chat.then(|| {
        let title = store.group().map(|group| group.full_name()).unwrap_or_default();
        let name = ink(text(title.as_str()).font(TEXT_SM).truncate(), is_chat, &p);
        tab(CHAT, &title, size, is_chat, &p)
            .child(ink(icon(&icons::TERMINAL, SIZE_ICON_SM), is_chat, &p))
            .children((!size.compact).then_some(name))
            .on_press(|app: &mut App| app[&STORE].set_panel_mode(PanelMode::Chat))
    });
    let selected = match is_chat {
        true => Some(0),
        false => tabs
            .iter()
            .position(|item| item == place.active())
            .map(|at| at + usize::from(with_chat)),
    };
    let stride = size.width + PANEL_TAB_GAP;
    let mark = selected.map(|at| tab_mark(at, stride, size.width, &p).key(format!("panel-tab-mark-{id}-{width}")));
    let tabs = tabs.into_iter().map(|item| {
        let shown = !is_chat && item == *place.active();
        item_tab(app, item, size, shown, &k, &p)
    });
    let overview = place
        .pinned()
        .then(|| square_tab(PanelTab::Overview, store.shows(PanelTab::Overview), &p));
    let strip_key = named(STRIP, id);
    let unseen = unseen(app, &strip_key);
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
        .children(tabs)
        .children((count > 0).then(|| unseen.line(stride, wide, &p)).flatten());
    let chosen = selected.map(|at| (chosen(store, place), at));
    let strip = scrolls(strip, &strip_key, count, stride, chosen);
    let [before, after] = if combined {
        [None, unseen.combined_button(&named("panel-tabs-hidden", id), &k)]
    } else {
        unseen.buttons(&named("panel-tabs", id), &k)
    };
    let before = before.map(|button| opens(app, MenuOf::Before(id.into()), button, &k));
    let after = after.map(|button| {
        let menu = if combined {
            MenuOf::Hidden(id.into())
        } else {
            MenuOf::After(id.into())
        };
        opens(app, menu, button, &k)
    });
    let grow = (last && (!combined || bar_width >= 220.)).then(|| {
        let (name, glyph, hint, next) = match mode.is_full() {
            true => (
                "panel-restore",
                &icons::MINIMIZE,
                "Restore the whole panel",
                PanelMode::Split,
            ),
            false => (
                "panel-full",
                &icons::MAXIMIZE,
                "Expand the whole panel",
                PanelMode::Panel,
            ),
        };
        icon_button(glyph, hint, false)
            .on_press(move |app: &mut App| app[&STORE].set_panel_mode(next))
            .build(&k)
            .key(name)
    });
    let add = closed(store).next().map(|_| {
        let button = icon_button(&icons::PLUS, "Add panel tab", false).build(&k);
        opens(
            app,
            MenuOf::Add(id.into()),
            button.key(named("panel-add-button", id)),
            &k,
        )
    });
    let zoom = (layout.tree.is_split() && !is_chat).then(|| {
        let (glyph, label) = if layout.tree.zoomed().is_some() {
            (&icons::UNZOOM, "Restore this pane")
        } else {
            (&icons::ZOOM, "Maximize this pane")
        };
        let target = id.to_owned();
        icon_button(glyph, label, false)
            .on_press(move |app: &mut App| change_panel(app, |panel| panel.layout.tree.toggle_zoom(&target)))
            .build(&k)
            .key(named("panel-zoom", id))
    });
    let bar = bar
        .key(bar_key)
        .children(overview)
        .children(before)
        .child(
            row()
                .key(room_key)
                .grow(1.)
                .shrink()
                .min_w(0.)
                .child(strip)
                .child(places::grip(id, movable, grip)),
        )
        .children(after)
        .children(add)
        .children(zoom)
        .children(grow)
        .children(last.then(|| el().size(BUTTON_ICON_XS_SIZE, BUTTON_ICON_XS_SIZE)));
    let target = id.to_owned();
    let pinned = usize::from(place.pinned());
    takes_between(
        bar,
        &strip_key,
        count,
        stride,
        |_, moved| matches!(moved, Moved::Tab(_)),
        move |app, moved, gap, _| {
            if let Moved::Tab(item) = moved {
                let at = gap.saturating_sub(usize::from(with_chat)) + pinned;
                change_panel(app, |panel| panel.layout.move_tab(item, &target, TabDrop::Row(at)));
            }
        },
    )
}

fn menu(of: &MenuOf) -> Menu {
    match of {
        MenuOf::Add(id) => Menu::new(named(ADD, id)),
        MenuOf::Hidden(id) => Menu::new(named("panel-tabs-hidden-menu", id)),
        MenuOf::Before(id) => Menu::new(named("panel-tabs-before-menu", id)),
        MenuOf::After(id) => Menu::new(named("panel-tabs-after-menu", id)),
        MenuOf::Tab(_, x, y) => Menu::new("panel-tab-menu").at(*x, *y),
    }
}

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

fn closed(store: &Store) -> impl Iterator<Item = PanelTab> {
    ALL_TABS
        .into_iter()
        .filter(move |tab| store.panel().layout.place_of(&PanelItem::Tab(*tab)).is_none() && store.offers(*tab))
}

fn items(store: &Store, place: &Place) -> Vec<PanelItem> {
    place
        .tabs
        .iter()
        .filter(|item| match item {
            PanelItem::Tab(tab) => *tab != PanelTab::Overview && store.offers(*tab),
            PanelItem::File(_) => true,
        })
        .cloned()
        .collect()
}

fn chosen(store: &Store, place: &Place) -> String {
    match store.panel_mode() {
        PanelMode::Chat => CHAT.into(),
        _ => key(place.active()),
    }
}

/// The key of a tab.
pub(crate) fn key(item: &PanelItem) -> String {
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
                glyph: ink(icon(glyph(*tab), SIZE_ICON_SM), is_on, p),
                count,
                closable: *tab != PanelTab::Overview,
                is_preview: false,
            }
        }
        PanelItem::File(file) => {
            let is_preview = panel.preview.as_ref().is_some_and(|each| each.same(file));
            let (title, about, glyph) = file_mark(file, size, store, p);
            Label {
                title,
                about: match is_preview {
                    true => format!("{about} · Double-click to keep"),
                    false => about,
                },
                glyph,
                count: 0,
                closable: true,
                is_preview,
            }
        }
    }
}

/// The name of a file, a pull request or an issue on its tab, what the tab says of it, and its sign.
fn file_mark(file: &PanelFile, size: PanelTabSize, store: &Store, p: &Palette) -> (String, String, El) {
    if let Some(at) = &file.issue {
        let name = format!("I-{}", at.number);
        return match store.issue(at) {
            Some(issue) => {
                let about = format!("{name} · {}", issue.title.as_str());
                (name, about, status_icon(issue.status, SIZE_ICON_SM, p))
            }
            None => (
                name.clone(),
                name,
                icon(&icons::CIRCLE_CHECK, SIZE_ICON_SM).color(p.muted_foreground),
            ),
        };
    }
    let about = file.path.clone();
    let Some(pull) = &file.pull else {
        let glyph = match size.compact {
            true => file_glyph(&file.path, p),
            false => file_badge(&file.path, true, p),
        };
        return (file_name(&file.path).into(), about, glyph);
    };
    let glyph = match pull.state {
        PullState::Open => &icons::PULL_REQUEST,
        PullState::Draft => &icons::PULL_REQUEST_DRAFT,
        PullState::Merged => &icons::GIT_MERGE,
        PullState::Closed => &icons::PULL_REQUEST_CLOSED,
    };
    let glyph = icon(glyph, SIZE_ICON_SM).color(themed(pull.state.color(), p));
    (format!("#{}", pull.number), about, glyph)
}

/// What is written on a tab.
fn ink(words: El, is_on: bool, p: &Palette) -> El {
    let tone = if is_on { p.foreground } else { p.muted_foreground };
    words.color(tone).group_color(p.foreground)
}

/// A tab's look. The mark is under the one of the row that is selected.
fn look(tab: El, is_on: bool, p: &Palette) -> El {
    let tab = tab.role("tab").focusable(true).focus_selected(is_on);
    let tab = tab.preserve_focus_on_press(true).radius(RADIUS_MD).hover_group();
    if is_on { tab } else { tab.hover_fill(p.accent) }
}

fn tab(name: &str, about: &str, size: PanelTabSize, is_on: bool, p: &Palette) -> El {
    let tab = row().w(size.width).h(TAB_HEIGHT).gap(TAB_GAP).center_y();
    let tab = match size.width {
        _ if size.compact => tab.center(),
        ..SHORT => tab.pl(3.0).pr(SLOT_RIGHT),
        ..ROOMY => tab.pl(TAB_LEFT).pr(SLOT_RIGHT),
        _ => tab.pl(TAB_LEFT),
    };
    look(tab, is_on, p).key(name).label(about).help(about)
}

/// A tab that is only its icon.
fn square_tab(tab: PanelTab, is_on: bool, p: &Palette) -> El {
    let square = look(row().size(TAB_HEIGHT, TAB_HEIGHT).center(), is_on, p);
    let square = if is_on { picked(square, p) } else { square };
    square
        .key(key(&PanelItem::Tab(tab)))
        .label(tab.label())
        .help(tab.label())
        .child(ink(icon(glyph(tab), SIZE_ICON_SM), is_on, p))
        .on_press(move |app: &mut App| app[&STORE].show_tab(tab))
}

/// The tab of a page or a file, at this place in the row.
fn item_tab(app: &App, item: PanelItem, size: PanelTabSize, is_on: bool, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let bright = is_on && store.panel().focused().active().same(&item);
    let label = label(&item, size, bright, store, p);
    let name = key(&item);
    let body = tab(&name, &label.about, size, is_on, p).child(label.glyph);
    let body = match size.compact {
        true => body,
        false => {
            let title = match label.is_preview {
                true => rich(label.title.as_str(), vec![Span::new(0, label.title.len()).italic()]),
                false => text(label.title.as_str()),
            };
            let title = ink(title.font(TEXT_SM.lh(BUTTON_ICON_XS_SIZE)).truncate(), bright, p);
            let line = row().grow(1.0).shrink().min_w(0.0).h(BUTTON_ICON_XS_SIZE).center_y();
            let count =
                (label.count > 0).then(|| text(label.count.to_string()).font(TEXT_XS).color(p.muted_foreground));
            let close = (label.closable && size.width >= WITH_CLOSE).then(|| close_button(&item, &name, k));
            let (count, end) = match close {
                Some(button) if size.width < ROOMY => (None, Some(close_slot(count, button))),
                other => (count, other),
            };
            let words = if let Some(count) = count {
                line.gap(TAB_GAP).child(title.shrink().min_w(0.0)).child(count)
            } else {
                // Preview wraps out of sight when the name takes the room.
                let preview = label
                    .is_preview
                    .then(|| text("Preview").font(TEXT_XS).color(p.muted_foreground));
                line.flex_wrap()
                    .gap(INLINE_GAP)
                    .clip_soft(0.0)
                    .child(title.max_w_full())
                    .children(preview)
            };
            body.child(words).children(end)
        }
    };
    let (shown, kept, clicked) = (item.clone(), item.clone(), item.clone());
    let body = body
        .on_press(move |app: &mut App| app[&STORE].open_item(shown.clone(), false))
        .on_double_press(move |app: &mut App| app[&STORE].open_item(kept.clone(), true))
        .on_secondary_press(move |app: &mut App, press: PointerPress, _: &mut Tx| {
            app[&TABS].open_menu(MenuOf::Tab(clicked.clone(), press.x, press.y));
        });
    movable(body, Moved::Tab(item), &label.title)
}

/// The number of a short tab, which gives way to the button that closes it, so that the name stays whole.
fn close_slot(count: Option<El>, close: El) -> El {
    row()
        .min_w(CLOSE_SLOT)
        .h(BUTTON_ICON_XS_SIZE)
        .center_y()
        .children(count.map(|count| count.group_opacity(1.0, 0.0)))
        .child(close.absolute((CLOSE_SLOT - BUTTON_ICON_XS_SIZE) / 2.0, 0.0))
}

fn close_button(item: &PanelItem, name: &str, k: &Kit) -> El {
    let hint = match item {
        PanelItem::File(file) if file.issue.is_none() => "Close file",
        _ => "Close tab",
    };
    let closed = item.clone();
    icon_button(&icons::X, hint, false)
        .on_press(move |app: &mut App| change_panel(app, |panel| panel.close_item(&closed)))
        .build(k)
        .key(format!("{name}-close"))
        .focus_group_item(false)
        .group_opacity(0.0, 1.0)
}

/// Lists the tabs that do not show in the row, to choose one. The conversation is the first tab of full screen.
fn listed(app: &App, of: &MenuOf, k: &Kit) -> Vec<MenuItem> {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let (MenuOf::Before(id) | MenuOf::After(id) | MenuOf::Hidden(id)) = of else {
        return vec![];
    };
    let Some(place) = store.panel().layout.places.get(id) else {
        return vec![];
    };
    let unseen = unseen(app, &named(STRIP, id));
    let first = store.panel().layout.tree.shown()[0].0 == id;
    let conversation = (store.panel_mode().is_full() && first).then_some(None);
    let tabs = items(store, place).into_iter().map(Some);
    let tabs: Vec<Option<PanelItem>> = conversation.into_iter().chain(tabs).collect();
    let before = if matches!(of, MenuOf::After(_)) {
        &[][..]
    } else {
        unseen.before(&tabs)
    };
    let after = if matches!(of, MenuOf::Before(_)) {
        &[][..]
    } else {
        unseen.after(&tabs)
    };
    let rows = before.iter().chain(after).cloned().map(|item| {
        let (name, title, glyph) = match &item {
            Some(item) => {
                let label = label(item, panel_tab_size(f32::INFINITY), false, store, &p);
                (key(item), label.title, label.glyph)
            }
            None => {
                let title = store.group().map(|group| group.full_name()).unwrap_or_default();
                (CHAT.into(), title, ink(icon(&icons::TERMINAL, SIZE_ICON_SM), false, &p))
            }
        };
        let row = MenuItem::new(title).key(format!("listed-{name}")).lead(glyph);
        let strip = named(STRIP, id);
        row.on_select_tx(move |app: &mut App, tx: &mut Tx| {
            match item.clone() {
                Some(item) => app[&STORE].open_item(item, false),
                None => app[&STORE].set_panel_mode(PanelMode::Chat),
            }
            // The page that is open already can be out of sight too.
            tx.scroll_into_view_in(strip.as_str(), name.as_str());
        })
    });
    rows.collect()
}

/// Whether tabs beside this one can be closed.
fn has_others(item: &PanelItem, panel: &PanelState) -> bool {
    panel
        .layout
        .places
        .values()
        .flat_map(|row| &row.tabs)
        .any(|each| !each.same(item) && *each != PanelItem::Tab(PanelTab::Overview))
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
        MenuOf::Add(id) => closed(&app[&STORE]).fold(menu(of), |menu, tab| {
            let item = MenuItem::new(tab.label()).icon(glyph(tab));
            let id = id.clone();
            menu.item(item.on_select(move |app: &mut App| {
                change_panel(app, |panel| panel.layout.tree.focus(&id));
                app[&STORE].show_tab(tab);
            }))
        }),
        MenuOf::Before(_) | MenuOf::After(_) | MenuOf::Hidden(_) => {
            listed(app, of, &k).into_iter().fold(menu(of), Menu::item)
        }
        MenuOf::Tab(item, ..) => {
            let Some(id) = panel.layout.place_of(item) else { return };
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
            let mut menu = menu(of).item(close);
            if has_others(item, panel) {
                menu = menu.item(close_others);
            }
            if panel.layout.places[id].tabs.len() > 1 {
                menu = menu.separator();
                for (side, key, label, glyph) in [
                    (
                        Side::Right,
                        "panel-split-right",
                        "Open to the right",
                        &icons::SPLIT_RIGHT,
                    ),
                    (Side::Down, "panel-split-down", "Open below", &icons::SPLIT_DOWN),
                ] {
                    let (tab, id) = (item.clone(), id.to_owned());
                    menu = menu.item(
                        MenuItem::new(label)
                            .key(key)
                            .icon(glyph)
                            .on_select(move |app: &mut App| {
                                change_panel(app, |panel| panel.layout.move_tab(&tab, &id, TabDrop::Edge(side)));
                            }),
                    );
                }
            }
            menu.separator().item(hide)
        }
    };
    menu.open_state(&tabs.menu, |app: &mut App| &mut app[&TABS].menu)
        .build_overlay(&k, over);
}
