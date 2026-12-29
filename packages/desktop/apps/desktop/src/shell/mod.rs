//! From the present client, apps/vibest-desktop/crates/app/src/main.rs and ui/shell.rs at 1761c6f50; changed: Rune's
//! window, and what follows the person's files and the store is one tick.
//!
//! The window: where it is, what it hears, and what it is drawn from. The parts of its page are in `view`.

mod banner;
mod commands;
mod place;
mod reveal;
mod update;
mod view;

use std::sync::Arc;

use rune::{CloseResponse, ColorScheme, Key, KeyEvent, Mods, Tx};
use vibest_client::prose_files::{ImageLookup, PROSE_FILES};
use vibest_client::saved::{Keeper, Place};
use vibest_client::settings::ColorMode;
use vibest_client::settings::files::FILES;
use vibest_client::start::Started;
use vibest_client::store::{Event, STORE, Store};
use vibest_feature_panes::{Chats, Terminals};
use vibest_feature_terminal::{herdr_core, panes};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_ui::look::{self, Look};

#[cfg(feature = "tooling")]
pub use banner::STORIES;
#[cfg(feature = "tooling")]
pub use update::STORIES as UPDATE_STORIES;
pub use view::view;

/// What belongs to the window and is not drawn.
struct Frame {
    /// Starts vibest on this computer.
    start_vibest: Arc<dyn Fn(&Store) + Send + Sync>,
    /// Updates Vibest on this computer the way it was installed and restarts vibestd.
    update_vibest: Arc<dyn Fn(&Store) + Send + Sync>,
    /// Wakes a check for newly installed coding agents when none are present.
    check_harnesses: Arc<dyn Fn() + Send + Sync>,
    /// Writes state.json; None while a fixture is played.
    keeper: Option<Keeper>,
    place: Place,
    has_moved: bool,
    /// The person never had this window before.
    is_first: bool,
    /// The versions of the store and of the person's files that the window last followed.
    store: u64,
    files: Option<u64>,
    /// The number on the icon in the Dock.
    badge: usize,
}

static FRAME: Slot<Frame> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&PROSE_FILES)
        .slot(&banner::STARTING)
        .slot(&reveal::REVEAL)
        .layer(Layer::Dialog, update::draw)
        .on_poll(tick)
        .on_poll(reveal::follow);
    commands::register(app);
}

/// The window with all that is in it, not yet opened.
pub fn open(window: rune::App<App>, started: Started) -> rune::App<App> {
    let place = started.place.clone();
    let window = match &place {
        Some(place) => window.window_placement(place::restored(place)),
        None => window.centered(),
    };
    let mut app = App::new(crate::PARTS);
    vibest_feature_project::join(
        &mut app,
        vibest_feature_project::Others {
            agent_menu: vibest_feature_panes::open_agent_menu,
            waiting: vibest_feature_hub::overview_section,
            show_waiting: vibest_feature_hub::show_waiting,
            pulls: vibest_feature_pulls::known,
        },
    );
    app.put(&vibest_ui::recovery::HANDOFF, vibest_feature_panes::handoff);
    app.put(&vibest_ui::recovery::GO_ON, |app, session, wanted| {
        app[&STORE].go_on_at_reset(session, wanted);
    });
    vibest_ui::markdown_files::join(
        &mut app,
        vibest_ui::markdown_files::Hooks {
            effective_scope: |app, scope| app[&PROSE_FILES].effective_scope(&app[&STORE], scope),
            image: |app, scope, src| match app[&PROSE_FILES].lookup_image(&app[&STORE], scope, src) {
                ImageLookup::Loading => vibest_ui::markdown_files::ImageFile::Loading,
                ImageLookup::Missing => vibest_ui::markdown_files::ImageFile::Missing,
                ImageLookup::Ready { id, path, bytes } => {
                    vibest_ui::markdown_files::ImageFile::Ready { id, path, bytes }
                }
            },
            favicon: |app, host| match app[&PROSE_FILES].lookup_favicon(&app[&STORE], host) {
                ImageLookup::Loading => vibest_ui::markdown_files::ImageFile::Loading,
                ImageLookup::Missing => vibest_ui::markdown_files::ImageFile::Missing,
                ImageLookup::Ready { id, path, bytes } => {
                    vibest_ui::markdown_files::ImageFile::Ready { id, path, bytes }
                }
            },
            code_paths: |app, scope, candidates| app[&PROSE_FILES].lookup_code_paths(&app[&STORE], scope, candidates),
            open_picture: |app, scope, path| {
                let (file, project_key) = app[&PROSE_FILES].picture_file(scope, path);
                app[&STORE].open_file_link(file, project_key);
            },
            open_file_link: |app, scope, link| {
                let place = app[&PROSE_FILES].link_place(scope);
                app[&STORE].open_link_in(place, link.to_owned());
            },
            open_pull: |app, url| app[&STORE].open_pull(url),
        },
    );
    app.put(&STORE, started.store);
    app.put(&FILES, started.files);
    app.put(
        &FRAME,
        Frame {
            start_vibest: started.start_vibest,
            update_vibest: started.update_vibest,
            check_harnesses: started.check_harnesses,
            keeper: started.keeper,
            is_first: place.is_none(),
            place: place.unwrap_or_else(place::first),
            has_moved: false,
            store: app.version(&STORE),
            files: None,
            badge: 0,
        },
    );
    let terminals = Terminals {
        view: panes::pane,
        press_around: panes::press_around,
        choose: panes::choose,
        wait: panes::wait,
        is_waiting: panes::is_waiting,
    };
    let chats = Chats {
        view: vibest_feature_chat::view,
        choose: vibest_feature_chat::choose,
        task: vibest_feature_chat::task,
        drops: vibest_feature_chat::drops,
    };
    vibest_feature_panes::join(&mut app, terminals, chats, vibest_feature_hub::show_ask);
    let asking = vibest_feature_hub::Asking {
        view: vibest_feature_chat::asked_card,
        follow: vibest_feature_chat::follow_asked,
    };
    vibest_feature_hub::join(&mut app, asking);
    vibest_feature_sidebar::join(
        &mut app,
        vibest_feature_sidebar::Rows {
            add: vibest_feature_panes::add_session,
            program: vibest_feature_panes::app_of,
            edit: vibest_feature_panes::edit_row,
            editing: vibest_feature_panes::editing_row,
            field: vibest_feature_panes::editor,
            open: vibest_feature_panes::open_row_menu,
            menu: vibest_feature_panes::row_entries,
        },
    );
    panes::join(&mut app, vibest_feature_panes::look_into);
    vibest_feature_alerts::join(
        &mut app,
        vibest_feature_panes::close_look,
        vibest_feature_hub::show_session_ask,
    );
    let window = reveal::hear_wheel(window, &app);
    window
        .keymap(app.keymap())
        .init(move || app)
        .transparent(true)
        .on_placement(place::moved)
        .on_visibility(|app, is_visible, _| app[&STORE].set_visible(is_visible))
        // Closing the window hides the app; what runs in it goes on. Cmd-Q quits.
        .on_close_request(|_, tx| {
            tx.hide_app();
            CloseResponse::Defer
        })
        .on_quit(|app, _| {
            vibest_feature_chat::keep_unsent(app);
            if let Some(mut keeper) = app[&FRAME].keeper.take() {
                keeper.write(&app[&STORE], &app[&FRAME].place);
            }
        })
}

/// Hears that the window got or lost the keyboard.
pub fn on_focus(app: &mut App, on: bool, tx: &mut Tx) {
    vibest_feature_terminal::on_window_focus(app, on, tx);
    vibest_feature_alerts::on_window_focus(app, on);
    if on {
        (app[&FRAME].check_harnesses)();
    } else {
        vibest_feature_chat::keep_unsent(app);
    }
}

/// Escape that nothing on the page wants leads back to the project, also while the sidebar is hidden.
pub fn on_key(app: &mut App, event: &KeyEvent, _: &mut Tx) -> bool {
    event.key == Key::Escape && event.mods == Mods::default() && app[&STORE].leave_page()
}

/// Takes what came from other threads and from the person's files, and has the window follow it.
fn tick(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    if app[&FILES].has_news() {
        app[&FILES].poll();
    }
    let has_news = app[&STORE].has_news();
    if has_news {
        // What the person asked for is heard before its answer is taken, also when that was quicker than the window: only
        // then does the keyboard wait for a new terminal or agent.
        hear(app, tx);
        app[&STORE].poll();
        hear(app, tx);
    }
    let prose_news = app[&PROSE_FILES].has_news() && app[&PROSE_FILES].poll();
    let is_new = follow_files(app, tx);
    keep(app);
    count_in_dock(app);
    has_news || is_new || prose_news
}

/// Does what the store has to tell.
fn hear(app: &mut App, tx: &mut Tx) {
    for event in app[&STORE].take_events() {
        match event {
            Event::Failed { title, refusal } => herdr_core::refused(app, title, refusal, tx),
            Event::CoreAnswers => herdr_core::answers(app, tx),
            Event::TerminalChosen => vibest_feature_panes::focus(app, tx),
            Event::LinkOpened => vibest_feature_panes::close_look(app),
            Event::TerminalOpened(key) => panes::opened(app, key),
        }
    }
}

/// Gives the window the person's colours, fonts and zoom, at the start and when they are different.
fn follow_files(app: &mut App, tx: &mut Tx) -> bool {
    if app[&FRAME].files == Some(app.version(&FILES)) {
        return false;
    }
    let files = &app[&FILES];
    let settings = files.settings();
    let look = Look {
        mode: match settings.color_mode {
            ColorMode::System => ColorScheme::System,
            ColorMode::Light => ColorScheme::Light,
            ColorMode::Dark => ColorScheme::Dark,
        },
        zoom: settings.zoom as f32,
        sans: settings.interface_font.clone(),
        mono: settings.terminal_font.clone(),
        light: files.light().clone(),
        dark: files.dark().clone(),
    };
    look::set(app, look, tx);
    let version = app.version(&FILES);
    app[&FRAME].files = Some(version);
    true
}

/// Has the icon in the Dock say how many wait for the person. Where there is none, nothing is said.
fn count_in_dock(app: &mut App) {
    let count = app[&STORE].attention_count();
    if app[&FRAME].badge == count {
        return;
    }
    let shown = u32::try_from(count).ok().filter(|count| *count > 0);
    if rune::taskbar::set_app_badge(shown).is_ok() {
        app[&FRAME].badge = count;
    }
}

/// Has state.json follow the store and the window's place.
fn keep(app: &mut App) {
    let version = app.version(&STORE);
    let frame = &mut app[&FRAME];
    let has_changed = std::mem::replace(&mut frame.store, version) != version;
    let has_moved = std::mem::take(&mut frame.has_moved);
    if let Some(mut keeper) = frame.keeper.take() {
        keeper.tick(has_changed || has_moved, &app[&STORE], &app[&FRAME].place);
        app[&FRAME].keeper = Some(keeper);
    }
}
