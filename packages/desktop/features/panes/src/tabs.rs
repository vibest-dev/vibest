//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/tabs.rs at 03220b032; changed: Rune's elements,
//! and a tab is dragged to another place in the row, or to a side of a pane (split.rs).
//!
//! The row above the conversation: the tabs of the project's sessions and terminals, and the buttons beside them.

use std::iter::once;

use rune::{Cx, El, PointerPress, Tx, col, icon, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, KitCx as _, MenuEntry, MenuItem, over};
use vibest_client::store::{STORE, Store, session_of};
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{AgentStatus, Session, environment_down, environment_place, status_label_of};
use vibest_state::panel_tabs::PANEL_TAB_GAP;
use vibest_state::places::{FIRST, Moved as Part};
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{SplitLayout, terminal_of};
use vibest_ui::apps::{self, Badge, Row, harness_label, program, row_of};
use vibest_ui::icons;
use vibest_ui::parts::{icon_button, machine_icon, tab_mark, tone};
use vibest_ui::split::movable;
use vibest_ui::style::{
    BUTTON_ICON_XS_SIZE, RADIUS_MD, SIZE_BAR, SIZE_ICON, SIZE_ICON_SM, TAB_HEIGHT, TEXT_SM, TEXT_XS,
};
use vibest_ui::tab_row::{lists, scrolls, short_tabs, takes_between, unseen};
use vibest_ui::theme::Palette;

use crate::peek::pane_of;
use crate::split::Moved;
use crate::{MenuOf, PANES, close, opens, switch};

const USUAL_WIDTH: f32 = 152.0;
/// A narrower tab has room for its tile alone.
const TILE_ONLY: f32 = 56.0;
/// A narrower pane combines its overflow controls.
const SHORT_BAR: f32 = 300.0;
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

fn strip_of(project: &str, id: &str) -> String {
    match id {
        FIRST => format!("session-tabs-{project}"),
        _ => format!("session-tabs-{project}-{id}"),
    }
}

fn selected(store: &Store, project: &str, id: &str) -> Option<(String, usize)> {
    let row = store.terminal_layout(project).and_then(|layout| layout.places.get(id));
    if store.start_in(project).is_some() && store.focused_row(project) == id {
        return Some((START.into(), row.map_or(0, |row| row.tabs.len())));
    }
    let row = row?;
    let key = row.current()?.key();
    let at = row.tabs.iter().position(|tab| tab.key() == key)?;
    Some((name_of(&key), at))
}

pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let projects = store.shown_projects();
    let mut shown = vec![];
    for (project, _) in projects.iter().flat_map(SplitLayout::shown) {
        if let Some(layout) = store.terminal_layout(project) {
            for (id, _) in layout.tree.shown() {
                if let Some((tab, _)) = selected(store, project, id) {
                    shown.push((strip_of(project, id), tab));
                }
            }
        }
    }
    let before = &app[&PANES].shown;
    if *before == shown {
        return false;
    }
    for (strip, tab) in shown.iter().filter(|each| !before.contains(each)) {
        tx.scroll_into_view_in(strip.as_str(), tab.as_str());
    }
    app[&PANES].shown = shown;
    true
}

pub(crate) fn keep_in_view(app: &mut App) {
    let store = &app[&STORE];
    if let Some(group) = store.group() {
        let used = strip_of(&group.key, store.focused_row(&group.key));
        app[&PANES].shown.retain(|(strip, _)| *strip != used);
    }
}

/// The tabs and controls, and how much height they take from the terminal.
pub fn view(
    app: &App,
    cx: &mut Cx<App>,
    group: &ProjectGroup,
    id: &str,
    bar: El,
    wide: f32,
    ends: Vec<El>,
) -> (El, f32) {
    let store = &app[&STORE];
    let project = group.key.as_str();
    let name = strip_of(project, id);
    let free = format!("{name}-free");
    let layout = store.terminal_layout(project);
    let row_here = layout.and_then(|layout| layout.places.get(id));
    let divided = layout.is_some_and(|layout| layout.tree.is_split() && layout.tree.zoomed().is_none());
    let opens = |app: &App, project: &str, of, button, k: &Kit| opens(app, project, id, of, button, k);
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let tabs = row_here.map_or(&[][..], |row| row.tabs.as_slice());
    let chosen = selected(store, project, id);
    let on = chosen.as_ref().map(|(_, at)| *at);
    let count = tabs.len();
    let has_start = store.start_in(project).is_some() && store.focused_row(project) == id;
    let all = count + usize::from(has_start);
    // What is free beside the row is there for its tabs too.
    let laid_out = |part: &str, unknown| cx.layout_size(part).map_or(unknown, |[width, _]| width);
    let is_short = wide < SHORT_BAR;
    let is_beside = store.shown_projects().is_some_and(|projects| projects.is_split());
    // Leave enough room to see a second tab beside the overflow button.
    let switch_width = if all > 2 { 480.0 } else { 380.0 };
    let has_words = wide >= switch_width && !is_beside;
    let stacked = wide < 225.;
    let least = if is_short && !divided { 0. } else { DRAG_MIN_W };
    let bar = if stacked { bar.gap(0.) } else { bar };
    let room = laid_out(&name, f32::INFINITY) + laid_out(&free, 0.0) - least;
    let (width, strip_width) = short_tabs(room, all, USUAL_WIDTH);
    let step = width + PANEL_TAB_GAP;
    let start = has_start.then(|| start_tab(width, &k, &p));
    let strip = row()
        .role("tablist")
        .label("Tabs")
        .focus_group()
        .no_focus_follows()
        .w(strip_width)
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
        .children(unseen(app, &name).line(step, strip_width, &p));
    let strip = scrolls(strip, &name, count, step, chosen);
    let [before, after] = match is_short {
        true => [None, unseen(app, &name).combined_button("tabs-hidden", &k)],
        false => unseen(app, &name).buttons("tabs", &k),
    };
    let which = if is_short { MenuOf::Hidden } else { MenuOf::After };
    let before = before.map(|button| opens(app, project, MenuOf::Before, button, &k));
    let after = after.map(|button| opens(app, project, which, button, &k));
    let add = icon_button(&icons::PLUS, "New session", false).build(&k);
    let add_key = if id == FIRST {
        "new-session".to_string()
    } else {
        format!("new-session-{id}")
    };
    let add = opens(app, project, MenuOf::New, add.key(add_key), &k);
    let away = store.away(project).len();
    let button = Button::new(away.to_string()).icon(&icons::ARCHIVE);
    let away = lists(button, "tabs-away", "put away", away, &k);
    let away = away.map(|button| opens(app, project, MenuOf::Away, button, &k));
    let tab = row_here.and_then(|row| row.current()).filter(|_| !has_start);
    let session = tab.and_then(|tab| store.session_in(group, tab));
    let starter = session.and_then(|shown| store.snapshot().state.starter(shown));
    let back = starter.map(|starter| {
        let (environment_id, id) = (starter.environment_id().to_string(), starter.id().to_string());
        let back = back_button(store, starter, &k, move |app| {
            app[&STORE].open_session(&environment_id, &id)
        });
        back.key("back-to-starter")
    });
    let switch = tab.and_then(|tab| match has_words {
        true => switch(app, &tab.key(), &k),
        false => small_switch(app, &tab.key(), &k),
    });
    let grip = spacer().key(free).h(TAB_HEIGHT).min_w(least);
    let grip = if divided {
        let moved = Moved {
            project: project.to_owned(),
            part: Part::Place(id.into()),
        };
        movable(grip.help("Drag to move this panel"), moved, "Move panel")
    } else {
        grip
    };
    let project = group.key.clone();
    let own = move |_: &App, moved: &Moved| moved.project == project && matches!(moved.part, Part::Tab(_));
    let target = id.to_string();
    let put = move |app: &mut App, moved: &Moved, at, tx: &mut Tx| {
        if let Part::Tab(tab) = &moved.part {
            app[&STORE].put_tab(&moved.project, tab, &target, at);
            keep_in_view(app);
            crate::focus(app, tx);
        }
    };
    let line = takes_between(bar, &name, count, step, own, put)
        .children(before)
        .child(strip)
        .children(after);
    if stacked {
        let line = line.children(away).child(grip);
        let buttons: Vec<_> = once(add).chain(switch).chain(ends).chain(back).collect();
        let across = (wide / BUTTON_ICON_XS_SIZE).floor().max(1.) as usize;
        let height = buttons.len().div_ceil(across) as f32 * BUTTON_ICON_XS_SIZE;
        let tools = row()
            .w_full()
            .h(height)
            .center()
            .flex_wrap()
            .children(buttons.into_iter().map(|button| button.w(BUTTON_ICON_XS_SIZE)));
        let above = SIZE_BAR + height;
        return (col().w_full().h(above).child(line).child(tools), above);
    }
    let line = line
        .child(add)
        .children(away)
        .child(grip)
        .children(back)
        .children(switch)
        .children(ends);
    (line, SIZE_BAR)
}

pub fn small_switch(app: &App, pane: &str, k: &Kit) -> Option<El> {
    let store = &app[&STORE];
    let is_chat = store.is_chat(pane);
    let (glyph, label, name) = match is_chat {
        true => (&icons::TERMINAL, "Show terminal", "pane-terminal"),
        false => (&icons::MESSAGE_SQUARE, "Show chat", "pane-chat"),
    };
    let shown = pane.to_string();
    let button =
        icon_button(glyph, label, false).on_press(move |app: &mut App| app[&STORE].switch_chat(&shown, !is_chat));
    store
        .has_chat(pane)
        .then(|| button.build(k).key(format!("{name}-{pane}")))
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
        .label_with(move |_, ink| text(title).font(TEXT_XS).color(ink).truncate().shrink().min_w(0.0))
        .on_press(move |app: &mut App| go(app));
    button.build(k).shrink().min_w(BUTTON_ICON_XS_SIZE).max_w(BACK_WIDTH)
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
        .radius(RADIUS_MD)
        .hover_group();
    let card = if width < TILE_ONLY {
        card.center()
    } else {
        card.pl(8.0).pr(4.0)
    };
    if is_on { card } else { card.hover_fill(p.accent) }
}

fn words(title: &str, is_on: bool, p: &Palette) -> El {
    let tone = if is_on { p.foreground } else { p.muted_foreground };
    let words = text(title).font(TEXT_SM).color(tone).group_color(p.foreground);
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
        .child(icon(&icons::PLUS, SIZE_ICON_SM).color(p.foreground))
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
    let quiet = if is_on { p.muted_foreground } else { p.dim };
    let is_down = environment_down(state, on).is_some();
    let status = store.status_of(&key).unwrap_or(AgentStatus::Idle);
    let badge = status_label_of(status).map(|_| Badge {
        state: tone(status, &p),
        ring: if is_on {
            over(p.selected, p.background)
        } else {
            p.background
        },
        waits: status == AgentStatus::Blocked,
    });
    let title = words(tab.label(), is_on, &p);
    let title = match is_down || store.has_ended(&key) {
        true => title.color(p.dim),
        false => title,
    };
    let is_pinned = store.pinned(&key) == Some(true);
    let marks = is_pinned.then(|| icon(&icons::PIN, MARK).color(quiet));
    // A tab that can close says so under the pointer, and when it is selected, unless its machine stands there.
    let machine = environment_place(state, on).label.map(|_| {
        let machine = icon(machine_icon(store.machine_kind(on)), SIZE_ICON_SM).color(quiet);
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
        part: Part::Tab(tab.clone()),
    };
    let card = card(&name, &about(store, group, tab), width, is_on, &p)
        .opacity(if is_down { 0.6 } else { 1.0 })
        .child(apps::tile(app_of(store, group, &key), PROGRAM_TILE, badge, k))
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

/// Lists tabs that do not show in the row, to choose one.
pub fn listed(app: &App, of: &MenuOf, k: &Kit) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let Some(group) = store.group() else { return vec![] };
    let tabs = store.tabs(&group.key);
    let unseen = unseen(app, &strip_of(&group.key, store.focused_row(&group.key)));
    let tabs = match of {
        MenuOf::Before => [unseen.before(tabs), &[]],
        MenuOf::After => [&[], unseen.after(tabs)],
        MenuOf::Hidden => [unseen.before(tabs), unseen.after(tabs)],
        _ => [store.away(&group.key), &[]],
    };
    let rows = tabs.into_iter().flatten().map(|tab| {
        let (project, key) = (group.key.clone(), tab.key());
        let app = app_of(store, group, &key);
        let row = MenuItem::new(tab.label())
            .key(format!("listed-{key}"))
            .lead(apps::tile(app, SIZE_ICON, None, k));
        MenuEntry::item(row.on_select(move |app: &mut App| {
            app[&STORE].select_tab(&project, &key);
            keep_in_view(app);
        }))
    });
    rows.collect()
}
