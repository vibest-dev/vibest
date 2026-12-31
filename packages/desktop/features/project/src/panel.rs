//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/mod.rs at a93791f83; changed: Rune's elements, the
//! page is asked for by the window and each place has a row of its own.

use rune::{Color, Cx, El, Icon, PointerPress, Transition, Tx, col, el, icon, row, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuItem, MenuState};
use std::collections::BTreeMap;
use vibest_client::store::{PanelMode, STORE, Store};
use vibest_kernel::{App, Slot};
use vibest_state::identity::ProjectKey;
use vibest_state::panel_state::Moved;
use vibest_state::panel_state::{FIRST, PanelItem, PanelState, Place, TabDrop};
use vibest_state::panel_tabs::{ALL_TABS, PanelFile, PanelTab, file_name};
use vibest_state::split_layout::Side;
use vibest_ui::look::for_menu;
use vibest_ui::parts::{file_tile, icon_button, pull_tile, written};
use vibest_ui::split::movable;
use vibest_ui::style::{
    BUTTON_ICON_SM_SIZE, INLINE_GAP_TIGHT, SIZE_ICON, SIZE_TILE_SM, SPACING_1_5, TAB_HEIGHT, TAB_PADDING,
    TAB_TYPOGRAPHY, TEXT_XS,
};
use vibest_ui::tab_row::{Places, Tab, close_button, is_tight, name, show, strip, takes_between, unseen};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, icons, things};

use crate::{agents, change_panel, issue_page, issues, notes, overview, places, workflow_page};

const STRIP: &str = "panel-tab-strip";
/// The place of the row, with what its tabs leave free.
const ROOM: &str = "panel-tab-room";
/// The same with the lists beside it.
const LISTS: &str = "panel-tab-lists";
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
pub(crate) static SHOWN: Slot<BTreeMap<String, (Option<ProjectKey>, String)>> = Slot::new();

fn named(name: &str, id: &str) -> String {
    if id == FIRST {
        name.into()
    } else {
        format!("{name}-{id}")
    }
}

pub(crate) fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let project = store.group().map(|group| &group.key);
    let (mut shown, mut new) = (BTreeMap::new(), vec![]);
    for (id, place) in &store.panel().layout.places {
        let tab = chosen(store, place);
        let selected = (project.cloned(), tab.clone());
        if app[&SHOWN].get(id) != Some(&selected) {
            new.push((named(STRIP, id), tab));
        }
        shown.insert(id.clone(), selected);
    }
    for (strip, tab) in new {
        show(app, &strip, &tab, tx);
    }
    if app[&SHOWN] == shown {
        return false;
    }
    app[&SHOWN] = shown;
    true
}

pub fn page(app: &App, cx: &mut Cx<App>, item: &PanelItem) -> Option<El> {
    if let Some(at) = item.file().and_then(|file| file.workflow.as_deref()) {
        return Some(mounted(workflow_page::view(app, cx, at), &at.run_id));
    }
    let (page, name) = match (item.page(), item.file().and_then(|file| file.issue.as_ref())) {
        (_, Some(at)) => (issue_page::view(app, cx, at, None), format!("file-{}", at.issue_id)),
        (tab, None) => {
            let page = match tab {
                PanelTab::Overview => overview::view(app, cx),
                PanelTab::Agents => agents::view(app, cx),
                PanelTab::Issues => issues::view(app, cx),
                PanelTab::Notes => notes::view(app, cx),
                PanelTab::Attention | PanelTab::Library | PanelTab::Files | PanelTab::Changes | PanelTab::Prs => {
                    return None;
                }
            };
            (page, tab.label().into())
        }
    };
    Some(mounted(page, &name))
}

fn mounted(page: El, name: &str) -> El {
    let page = col().w_full().grow(1.0).shrink().min_h(0.0).child(page);
    page.mount_whole()
        .transition(Transition::none())
        .key(format!("page-{name}"))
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
    let laid_out = |part: &str| cx.layout_size(part).map_or(f32::INFINITY, |[width, _]| width);
    let (room_key, lists_key) = (named(ROOM, id), named(LISTS, id));
    let movable = layout.tree.is_split() && !is_chat;
    let bar_key = named("panel-bar", id);
    let bar_width = laid_out(&bar_key);
    let combined = movable && bar_width < 320.;
    let gap = if combined { 2. } else { INLINE_GAP_TIGHT };
    let grip = if combined { 12. } else { TAB_HEIGHT };
    let taken = if movable { grip } else { 0. };
    let room = laid_out(&room_key) - taken;
    let conversation = with_chat.then(|| conversation(store, is_chat, &p));
    let shown = items(store, place);
    let count = shown.len() + usize::from(with_chat);
    let project_waiting = store.group().map_or(0, |group| store.attention_in(&group.key));
    let badge_reserve = if place.pinned() && project_waiting > 0 {
        let bare = SIZE_ICON + 2.0 * TAB_PADDING;
        let drawn = cx
            .layout_size(&key(&PanelItem::Tab(PanelTab::Overview)))
            .map_or(bare, |[width, _]| width);
        (SPACING_1_5 + written(&project_waiting.to_string(), TEXT_XS)) - (drawn - bare).max(0.0)
    } else {
        0.0
    };
    let is_tight = is_tight(
        laid_out(&lists_key) - badge_reserve - taken,
        if combined { 1 } else { 2 },
        count,
    );
    let shown = shown.into_iter().map(|item| {
        let is_on = !is_chat && item == *place.active();
        item_tab(app, item, is_on, &k, &p)
    });
    let tabs: Vec<Tab> = conversation.into_iter().chain(shown).collect();
    let placed = Places::new(room, is_tight, &tabs);
    let strip_key = named(STRIP, id);
    let (strip, row_unseen) = strip(app, &strip_key, placed, tabs, &p);
    let attention_item = PanelItem::Tab(PanelTab::Attention);
    let attention_key = key(&attention_item);
    let attention_seen = layout.place_of(&attention_item).is_some_and(|at| {
        if at == id {
            row_unseen.sees(&attention_key)
        } else {
            layout.tree.shown().iter().any(|(shown, _)| *shown == at)
                && unseen(app, &named(STRIP, at)).sees(&attention_key)
        }
    });
    let waiting = if attention_seen { 0 } else { project_waiting };
    let overview = place
        .pinned()
        .then(|| overview_tab(waiting, store.shows(PanelTab::Overview), &p));
    let strip = strip.label("Panel tabs");
    let [before, after] = if combined {
        [None, row_unseen.combined_button(&named("panel-tabs-hidden", id), &k)]
    } else {
        row_unseen.buttons(&named("panel-tabs", id), &k)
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
        .gap(gap)
        .children(overview)
        .child(
            row()
                .key(lists_key)
                .grow(1.)
                .shrink()
                .min_w(0.)
                .gap(gap)
                .center_y()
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
                .children(after),
        )
        .children(add)
        .children(zoom)
        .children(grow)
        .children(last.then(|| el().size(BUTTON_ICON_SM_SIZE, BUTTON_ICON_SM_SIZE)));
    let target = id.to_owned();
    let pinned = usize::from(place.pinned());
    takes_between(
        bar,
        &strip_key,
        count,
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
        PanelTab::Attention => &icons::ATTENTION,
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
    /// Its icon and how wide that is.
    glyph: (f32, El),
    count: usize,
    /// The next file takes its place.
    is_preview: bool,
}

fn label(item: &PanelItem, is_on: bool, store: &Store, k: &Kit) -> Label {
    let p = &k.ext::<Palette>();
    let panel = store.panel();
    match item {
        PanelItem::Tab(tab) => {
            let title = tab.label().to_string();
            let count = match tab {
                PanelTab::Attention => store.group().map_or(0, |group| store.attention_in(&group.key)),
                PanelTab::Agents => store.project().map_or(0, |project| project.agents.len()),
                PanelTab::Issues => store.project().map_or(0, |project| project.open_issues),
                _ => 0,
            };
            Label {
                about: match count {
                    0 => title.clone(),
                    _ => format!("{title} {count}"),
                },
                title,
                glyph: (SIZE_ICON, ink(icon(glyph(*tab), SIZE_ICON), is_on, p)),
                count,
                is_preview: false,
            }
        }
        PanelItem::File(file) => {
            let is_preview = panel.preview.as_ref().is_some_and(|each| each.same(file));
            let (title, about, glyph) = file_mark(file, store, k);
            Label {
                title,
                about: match is_preview {
                    true => format!("{about} · Double-click to keep"),
                    false => about,
                },
                glyph,
                count: 0,
                is_preview,
            }
        }
    }
}

/// The name of a file, a pull request or an issue on its tab, what the tab says of it, and its sign.
fn file_mark(file: &PanelFile, store: &Store, k: &Kit) -> (String, String, (f32, El)) {
    if let Some(at) = &file.issue {
        let name = format!("I-{}", at.number);
        let about = match store.issue(at) {
            Some(issue) => format!("{name} · {}", issue.title.as_str()),
            None => name.clone(),
        };
        return (name, about, (SIZE_TILE_SM, apps::mark(&things::ISSUE, SIZE_TILE_SM, k)));
    }
    if let Some(run) = &file.workflow {
        return (
            run.title.clone(),
            run.title.clone(),
            (SIZE_TILE_SM, apps::mark(&things::AUTOMATION, SIZE_TILE_SM, k)),
        );
    }
    let about = file.path.clone();
    let Some(pull) = &file.pull else {
        let glyph = file_tile(&file.path, SIZE_TILE_SM, k);
        return (file_name(&file.path).into(), about, (SIZE_TILE_SM, glyph));
    };
    (
        format!("#{}", pull.number),
        about,
        (SIZE_TILE_SM, pull_tile(pull.state, SIZE_TILE_SM, k)),
    )
}

fn tone(is_on: bool, p: &Palette) -> Color {
    if is_on { p.foreground } else { p.muted_foreground }
}

fn ink(words: El, is_on: bool, p: &Palette) -> El {
    words.color(tone(is_on, p)).group_color(p.foreground)
}

/// Overview's pinned icon tab, with how many items wait for the person in this project.
fn overview_tab(count: usize, is_on: bool, p: &Palette) -> El {
    let tab = PanelTab::Overview;
    let about = match count {
        0 => tab.label().to_string(),
        _ => format!("{} {count}", tab.label()),
    };
    let help = match count {
        0 => tab.label().to_string(),
        _ => format!("{} · {count} waiting for you", tab.label()),
    };
    let mut parts = vec![(SIZE_ICON, ink(icon(glyph(tab), SIZE_ICON), is_on, p))];
    let mut width = SIZE_ICON + 2.0 * TAB_PADDING;
    if count > 0 {
        let words = count.to_string();
        let wide = written(&words, TEXT_XS);
        parts.push((wide, text(words).font(TEXT_XS).color(p.blocked)));
        width += SPACING_1_5 + wide;
    }
    let card = row().label(about).help(help);
    let square = Tab {
        key: key(&PanelItem::Tab(tab)),
        card: card.on_press(|app: &mut App| {
            app[&STORE].show_tab(PanelTab::Overview);
        }),
        parts,
        note: None,
        count: None,
        close: None,
        is_on,
    };
    // Its icon stands on the line on which the pages under it begin.
    let square = square.draw(width, p);
    if is_on { square.fill(p.selected) } else { square }
}

/// The tab that leads back to the conversation from full screen.
fn conversation(store: &Store, is_on: bool, p: &Palette) -> Tab {
    let title = store.group().map(|group| group.full_name()).unwrap_or_default();
    let card = row().label(title.as_str()).help(title.as_str());
    Tab {
        key: CHAT.into(),
        card: card.on_press(|app: &mut App| app[&STORE].set_panel_mode(PanelMode::Chat)),
        parts: vec![
            (SIZE_ICON, ink(icon(&icons::TERMINAL, SIZE_ICON), is_on, p)),
            name(&title, TAB_TYPOGRAPHY, tone(is_on, p), p),
        ],
        note: None,
        count: None,
        close: None,
        is_on,
    }
}

/// The tab of a page or a file.
fn item_tab(app: &App, item: PanelItem, is_on: bool, k: &Kit, p: &Palette) -> Tab {
    let store = &app[&STORE];
    let bright = is_on && store.panel().focused().active().same(&item);
    let label = label(&item, bright, store, k);
    let key = key(&item);
    let small = |words: &str, color: Color| {
        let drawn = text(words).font(TEXT_XS).color(color);
        (written(words, TEXT_XS), drawn)
    };
    let style = match label.is_preview {
        true => TAB_TYPOGRAPHY.italic(),
        false => TAB_TYPOGRAPHY,
    };
    let count_color = match item {
        PanelItem::Tab(PanelTab::Attention) => p.blocked,
        _ => p.muted_foreground,
    };
    let parts = vec![label.glyph, name(&label.title, style, tone(bright, p), p)];
    let count = (label.count > 0).then(|| small(&label.count.to_string(), count_color));
    let hint = match &item {
        PanelItem::File(file) if file.is_on_disk() => "Close file",
        _ => "Close tab",
    };
    let closed = item.clone();
    let close = move |app: &mut App| change_panel(app, |panel| panel.close_item(&closed));
    let close = close_button(format!("{key}-close"), hint, close, k);
    let (shown, kept, clicked) = (item.clone(), item.clone(), item.clone());
    let card = row()
        .label(label.about.as_str())
        .help(label.about.as_str())
        .on_press(move |app: &mut App| app[&STORE].click_panel_tab(shown.clone()))
        .on_double_press(move |app: &mut App| app[&STORE].open_item(kept.clone(), true))
        .on_secondary_press(move |app: &mut App, press: PointerPress, _: &mut Tx| {
            app[&TABS].open_menu(MenuOf::Tab(clicked.clone(), press.x, press.y));
        });
    Tab {
        key,
        card: movable(card, Moved::Tab(item), &label.title),
        parts,
        note: label.is_preview.then(|| small("Preview", p.muted_foreground)),
        count,
        close: Some(close),
        is_on,
    }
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
        let (name, title, glyph, count) = match &item {
            Some(item) => {
                let label = label(item, false, store, k);
                (key(item), label.title, label.glyph.1, label.count)
            }
            None => {
                let title = store.group().map(|group| group.full_name()).unwrap_or_default();
                (CHAT.into(), title, ink(icon(&icons::TERMINAL, SIZE_ICON), false, &p), 0)
            }
        };
        let row = MenuItem::new(title).key(format!("listed-{name}")).lead(glyph);
        let row = match count {
            0 => row,
            count => row.shortcut(count.to_string()),
        };
        let strip = named(STRIP, id);
        row.on_select_tx(move |app: &mut App, tx: &mut Tx| {
            match item.clone() {
                Some(item) => app[&STORE].click_panel_tab(item),
                None => app[&STORE].set_panel_mode(PanelMode::Chat),
            }
            // The page that is open already can be out of sight too.
            show(app, &strip, &name, tx);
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
        .build_overlay(&for_menu(&k), over);
}
