//! A terminal panel shows one conversation. The project in the sidebar owns the choices.

use rune::{Cursor, Cx, El, Key, KeyEvent, PointerPress, TextEdit, Tx, icon, row, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, KitCx as _, MenuEntry, MenuItem, TextInput};
use vibest_client::store::{Renaming, STORE, Store, session_of};
use vibest_kernel::App;
use vibest_state::groups::ProjectGroup;
use vibest_state::identity::{ProjectKey, RowId};
use vibest_state::model::{Session, environment_down, environment_place};
use vibest_state::project_tabs::TabEntry;
use vibest_state::splits::Item;
use vibest_ui::apps::{self, Row, harness_label, program, row_of};
use vibest_ui::motion::at_once;
use vibest_ui::parts::icon_button;
use vibest_ui::split::movable;
use vibest_ui::style::{
    BUTTON_ICON_XS_SIZE, INLINE_GAP, INLINE_GAP_TIGHT, RADIUS_SM, SIZE_ICON, SIZE_ICON_SM, SIZE_TILE_SM, TAB_HEIGHT,
    TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{hover, icons};

use crate::{MenuOf, PANES, new_menu, opens};
use vibest_ui::split::Moved;

const BACK_WIDTH: f32 = 180.;
/// A narrower header has room for its name and buttons only. The row in the sidebar leads back to the starter as well.
const BACK_ROOM: f32 = 225.;

fn root<'a>(store: &'a Store, pane: &RowId) -> Option<&'a Session> {
    store.snapshot().state.root_of(store.session_at(pane)?)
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
    leaf: Option<&RowId>,
    bar: El,
    wide: f32,
    ends: Vec<El>,
) -> El {
    let store = &app[&STORE];
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let project = &group.key;
    let start = store.start_at(project, leaf).is_some();
    let tab = leaf
        .and_then(|row| store.displayed(row))
        .map(|(_, entry)| entry)
        .filter(|_| !start);
    let drag = leaf.filter(|_| {
        store
            .active_split()
            .is_some_and(|split| split.layout.zoomed().is_none())
            && !store.panel_mode().is_full()
    });
    let moves = |part: El| match drag {
        Some(row) => movable(part, Moved::Pane(row.clone()), "Move panel"),
        None => part,
    };
    let title = row().center_y().grow(1.).shrink().min_w(0.).gap(INLINE_GAP);
    let title = if let Some(tab) = tab {
        let key = tab.key();
        let title = title.key(format!("panel-title-{key}"));
        let parent = root(store, &key).filter(|_| wide >= BACK_ROOM).map(|starter| {
            let (env, session) = (starter.environment_id().to_owned(), starter.id().to_owned());
            let name = store
                .terminal_at(&starter.key())
                .map_or_else(|| starter.session.title.clone(), |(_, title)| title);
            row()
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .shrink()
                .min_w(0.)
                .max_w(BACK_WIDTH)
                .child(label(&name, &p).color(p.muted_foreground))
                .child(icon(&icons::CHEVRON_RIGHT, SIZE_ICON_SM).color(p.muted_foreground))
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
            // A drag starts only on the element that is pressed, and the name takes presses of its own.
            .child(moves(name))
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
    bar.gap(INLINE_GAP_TIGHT)
        .child(at_once(moves(title)))
        .children(tab.and_then(|tab| switch(app, &tab.key(), &k)).map(at_once))
        .children(ends.into_iter().map(at_once))
}

fn switch(app: &App, pane: &RowId, k: &Kit) -> Option<El> {
    let store = &app[&STORE];
    let is_chat = store.is_chat(pane);
    let (glyph, label, name) = match is_chat {
        true => (&icons::TERMINAL, "Show terminal", "pane-terminal"),
        false => (&icons::MESSAGE_SQUARE, "Show chat", "pane-chat"),
    };
    let shown = pane.clone();
    let button =
        icon_button(glyph, label, false).on_press(move |app: &mut App| app[&STORE].switch_chat(&shown, !is_chat));
    store
        .has_chat(pane)
        .then(|| button.build(k).key(format!("{name}-{pane}")))
}

/// The way from a helper back to the session that started it, which is called as its tab is.
pub fn back_button(store: &Store, starter: &Session, k: &Kit, go: impl Fn(&mut App) + 'static) -> El {
    let tab = store.terminal_at(&starter.key());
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

pub fn add_session(app: &App, project: &ProjectKey, visible: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let add = row()
        .size(BUTTON_ICON_XS_SIZE, BUTTON_ICON_XS_SIZE)
        .center()
        .radius(RADIUS_SM)
        .hover_fill(p.accent)
        .cursor(Cursor::Pointer)
        .key(format!("new-session-{project}"))
        .label("New session")
        .focusable(true)
        .child(icon(&icons::PLUS, SIZE_TILE_SM).color(p.muted_foreground));
    let of = MenuOf::New(project.to_owned());
    let add = if visible || app[&PANES].is_open(&of) {
        add
    } else {
        add.group_opacity(0., 1.)
    };
    opens(app, project, of, add, k)
}

pub fn open_row_menu(app: &mut App, project: &ProjectKey, item: &Item, at: PointerPress, tx: &mut Tx) {
    if matches!(item, Item::Row(row) if app[&STORE].split_of(row).is_some()) {
        hover::hold(app);
    } else {
        hover::press(app, tx);
    }
    app[&PANES].open_menu(MenuOf::Tab(project.clone(), item.clone(), at.x, at.y));
}

pub fn editor(app: &App, row: &RowId, k: &Kit) -> Option<El> {
    app[&PANES]
        .editing
        .as_ref()
        .filter(|edit| &edit.target.key == row)
        .map(|edit| edit.field(k))
}

const EDIT: &str = "edit-sidebar-name";

pub(crate) struct Editing {
    target: Renaming,
    name: TextEdit,
}

/// Pins a row of the sidebar or takes the pin away, and shows where it is then.
pub(crate) fn pin(app: &mut App, item: &Item, pinned: bool, tx: &mut Tx) {
    app[&STORE].pin_item(item, pinned);
    reveal(&app[&STORE], item, tx);
}

fn reveal(store: &Store, item: &Item, tx: &mut Tx) {
    if let Some(line) = store.sidebar_line(item) {
        tx.scroll_into_view(format!("line-{line}"));
    }
}

pub fn edit_row(app: &mut App, project: &ProjectKey, tab: &RowId, tx: &mut Tx) {
    let Some(target) = app[&STORE].renaming_tab(project, tab) else {
        return;
    };
    let store = &mut app[&STORE];
    let item = store.item_of(tab);
    if store.sidebar_item().as_ref() != Some(&item) && !store.is_pinned(&item) && !store.expanded(project) {
        store.show_item(item.clone());
    }
    reveal(store, &item, tx);
    app[&PANES].editing = Some(Editing {
        name: TextEdit::new(target.now.clone()),
        target,
    });
    tx.focus_when_shown(EDIT, false);
}

impl Editing {
    fn field(&self, k: &Kit) -> El {
        TextInput::new(&self.name)
            .label("Name")
            .text_style(TEXT_SM)
            .height(TAB_HEIGHT)
            .width(None)
            .on_edit_opt(|app: &mut App| app[&PANES].editing.as_mut().map(|edit| &mut edit.name))
            .on_submit(|app: &mut App, tx: &mut Tx| {
                if let Some(edit) = app[&PANES].editing.take() {
                    app[&STORE].rename(edit.target, edit.name.text.trim().to_string());
                    crate::focus(app, tx);
                }
            })
            .on_blur(|app: &mut App, _: &mut Tx| app[&PANES].editing = None)
            .on_key_preview(|app: &mut App, event: &KeyEvent, tx: &mut Tx| {
                if event.key != Key::Escape {
                    return false;
                }
                app[&PANES].editing = None;
                crate::focus(app, tx);
                true
            })
            .select_all_on_focus(true)
            .build(k)
            .key(EDIT)
            .grow(1.)
            .shrink()
            .min_w(0.)
    }
}

/// Asks for the name of a tab.
pub fn rename(app: &mut App, project: &ProjectKey, tab: &RowId) {
    let renaming = app[&STORE].renaming_tab(project, tab);
    crate::rename(app, renaming);
}

/// What runs in a pane.
pub fn app_of(store: &Store, group: &ProjectGroup, pane: &RowId) -> &'static Row {
    if pane.address().is_some() {
        return terminal_app(store, pane);
    }
    row_of(session_of(group, pane).map_or("", |session| session.session.harness.as_str()))
}

/// What runs in the pane of a terminal without a session.
pub fn terminal_app(store: &Store, pane: &RowId) -> &'static Row {
    let argv = store.terminals().zip(pane.address());
    program(
        argv.and_then(|(terminals, address)| terminals.argv(address))
            .unwrap_or_default(),
    )
}

pub fn new_entries(app: &App, project: &ProjectKey, k: &Kit) -> Vec<MenuEntry> {
    let store = &app[&STORE];
    let mut entries = new_menu::entries(app, project, None, k);
    if let Some(group) = store.group_of(project).filter(|_| !store.away(project).is_empty()) {
        entries.push(MenuEntry::Label("Put away".into()));
        for tab in store.away(project) {
            let (project, key) = (project.to_owned(), tab.key());
            let row = MenuItem::new(about(store, group, tab))
                .key(format!("listed-{key}"))
                .lead(apps::tile(app_of(store, group, &key), SIZE_ICON, None, k));
            entries.push(MenuEntry::item(
                row.on_select(move |app: &mut App| app[&STORE].select_tab(&project, &key)),
            ));
        }
    }
    entries
}
