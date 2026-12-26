//! A terminal panel shows one conversation. The project in the sidebar owns the choices.

use rune::{Cursor, Cx, El, PointerPress, Tx, col, icon, row, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, KitCx as _, MenuEntry, MenuItem};
use vibest_client::store::{STORE, Store, session_of};
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::model::{AgentStatus, Session, environment_down, environment_place};
use vibest_state::places::Moved as Part;
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::terminal_of;
use vibest_ui::apps::{self, Row, harness_label, program, row_of};
use vibest_ui::parts::{icon_button, status_word};
use vibest_ui::split::{between, movable};
use vibest_ui::style::{
    BUTTON_ICON_XS_SIZE, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_SM, SIDEBAR_MENU_BUTTON_HEIGHT, SIZE_BAR, SIZE_ICON,
    SIZE_ICON_SM, SIZE_ICON_XS, SIZE_TILE_SM, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::tab_row::close_button;
use vibest_ui::theme::Palette;
use vibest_ui::{hover, icons};

use crate::peek::pane_of;
use crate::split::Moved;
use crate::{MenuOf, PANES, close, new_menu, opens};

const BACK_WIDTH: f32 = 180.;

fn root<'a>(store: &'a Store, pane: &str) -> Option<&'a Session> {
    let state = &store.snapshot().state;
    let mut root = store.parent_of(pane)?;
    while let Some(parent) = state.starter(root) {
        root = parent;
    }
    Some(root)
}

fn label(name: &str, p: &Palette) -> El {
    text(name)
        .font(TEXT_SM)
        .color(p.foreground)
        .truncate()
        .min_w(0.)
        .shrink()
}

fn machine(store: &Store, tab: &TabEntry, p: &Palette) -> Option<El> {
    environment_place(&store.snapshot().state, tab.environment_id())
        .label
        .map(|name| label(&name, p).font(TEXT_XS).color(p.muted_foreground).max_w(88.))
}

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
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let project = &group.key;
    let layout = store.terminal_layout(project);
    let start = store.start_in(project).is_some() && store.focused_row(project) == id;
    let tab = layout.and_then(|layout| layout.places[id].current()).filter(|_| !start);
    let title = row().center_y().grow(1.).shrink().min_w(0.).gap(INLINE_GAP);
    let title = if let Some(tab) = tab {
        let key = tab.key();
        let parent = root(store, &key).map(|starter| {
            let (env, session) = (starter.environment_id().to_owned(), starter.id().to_owned());
            let name = store
                .terminal_at(&pane_of(starter))
                .map_or_else(|| starter.session.title.clone(), |(_, title)| title);
            row()
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .shrink()
                .min_w(0.)
                .max_w(BACK_WIDTH)
                .child(label(&name, &p).color(p.muted_foreground))
                .child(icon(&icons::CHEVRON_RIGHT, SIZE_ICON_SM).color(p.dim))
                .key("back-to-starter")
                .label(name)
                .focusable(true)
                .cursor(Cursor::Pointer)
                .on_press(move |app: &mut App, _: &mut Tx| app[&STORE].open_session(&env, &session))
        });
        let renamed = project.clone();
        let name = label(tab.label(), &p)
            .font(TEXT_SM_MEDIUM)
            .key(format!("panel-name-{key}"))
            .label(tab.label())
            .on_double_press(move |app: &mut App| rename(app, &renamed, &key));
        title
            .child(apps::tile(app_of(store, group, &tab.key()), SIZE_TILE_SM, None, &k))
            .children(parent)
            .child(name)
            .children(machine(store, tab, &p))
    } else {
        title
            .key(format!("start-heading-{project}"))
            .label("New session")
            .child(label(if start { "New session" } else { &group.label }, &p))
            .on_secondary_press(|app: &mut App, at: PointerPress, _: &mut Tx| {
                app[&PANES].open_menu(MenuOf::StartTab(at.x, at.y))
            })
    };
    let title = if layout.is_some_and(|layout| layout.tree.is_split() && layout.tree.zoomed().is_none()) {
        movable(
            title,
            Moved {
                project: project.clone(),
                part: Part::Place(id.into()),
            },
            "Move panel",
        )
    } else {
        title
    };
    let line = bar
        .key(format!("panel-header-{project}-{id}"))
        .gap(INLINE_GAP_TIGHT)
        .child(title);
    let switches = tab.and_then(|tab| switch(app, &tab.key(), &k));
    let buttons = switches.into_iter().chain(ends);
    if wide < 225. {
        let buttons: Vec<_> = buttons.collect();
        let across = (wide / BUTTON_ICON_XS_SIZE).floor().max(1.) as usize;
        let height = buttons.len().div_ceil(across) as f32 * BUTTON_ICON_XS_SIZE;
        let tools = row().w_full().h(height).center().flex_wrap().children(buttons);
        let above = SIZE_BAR + height;
        return (col().w_full().h(above).child(line).child(tools), above);
    }
    (line.children(buttons), SIZE_BAR)
}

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

fn sidebar_line(p: &Palette) -> El {
    row()
        .center_y()
        .h(SIDEBAR_MENU_BUTTON_HEIGHT)
        .px(INLINE_GAP)
        .gap(INLINE_GAP)
        .radius(RADIUS_SM)
        .cursor(Cursor::Pointer)
        .hover_fill(p.accent)
}

/// Closed groups get a short strip of icons. The hover card and open group share the actual rows.
pub fn group_items(app: &App, group: &ProjectGroup, k: &Kit, expanded: bool) -> Vec<El> {
    let store = &app[&STORE];
    let project = &group.key;
    let tabs = store.group_rows(project);
    if !expanded {
        return tabs
            .into_iter()
            .take(3)
            .map(|tab| apps::tile(app_of(store, group, &tab.key()), SIZE_ICON_SM, None, k))
            .collect();
    }
    let p = k.ext::<Palette>();
    let marked = |key: String| root(store, &key).map_or(key, pane_of);
    let selected = store.shown_key().map(marked);
    let shown: Vec<_> = store.shown_terminals().into_iter().map(marked).collect();
    let mut rows = vec![];
    for tab in tabs {
        let key = tab.key();
        let active = selected.as_ref() == Some(&key);
        let line = group_row(app, group, tab, active, k);
        rows.push(if active {
            line.fill(p.selected)
        } else if shown.contains(&key) {
            line.fill(p.accent)
        } else {
            line
        });
    }
    let add = sidebar_line(&p)
        .key(format!("new-session-{project}"))
        .label("New session")
        .focusable(true)
        .child(icon(&icons::PLUS, SIZE_TILE_SM).color(p.muted_foreground))
        .child(label("New session", &p).color(p.muted_foreground));
    rows.push(opens(
        app,
        project,
        store.focused_row(project),
        MenuOf::New(project.clone()),
        add,
        k,
    ));
    rows
}

fn group_row(app: &App, group: &ProjectGroup, tab: &TabEntry, is_on: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let store = &app[&STORE];
    let state = &store.snapshot().state;
    let (key, on) = (tab.key(), tab.environment_id());
    let name_here = format!("session-row-{key}");
    let quiet = if is_on { p.muted_foreground } else { p.dim };
    let is_down = environment_down(state, on).is_some();
    let status = store.status_of(&key).unwrap_or(AgentStatus::Idle);
    let ink = if is_down || store.has_ended(&key) {
        quiet
    } else if is_on {
        p.foreground
    } else {
        p.muted_foreground
    };
    let pin = (store.pinned(&key) == Some(true)).then(|| icon(&icons::PIN, SIZE_ICON_XS).color(quiet));
    let close = (tab.closable() && app[&PANES].hovered.as_ref() == Some(&key)).then(|| {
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
    let owner = group.key.clone();
    let card = sidebar_line(&p)
        .key(name_here)
        .focusable(true)
        .focus_selected(is_on)
        .a11y_selected(is_on)
        .label(about.as_str())
        .help(about.as_str())
        .opacity(if is_down { 0.6 } else { 1. })
        .child(apps::tile(app_of(store, group, &key), SIZE_TILE_SM, None, k))
        .child(label(tab.label(), &p).grow(1.).color(ink))
        .children(pin)
        .children(machine(store, tab, &p))
        .children(status_word(status, &p))
        .children(close)
        .on_press(move |app: &mut App, tx: &mut Tx| {
            hover::press(app, tx);
            app[&STORE].select_tab(&chosen.0, &chosen.1);
        })
        .on_double_press(move |app: &mut App| rename(app, &renamed.0, &renamed.1))
        .on_secondary_press(move |app: &mut App, at: PointerPress, tx: &mut Tx| {
            hover::press(app, tx);
            app[&PANES].open_menu(MenuOf::Tab(owner.clone(), key.clone(), at.x, at.y));
        });
    let card = if tab.closable() {
        let id = tab.key();
        card.on_hover_change(move |app: &mut App, inside, _: &mut Tx| {
            if inside {
                app[&PANES].hovered = Some(id.clone());
            } else if app[&PANES].hovered.as_ref() == Some(&id) {
                app[&PANES].hovered = None;
            }
        })
    } else {
        card
    };
    let (project, to) = (group.key.clone(), tab.key());
    let (accepts, target) = (project.clone(), tab.clone());
    between(
        app,
        movable(card, moved, tab.label()),
        to.clone(),
        &p,
        move |moved: &Moved| {
            moved.project == accepts
                && matches!(&moved.part, Part::Tab(row)
            if row != &target && std::mem::discriminant(row) == std::mem::discriminant(&target))
        },
        move |app, moved, after| {
            if let Part::Tab(row) = &moved.part {
                app[&STORE].place_group_row(&project, &row.key(), &to, after);
            }
        },
    )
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

pub fn new_entries(app: &App, project: &str, k: &Kit) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let mut entries = new_menu::entries(app, project, None, k);
    if let Some(group) = store.group_of(project).filter(|_| !store.away(project).is_empty()) {
        entries.push(MenuEntry::Label("Put away".into()));
        for tab in store.away(project) {
            let (project, key) = (project.to_owned(), tab.key());
            let row = MenuItem::new(tab.label()).key(format!("listed-{key}")).lead(apps::tile(
                app_of(store, group, &key),
                SIZE_ICON,
                None,
                k,
            ));
            entries.push(MenuEntry::item(
                row.on_select(move |app: &mut App| app[&STORE].select_tab(&project, &key)),
            ));
        }
    }
    entries
}
