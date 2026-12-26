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
use vibest_state::places::{FIRST, Moved as Part};
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{SplitLayout, terminal_of};
use vibest_ui::apps::{self, Badge, Row, harness_label, program, row_of};
use vibest_ui::icons;
use vibest_ui::parts::{icon_button, machine_icon, tone};
use vibest_ui::split::movable;
use vibest_ui::style::{
    BUTTON_ICON_XS_SIZE, INLINE_GAP_TIGHT, SIZE_BAR, SIZE_ICON, SIZE_ICON_SM, SIZE_ICON_XS, SIZE_TILE_SM, TAB_HEIGHT,
    TAB_TYPOGRAPHY, TEXT_XS,
};
use vibest_ui::tab_row::{Places, Tab, close_button, is_tight, lists, name, show, strip, takes_between, unseen};
use vibest_ui::theme::Palette;

use crate::peek::pane_of;
use crate::split::Moved;
use crate::{MenuOf, PANES, close, opens};

/// A narrower pane combines its overflow controls.
const SHORT_BAR: f32 = 300.0;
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
    let new: Vec<_> = shown.iter().filter(|each| !before.contains(each)).collect();
    for (strip, tab) in new {
        show(app, strip, tab, tx);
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
    let listed = format!("{name}-lists");
    let layout = store.terminal_layout(project);
    let row_here = layout.and_then(|layout| layout.places.get(id));
    let divided = layout.is_some_and(|layout| layout.tree.is_split() && layout.tree.zoomed().is_none());
    let opens = |app: &App, project: &str, of, button, k: &Kit| opens(app, project, id, of, button, k);
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let tabs = row_here.map_or(&[][..], |row| row.tabs.as_slice());
    let on = selected(store, project, id).map(|(_, at)| at);
    let count = tabs.len();
    let has_start = store.start_in(project).is_some() && store.focused_row(project) == id;
    // What is free beside the row is there for its tabs too.
    let laid_out = |part: &str, unknown| cx.layout_size(part).map_or(unknown, |[width, _]| width);
    let is_short = wide < SHORT_BAR;
    let stacked = wide < 225.;
    let least = if is_short && !divided { 0. } else { DRAG_MIN_W };
    let gap = if stacked { 0. } else { INLINE_GAP_TIGHT };
    let beside = laid_out(&free, 0.0) - least;
    let room = laid_out(&name, f32::INFINITY) + beside;
    let with_lists = laid_out(&listed, f32::INFINITY) + beside;
    let start = has_start.then(|| start_tab(&k, &p));
    let drawn = tabs.iter().enumerate();
    let drawn = drawn.map(|(at, each)| tab(app, group, each, on == Some(at), &k));
    let drawn: Vec<Tab> = drawn.chain(start).collect();
    let is_tight = is_tight(with_lists, if is_short { 1 } else { 2 }, drawn.len());
    let places = Places::new(room, is_tight, &drawn);
    let (strip, unseen) = strip(app, &name, places, drawn, &p);
    let shortest = if is_short { TAB_HEIGHT } else { 0.0 };
    let strip = strip.label("Tabs").min_w(shortest);
    let [before, after] = match is_short {
        true => [None, unseen.combined_button("tabs-hidden", &k)],
        false => unseen.buttons("tabs", &k),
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
    let switch = tab.and_then(|tab| switch(app, &tab.key(), &k));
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
    let strip = row()
        .key(listed)
        .shrink()
        .min_w(shortest)
        .gap(gap)
        .center_y()
        .children(before)
        .child(strip)
        .children(after);
    let line = takes_between(bar.gap(gap), &name, count, own, put).child(strip);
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

/// The button that shows the conversation of a session in place of its terminal, or the terminal again. Its icon and its
/// name are of what a press leads to. None where there is no session.
fn switch(app: &App, pane: &str, k: &Kit) -> Option<El> {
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

fn start_tab(k: &Kit, p: &Palette) -> Tab {
    let title = "New session";
    let close = |app: &mut App| app[&STORE].close_start();
    let card = row().label(title).help(title);
    Tab {
        key: START.into(),
        card: card.on_secondary_press(|app: &mut App, at: PointerPress, _: &mut Tx| {
            app[&PANES].open_menu(MenuOf::StartTab(at.x, at.y));
        }),
        parts: vec![
            (SIZE_ICON, icon(&icons::PLUS, SIZE_ICON).color(p.foreground)),
            name(title, TAB_TYPOGRAPHY, p.foreground, p),
        ],
        note: None,
        close: Some(close_button(format!("close-{START}"), "Close tab", close, k)),
        is_on: true,
    }
}

fn tab(app: &App, group: &ProjectGroup, tab: &TabEntry, is_on: bool, k: &Kit) -> Tab {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let (key, on) = (tab.key(), tab.environment_id());
    let name_here = name_of(&key);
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
    let ink = if is_down || store.has_ended(&key) {
        quiet
    } else if is_on {
        p.foreground
    } else {
        p.muted_foreground
    };
    let mut parts = vec![
        (
            SIZE_TILE_SM,
            apps::tile(app_of(store, group, &key), SIZE_TILE_SM, badge, k),
        ),
        name(tab.label(), TAB_TYPOGRAPHY, ink, &p),
    ];
    if store.pinned(&key) == Some(true) {
        parts.push((SIZE_ICON_XS, icon(&icons::PIN, SIZE_ICON_XS).color(quiet)));
    }
    if environment_place(state, on).label.is_some() {
        let machine = machine_icon(store.machine_kind(on));
        parts.push((SIZE_ICON_SM, icon(machine, SIZE_ICON_SM).color(quiet)));
    }
    let close = tab.closable().then(|| {
        let (project, key) = (group.key.clone(), key.clone());
        let press = move |app: &mut App| {
            let closing = app[&STORE].close_tabs(&project, std::slice::from_ref(&key));
            close(app, closing);
        };
        close_button(format!("close-{name_here}"), "Close tab", press, k)
    });
    let chosen = (group.key.clone(), key.clone());
    let renamed = chosen.clone();
    let moved = Moved {
        project: group.key.clone(),
        part: Part::Tab(tab.clone()),
    };
    let about = about(store, group, tab);
    let card = row()
        .label(about.as_str())
        .help(about.as_str())
        .opacity(if is_down { 0.6 } else { 1.0 })
        .on_press(move |app: &mut App| app[&STORE].select_tab(&chosen.0, &chosen.1))
        .on_double_press(move |app: &mut App| rename(app, &renamed.0, &renamed.1))
        .on_secondary_press(move |app: &mut App, at: PointerPress, _: &mut Tx| {
            app[&PANES].open_menu(MenuOf::Tab(key.clone(), at.x, at.y));
        });
    Tab {
        key: name_here,
        card: movable(card, moved, tab.label()),
        parts,
        note: None,
        close,
        is_on,
    }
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
    let unseen = unseen(app, &strip_of(&group.key, store.focused_row(&group.key)));
    // None is the tab of the start page.
    let start = store.start_in(&group.key).map(|_| None);
    let tabs: Vec<Option<&TabEntry>> = store.tabs(&group.key).iter().map(Some).chain(start).collect();
    let tabs = match of {
        MenuOf::Before => unseen.before(&tabs).to_vec(),
        MenuOf::After => unseen.after(&tabs).to_vec(),
        MenuOf::Hidden => [unseen.before(&tabs), unseen.after(&tabs)].concat(),
        _ => store.away(&group.key).iter().map(Some).collect(),
    };
    let rows = tabs.into_iter().map(|tab| {
        let Some(tab) = tab else {
            let row = MenuItem::new("New session").key(format!("listed-{START}"));
            return MenuEntry::item(row.lead(icon(&icons::PLUS, SIZE_ICON)).on_select(keep_in_view));
        };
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
