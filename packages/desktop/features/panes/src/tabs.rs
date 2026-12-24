//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/tabs.rs at 03220b032; changed: Rune's elements,
//! and a tab is moved by how far it is dragged.
//!
//! The row above the conversation: the tabs of the project's sessions and terminals, and the buttons beside them.

use rune::{Cx, Drag, El, Phase, PointerPress, ScrollPos, Tx, icon, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, KitCx as _, MenuEntry, MenuItem};
use vibest_client::store::{PanelMode, STORE, Store, session_of};
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{AgentStatus, Session, environment_down, environment_place, status_label_of};
use vibest_state::panel_tabs::PANEL_TAB_GAP;
use vibest_state::project_tabs::{TabEntry, out_of_sight};
use vibest_state::split_layout::terminal_of;
use vibest_ui::apps::{self, Badge, Card, Row, harness_label, program, row_of};
use vibest_ui::icons;
use vibest_ui::parts::{icon_button, machine_icon, tab_mark, tone};
use vibest_ui::style::{BODY, CHROME_ICON, HIT_BOX, INLINE_ICON, META, RADIUS, TAB_HEIGHT};
use vibest_ui::theme::Palette;

use crate::{MenuOf, PANES, close, opens};

const WIDTH: f32 = 152.0;
const STEP: f32 = WIDTH + PANEL_TAB_GAP;
const PROGRAM_TILE: f32 = 18.0;
const CLOSE_BOX: f32 = 18.0;
const MARK: f32 = 12.0;
/// What stays free of the row to move the window by.
const DRAG_MIN_W: f32 = 24.0;
const BACK_WIDTH: f32 = 180.0;
const STRIP: &str = "session-tabs";
/// The start page's tab, which stands after the others.
const START: &str = "tab-start";

fn name_of(tab: &str) -> String {
    format!("tab-{tab}")
}

/// The tab on screen and its place in the row.
fn selected(store: &Store) -> Option<(String, usize)> {
    let tabs = store.tabs(&store.group()?.key);
    if store.start().is_some() {
        return Some((START.into(), tabs.len()));
    }
    let key = store.tab()?.key();
    let at = tabs.iter().position(|tab| tab.key() == key)?;
    Some((name_of(&key), at))
}

/// Brings the tab that the person chose into view.
pub fn poll(app: &mut App, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let shown = store.group().map(|group| group.key.clone()).zip(selected(store));
    let shown = shown.map(|(project, (tab, _))| (project, tab));
    if app[&PANES].shown == shown {
        return false;
    }
    if let Some((_, tab)) = &shown {
        tx.scroll_into_view_in(STRIP, tab.as_str());
    }
    app[&PANES].shown = shown;
    true
}

/// Puts the tabs of the project on screen and the buttons beside them into a bar.
pub fn view(app: &App, cx: &mut Cx<App>, bar: El) -> El {
    let store = &app[&STORE];
    let Some(group) = store.group() else { return bar };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let tabs = store.tabs(&group.key);
    let (chosen, on) = selected(store).unzip();
    let start = store.start().map(|_| start_tab(&k, &p));
    let count = tabs.len();
    let wide = (count + usize::from(start.is_some())) as f32 * STEP - PANEL_TAB_GAP;
    let strip = row()
        .key(STRIP)
        .role("tablist")
        .label("Tabs")
        .focus_group()
        .no_focus_follows()
        .w(wide.max(0.0))
        .shrink()
        .min_w(0.0)
        .h(TAB_HEIGHT)
        .gap(PANEL_TAB_GAP)
        .scroll_x()
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, tx: &mut Tx| {
            let now = out_of_sight(count, STEP, at.viewport[0], at.offset[0]);
            match app[&PANES].unseen == now {
                true => tx.live_only(),
                false => app[&PANES].unseen = now,
            }
        })
        // The tab on screen stays in view when the row gets narrower.
        .on_layout_tx(move |app: &mut App, [_, _, width, _], tx: &mut Tx| {
            if app[&PANES].row == width {
                return tx.live_only();
            }
            app[&PANES].row = width;
            if let Some(tab) = &chosen {
                tx.scroll_into_view_in(STRIP, tab.as_str());
            }
        })
        .children(on.map(|at| tab_mark(at, STEP, WIDTH, &p).key(format!("mark-{}", group.key))))
        .children(tabs.iter().enumerate().map(|(at, each)| {
            let is_on = on == Some(at);
            tab(app, group, each, at, is_on, &k)
        }))
        .children(start);
    let listed = |of: MenuOf, name: &str, which: &str, count: usize, shown: String| {
        let named = format!("{count} {} {which}", if count == 1 { "tab" } else { "tabs" });
        let button = Button::new(shown).variant(ButtonVariant::GhostMuted);
        let button = button.control_size(ControlSize::Small).help(format!("Tabs {which}"));
        let button = match of {
            MenuOf::Away => button.icon(&icons::ARCHIVE),
            _ => button,
        };
        (count > 0).then(|| opens(app, of, button.build(&k).key(name).label(named), &k))
    };
    let (before, after) = app[&PANES].unseen;
    let before = listed(
        MenuOf::Before,
        "tabs-before",
        "before these",
        before,
        format!("‹ {before}"),
    );
    let after = listed(MenuOf::After, "tabs-after", "after these", after, format!("{after} ›"));
    let add = icon_button(&icons::PLUS, "New session", false).build(&k);
    let add = opens(app, MenuOf::New, add.key("new-session"), &k);
    let away = store.away(&group.key).len();
    let away = listed(MenuOf::Away, "tabs-away", "put away", away, away.to_string());
    let panel = (store.panel_mode() == PanelMode::Hidden).then(|| {
        icon_button(&icons::PANEL_RIGHT, "Show panel", false)
            .on_press(|app: &mut App| app[&STORE].set_panel_mode(PanelMode::Split))
            .build(&k)
            .key("show-panel")
    });
    let starter = store.session().and_then(|shown| store.snapshot().state.starter(shown));
    let back = starter.map(|starter| {
        let (environment_id, id) = (starter.environment_id().to_string(), starter.id().to_string());
        let back = back_button(starter, &k, move |app| app[&STORE].open_session(&environment_id, &id));
        back.key("back-to-starter")
    });
    bar.children(before)
        .child(strip)
        .children(after)
        .child(add)
        .children(away)
        .child(spacer().min_w(DRAG_MIN_W))
        .children(back)
        .children(panel)
}

/// The way from a helper back to the session that started it.
pub fn back_button(starter: &Session, k: &Kit, go: impl Fn(&mut App) + 'static) -> El {
    let title = starter.session.title.clone();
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
fn card(name: &str, about: &str, is_on: bool, p: &Palette) -> El {
    let card = row()
        .key(name)
        .role("tab")
        .label(about)
        .help(about)
        .focusable(true)
        .focus_selected(is_on)
        .preserve_focus_on_press(true)
        .w(WIDTH)
        .h(TAB_HEIGHT)
        .pl(8.0)
        .pr(4.0)
        .gap(6.0)
        .center_y()
        .radius(RADIUS)
        .hover_group();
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

fn start_tab(k: &Kit, p: &Palette) -> El {
    card(START, "New session", true, p)
        .child(icon(&icons::PLUS, INLINE_ICON).color(p.foreground))
        .child(words("New session", true, p))
        .child(close_button(START, |app| app[&STORE].close_start(), k))
        .on_secondary_press(|app: &mut App, at: PointerPress, _: &mut Tx| {
            app[&PANES].open_menu(MenuOf::StartTab(at.x, at.y));
        })
}

/// The tab at this place in the row.
fn tab(app: &App, group: &ProjectGroup, tab: &TabEntry, at: usize, is_on: bool, k: &Kit) -> El {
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
    let chosen = (group.key.clone(), key.clone());
    let renamed = chosen.clone();
    let clicked = key.clone();
    let card = card(&name, &about(store, group, tab), is_on, &p)
        .opacity(if is_down { 0.6 } else { 1.0 })
        .child(apps::stack(&cards(store, group, tab), PROGRAM_TILE, badge, k))
        .child(title)
        .children(marks)
        .child(end)
        .on_press(move |app: &mut App| app[&STORE].select_tab(&chosen.0, &chosen.1))
        .on_double_press(move |app: &mut App| rename(app, &renamed.0, &renamed.1))
        .on_secondary_press(move |app: &mut App, at: PointerPress, _: &mut Tx| {
            app[&PANES].open_menu(MenuOf::Tab(clicked.clone(), at.x, at.y));
        });
    let project = group.key.clone();
    row()
        .key(format!("place-{name}"))
        .child(card)
        .claims_drag_axis(true)
        .on_drag(move |app: &mut App, drag: &mut Drag, _: &mut Tx| {
            if matches!(drag.phase, Phase::Down) {
                drag.data = at as f32;
                return;
            }
            let moved = if drag.cancelled() { 0.0 } else { drag.dx / STEP };
            let place = (drag.data + moved).round().max(0.0) as usize;
            app[&STORE].place_tab(&project, &key, place);
        })
}

/// Asks for the name of a tab.
pub fn rename(app: &mut App, project: &str, tab: &str) {
    let renaming = app[&STORE].renaming_tab(project, tab);
    crate::rename(app, renaming);
}

/// What runs in a pane.
pub fn app_of(store: &Store, group: &ProjectGroup, pane: &str) -> &'static Row {
    if let Some(address) = terminal_of(pane) {
        let argv = store.terminals().and_then(|terminals| terminals.argv(address));
        return program(argv.unwrap_or_default());
    }
    row_of(session_of(group, pane).map_or("", |session| session.session.harness.as_str()))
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
    let (before, after) = app[&PANES].unseen;
    let tabs = match of {
        MenuOf::Before => &tabs[..before.min(tabs.len())],
        MenuOf::After => &tabs[tabs.len().saturating_sub(after)..],
        _ => store.away(&group.key),
    };
    let rows = tabs.iter().map(|tab| {
        let (project, key) = (group.key.clone(), tab.key());
        let app = app_of(store, group, store.splits().of(&key).focused());
        let row = MenuItem::new(tab.label())
            .key(format!("listed-{key}"))
            .lead(apps::tile(app, CHROME_ICON, None, k));
        MenuEntry::item(row.on_select(move |app: &mut App| {
            app[&STORE].select_tab(&project, &key);
            // The tab on screen comes into view too, when the person had scrolled it away.
            app[&PANES].shown = None;
        }))
    });
    rows.collect()
}
