//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/tabs.rs at 03220b032; changed: Rune's elements,
//! and a tab is dragged to another place in the row, or to a side of a pane (split.rs).
//!
//! The row above the conversation: the tabs of the project's sessions and terminals, and the buttons beside them.

use std::iter::once;

use rune::{Cx, El, PointerPress, Tx, icon, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, KitCx as _, MenuEntry, MenuItem};
use vibest_client::store::{STORE, Store, session_of};
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{AgentStatus, Session, environment_down, environment_place, status_label_of};
use vibest_state::panel_tabs::PANEL_TAB_GAP;
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{SplitLayout, terminal_of};
use vibest_ui::apps::{self, Badge, Card, Row, harness_label, program, row_of};
use vibest_ui::icons;
use vibest_ui::parts::{icon_button, machine_icon, tab_mark, tone};
use vibest_ui::split::movable;
use vibest_ui::style::{BODY, CHROME_ICON, HIT_BOX, INLINE_ICON, META, RADIUS, TAB_HEIGHT};
use vibest_ui::tab_row::{lists, scrolls, short_tabs, takes_between, unseen};
use vibest_ui::theme::Palette;

use crate::pane_head::small_switch;
use crate::peek::pane_of;
use crate::split::Moved;
use crate::{MenuOf, PANES, close, opens, switch};

const USUAL_WIDTH: f32 = 152.0;
/// A narrower tab has room for its tile alone.
const TILE_ONLY: f32 = 56.0;
/// A narrower pane has no room for its project's name, nor to move the window by.
pub(crate) const SHORT_BAR: f32 = 300.0;
const PROGRAM_TILE: f32 = 18.0;
const CLOSE_BOX: f32 = 18.0;
const MARK: f32 = 12.0;
/// What stays free of the row to move the window by.
const DRAG_MIN_W: f32 = 24.0;
const BACK_WIDTH: f32 = 180.0;
/// The start page's tab, which stands after the others.
const START: &str = "tab-start";

fn name_of(tab: &str) -> String {
    format!("tab-{tab}")
}

fn strip_of(project: &str) -> String {
    format!("session-tabs-{project}")
}

/// The tab that a project shows and its place in the row.
pub(crate) fn selected(store: &Store, project: &str) -> Option<(String, usize)> {
    let tabs = store.tabs(project);
    if store.start_in(project).is_some() {
        return Some((START.into(), tabs.len()));
    }
    let key = store.tab_in(project)?.key();
    let at = tabs.iter().position(|tab| tab.key() == key)?;
    Some((name_of(&key), at))
}

/// Brings the tabs that the person chose into view.
pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let projects = store.shown_projects();
    let projects = projects.iter().flat_map(SplitLayout::shown);
    let shown = projects.filter_map(|(project, _)| Some((project.to_string(), selected(store, project)?.0)));
    let shown: Vec<(String, String)> = shown.collect();
    let before = &app[&PANES].shown;
    if *before == shown {
        return false;
    }
    for (project, tab) in shown.iter().filter(|each| !before.contains(each)) {
        tx.scroll_into_view_in(strip_of(project), tab.as_str());
    }
    app[&PANES].shown = shown;
    true
}

/// Brings the tab on screen into view again: it was moved, or chosen after the person had scrolled it away.
pub(crate) fn keep_in_view(app: &mut App) {
    let used = app[&STORE].group().map(|group| group.key.clone());
    app[&PANES].shown.retain(|(project, _)| Some(project) != used.as_ref());
}

/// Puts the tabs of a project and the buttons beside them into a bar this wide, which has these at its `ends`.
pub fn view(app: &App, cx: &mut Cx<App>, group: &ProjectGroup, bar: El, wide: f32, ends: Vec<El>) -> El {
    let store = &app[&STORE];
    let project = group.key.as_str();
    let (name, free) = (strip_of(project), format!("session-tabs-free-{project}"));
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let tabs = store.tabs(&group.key);
    let chosen = selected(store, project);
    let on = chosen.as_ref().map(|(_, at)| *at);
    let count = tabs.len();
    let has_start = store.start_in(project).is_some();
    let all = count + usize::from(has_start);
    // What is free beside the row is there for its tabs too.
    let laid_out = |part: &str, unknown| cx.layout_size(part).map_or(unknown, |[width, _]| width);
    let is_short = wide < SHORT_BAR;
    let least = if is_short { 0.0 } else { DRAG_MIN_W };
    let room = laid_out(&name, f32::INFINITY) + laid_out(&free, 0.0) - least;
    let (width, wide) = short_tabs(room, all, USUAL_WIDTH);
    let step = width + PANEL_TAB_GAP;
    let start = has_start.then(|| start_tab(width, &k, &p));
    let strip = row()
        .role("tablist")
        .label("Tabs")
        .focus_group()
        .no_focus_follows()
        .w(wide)
        .shrink()
        .min_w(if is_short { TAB_HEIGHT } else { 0.0 })
        .h(TAB_HEIGHT)
        .gap(PANEL_TAB_GAP)
        // Tabs of another width have their mark in place at once.
        .children(on.map(|at| tab_mark(at, step, width, &p).key(format!("mark-{}-{width}", group.key))))
        .children(tabs.iter().enumerate().map(|(at, each)| {
            let is_on = on == Some(at);
            tab(app, group, each, width, is_on, &k)
        }))
        .children(start)
        .children(unseen(app, &name).line(step, wide, &p));
    let strip = scrolls(strip, &name, count, step, chosen);
    let [before, after] = match is_short {
        true => [None, unseen(app, &name).combined_button("tabs-hidden", &k)],
        false => unseen(app, &name).buttons("tabs", &k),
    };
    let which = if is_short { MenuOf::Hidden } else { MenuOf::After };
    let before = before.map(|button| opens(app, project, MenuOf::Before, button, &k));
    let after = after.map(|button| opens(app, project, which, button, &k));
    let add = icon_button(&icons::PLUS, "New session", false).build(&k);
    let add = opens(app, project, MenuOf::New, add.key("new-session"), &k);
    let away = store.away(project).len();
    let button = Button::new(away.to_string()).icon(&icons::ARCHIVE);
    let away = lists(button, "tabs-away", "put away", away, &k);
    let away = away.map(|button| opens(app, project, MenuOf::Away, button, &k));
    let tab = store.tab_in(project);
    let session = tab.and_then(|tab| store.session_in(group, tab));
    let starter = session.and_then(|shown| store.snapshot().state.starter(shown));
    let back = starter.map(|starter| {
        let (environment_id, id) = (starter.environment_id().to_string(), starter.id().to_string());
        let back = back_button(store, starter, &k, move |app| {
            app[&STORE].open_session(&environment_id, &id)
        });
        back.key("back-to-starter")
    });
    // In a split tab each pane has its own, in the line over it.
    let alone = tab.map(|tab| store.splits().of(&tab.key()));
    let alone = alone.filter(|layout| !layout.is_split());
    let is_beside = store.shown_projects().is_some_and(|projects| projects.is_split());
    let is_narrow = is_beside || app[&PANES].room.0 < 380.0;
    let switch = alone.and_then(|layout| match is_narrow {
        true => small_switch(app, layout.focused(), &k),
        false => switch(app, layout.focused(), &k),
    });
    let project = group.key.clone();
    let is_own = move |_: &App, moved: &Moved| moved.project == project;
    takes_between(bar, &name, count, step, is_own, drop)
        .children(before)
        .child(strip)
        .children(after)
        .child(add)
        .children(away)
        .child(spacer().key(free).min_w(least))
        .children(back)
        .children(switch)
        .children(ends)
}

/// Puts a tab between two others, or gives a pane a tab of its own there.
fn drop(app: &mut App, moved: &Moved, at: usize, _: &mut Tx) {
    let store = &mut app[&STORE];
    if let Some(pane) = &moved.pane {
        return store.own_tab(&moved.project, pane, Some(at));
    }
    let from = store.tabs(&moved.project).iter().position(|tab| tab.key() == moved.tab);
    // It leaves the place it had.
    let to = at - usize::from(from.is_some_and(|from| from < at));
    store.place_tab(&moved.project, &moved.tab, to);
    if store.tab().is_some_and(|tab| tab.key() == moved.tab) {
        keep_in_view(app);
    }
}

/// The way from a helper back to the session that started it, which is called as its tab is.
pub fn back_button(store: &Store, starter: &Session, k: &Kit, go: impl Fn(&mut App) + 'static) -> El {
    let tab = store.terminal_at(&pane_of(starter));
    let title = tab.map_or_else(|| starter.session.title.clone(), |(_, title)| title);
    let button = Button::new(format!("Back to {title}"))
        .variant(ButtonVariant::GhostMuted)
        .control_size(ControlSize::Small)
        .icon(&icons::CHEVRON_LEFT)
        .help(format!("Back to {title}"))
        .label_with(move |_, ink| text(title).font(META).color(ink).truncate().shrink().min_w(0.0))
        .on_press(move |app: &mut App| go(app));
    button.build(k).shrink().min_w(HIT_BOX).max_w(BACK_WIDTH)
}

/// What a tab is, for its hint and a screen reader: the harness, the title, the machine, and why it does not go on.
fn about(store: &Store, group: &ProjectGroup, tab: &TabEntry) -> String {
    let state = &store.snapshot().state;
    let (key, title, on) = (tab.key(), tab.label(), tab.environment_id());
    let name = match session_of(group, &key) {
        Some(session) => format!("{} · {title}", harness_label(&session.session.harness)),
        None => title.to_string(),
    };
    let name = match environment_place(state, on).label.filter(|label| label != on) {
        Some(label) => format!("{name} on {label}"),
        None => name,
    };
    match environment_down(state, on) {
        Some(why) => format!("{name}: {why}"),
        None if store.has_ended(&key) => format!("{name}: ended"),
        None => name,
    }
}

/// The shape of a tab. The mark is under the one that is selected. The arrows go along the row, Enter opens.
fn card(name: &str, about: &str, width: f32, is_on: bool, p: &Palette) -> El {
    let card = row()
        .key(name)
        .role("tab")
        .label(about)
        .help(about)
        .focusable(true)
        .focus_selected(is_on)
        .preserve_focus_on_press(true)
        .w(width)
        .h(TAB_HEIGHT)
        .gap(6.0)
        .center_y()
        .radius(RADIUS)
        .hover_group();
    let card = if width < TILE_ONLY {
        card.center()
    } else {
        card.pl(8.0).pr(4.0)
    };
    if is_on { card } else { card.hover_fill(p.hover) }
}

fn words(title: &str, is_on: bool, p: &Palette) -> El {
    let tone = if is_on { p.foreground } else { p.muted };
    let words = text(title).font(BODY).color(tone).group_color(p.foreground);
    words.truncate().grow(1.0).shrink().min_w(0.0)
}

fn close_button(name: &str, press: impl Fn(&mut App) + 'static, k: &Kit) -> El {
    icon_button(&icons::X, "Close tab", false)
        .control_size(ControlSize::Mini)
        .side(CLOSE_BOX)
        .on_press(press)
        .build(k)
        .key(format!("close-{name}"))
        .focus_group_item(false)
}

fn start_tab(width: f32, k: &Kit, p: &Palette) -> El {
    card(START, "New session", width, true, p)
        .child(icon(&icons::PLUS, INLINE_ICON).color(p.foreground))
        .children((width >= TILE_ONLY).then(|| words("New session", true, p)))
        .children((width >= TILE_ONLY).then(|| close_button(START, |app| app[&STORE].close_start(), k)))
        .on_secondary_press(|app: &mut App, at: PointerPress, _: &mut Tx| {
            app[&PANES].open_menu(MenuOf::StartTab(at.x, at.y));
        })
}

fn tab(app: &App, group: &ProjectGroup, tab: &TabEntry, width: f32, is_on: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let (key, on) = (tab.key(), tab.environment_id());
    let name = name_of(&key);
    let quiet = if is_on { p.muted } else { p.dim };
    let is_down = environment_down(state, on).is_some();
    let status = store.tab_status(&key);
    let badge = status_label_of(status).map(|_| Badge {
        state: tone(status, &p),
        ring: if is_on { p.selected } else { p.background },
        waits: status == AgentStatus::Blocked,
    });
    let title = words(tab.label(), is_on, &p);
    let title = match is_down || store.has_ended(&key) {
        true => title.color(p.dim),
        false => title,
    };
    let is_pinned = store.pinned(&key) == Some(true);
    let is_zoomed = store.splits().of(&key).zoomed().is_some();
    let marks = [(&icons::PIN, is_pinned), (&icons::ZOOM, is_zoomed)].into_iter();
    let marks = marks
        .filter(|(_, is_so)| *is_so)
        .map(|(glyph, _)| icon(glyph, MARK).color(quiet));
    // A tab that can close says so under the pointer, and when it is selected, unless its machine stands there.
    let machine = environment_place(state, on).label.map(|_| {
        let machine = icon(machine_icon(store.machine_kind(on)), INLINE_ICON).color(quiet);
        machine.group_opacity(1.0, if tab.closable() { 0.0 } else { 1.0 })
    });
    let shows_close = is_on && machine.is_none();
    let close = tab.closable().then(|| {
        let (project, key) = (group.key.clone(), key.clone());
        let press = move |app: &mut App| {
            let closing = app[&STORE].close_tabs(&project, std::slice::from_ref(&key));
            close(app, closing);
        };
        let button = close_button(&name, press, k).absolute(0.0, 0.0);
        button.group_opacity(if shows_close { 1.0 } else { 0.0 }, 1.0)
    });
    let end = row()
        .size(CLOSE_BOX, CLOSE_BOX)
        .center()
        .children(machine)
        .children(close);
    let beside = (width >= TILE_ONLY).then(|| once(title).chain(marks).chain(once(end)));
    let chosen = (group.key.clone(), key.clone());
    let renamed = chosen.clone();
    let clicked = key.clone();
    let moved = Moved {
        project: group.key.clone(),
        tab: key.clone(),
        pane: None,
    };
    let card = card(&name, &about(store, group, tab), width, is_on, &p)
        .opacity(if is_down { 0.6 } else { 1.0 })
        .child(apps::stack(&cards(store, group, tab), PROGRAM_TILE, badge, k))
        .children(beside.into_iter().flatten())
        .on_press(move |app: &mut App| app[&STORE].select_tab(&chosen.0, &chosen.1))
        .on_double_press(move |app: &mut App| rename(app, &renamed.0, &renamed.1))
        .on_secondary_press(move |app: &mut App, at: PointerPress, _: &mut Tx| {
            app[&PANES].open_menu(MenuOf::Tab(clicked.clone(), at.x, at.y));
        });
    movable(card, moved, tab.label())
}

/// Asks for the name of a tab.
pub fn rename(app: &mut App, project: &str, tab: &str) {
    let renaming = app[&STORE].renaming_tab(project, tab);
    crate::rename(app, renaming);
}

/// What runs in a pane.
pub fn app_of(store: &Store, group: &ProjectGroup, pane: &str) -> &'static Row {
    if terminal_of(pane).is_some() {
        return terminal_app(store, pane);
    }
    row_of(session_of(group, pane).map_or("", |session| session.session.harness.as_str()))
}

/// What runs in the pane of a terminal without a session.
pub fn terminal_app(store: &Store, pane: &str) -> &'static Row {
    let argv = store.terminals().zip(terminal_of(pane));
    program(
        argv.and_then(|(terminals, address)| terminals.argv(address))
            .unwrap_or_default(),
    )
}

/// What runs in the panes of a tab, the one with the keyboard in front.
fn cards(store: &Store, group: &ProjectGroup, tab: &TabEntry) -> Vec<Card> {
    let layout = store.splits().of(&tab.key());
    let panes = layout.recent();
    panes
        .map(|pane| (pane.to_string(), app_of(store, group, pane)))
        .collect()
}

/// Lists tabs that do not show in the row, to choose one.
pub fn listed(app: &App, of: &MenuOf, k: &Kit) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let Some(group) = store.group() else { return vec![] };
    let tabs = store.tabs(&group.key);
    let unseen = unseen(app, &strip_of(&group.key));
    let tabs = match of {
        MenuOf::Before => [unseen.before(tabs), &[]],
        MenuOf::After => [&[], unseen.after(tabs)],
        MenuOf::Hidden => [unseen.before(tabs), unseen.after(tabs)],
        _ => [store.away(&group.key), &[]],
    };
    let rows = tabs.into_iter().flatten().map(|tab| {
        let (project, key) = (group.key.clone(), tab.key());
        let app = app_of(store, group, store.splits().of(&key).focused());
        let row = MenuItem::new(tab.label())
            .key(format!("listed-{key}"))
            .lead(apps::tile(app, CHROME_ICON, None, k));
        MenuEntry::item(row.on_select(move |app: &mut App| {
            app[&STORE].select_tab(&project, &key);
            keep_in_view(app);
        }))
    });
    rows.collect()
}
