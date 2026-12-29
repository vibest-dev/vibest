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

use rune::{CloseResponse, ColorScheme, Key, KeyEvent, Mods, Tx, WakeKey};
use vibest_client::prose_files::PROSE_FILES;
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

const MINUTE_WAKE: WakeKey = WakeKey::new(0x7669_6265_6d69_6e73);
const MINUTE_MS: i64 = 60_000;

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
    /// The wall-clock minute (`unix_ms / 60_000`) that the window last drew.
    minute: Option<i64>,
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
            show_last_reply: vibest_feature_chat::show_last_reply,
        },
    );
    app.put(&vibest_ui::recovery::HANDOFF, vibest_feature_panes::handoff);
    app.put(&vibest_ui::recovery::GO_ON, |app, session, wanted| {
        app[&STORE].go_on_at_reset(session, wanted);
    });
    vibest_ui::markdown_files::join(
        &mut app,
        vibest_ui::markdown_files::Hooks {
            image: |app, scope, revision, src| app[&PROSE_FILES].lookup_image(&app[&STORE], scope, revision, src),
            code_paths: |app, scope, candidates| app[&PROSE_FILES].lookup_code_paths(&app[&STORE], scope, candidates),
            open_picture: |app, scope, path| {
                if let Some((file, project_key)) = app[&PROSE_FILES].picture_file(scope, path) {
                    app[&STORE].open_file_link(file, project_key);
                }
            },
            open_file_link: |app, scope, link| {
                let scope = app[&PROSE_FILES].resolved_scope(scope);
                app[&STORE].open_markdown_link(scope, link.to_owned());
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
            minute: None,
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
fn tick(app: &mut App, now: f64, tx: &mut Tx) -> bool {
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
    let is_new_minute = follow_minute(app, tx);
    vibest_feature_chat::follow_unsent(app, now, tx);
    keep(app);
    count_in_dock(app);
    has_news || is_new || is_new_minute || prose_news
}

#[cfg(feature = "tooling")]
pub fn ready(app: &App) -> bool {
    let frame = &app[&FRAME];
    frame
        .keeper
        .as_ref()
        .is_none_or(|keeper| keeper.is_settled() && frame.store == app.version(&STORE) && !frame.has_moved)
}

/// Wakes the window at the next wall-clock minute and asks for one redraw when the minute changes.
fn follow_minute(app: &mut App, tx: &mut Tx) -> bool {
    let current = tx.unix_ms().div_euclid(MINUTE_MS);
    let seen = app[&FRAME].minute;
    if seen == Some(current) {
        return false;
    }
    app[&FRAME].minute = Some(current);
    tx.wake_at_unix_key(MINUTE_WAKE, (current + 1).saturating_mul(MINUTE_MS));
    seen.is_some()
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

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::time::{Duration, UNIX_EPOCH};

    use rune::{Cx, El, Env, Runtime, el};
    use serde_json::json;
    use tokio::sync::watch;
    use vibest_client::cores::Cores;
    use vibest_client::exec::Exec;
    use vibest_client::fake::FakeVibestd;
    use vibest_client::live::Snapshot;
    use vibest_client::settings::files::Files;
    use vibest_client::work::Work;

    use super::*;

    static DRAWS: Slot<Cell<usize>> = Slot::new();

    fn count_draws(app: &App, _: &mut Cx<App>) -> El {
        app[&DRAWS].set(app[&DRAWS].get() + 1);
        el()
    }

    fn quiet_app() -> (App, tokio::runtime::Runtime, watch::Sender<Arc<Snapshot>>) {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let (snapshots_tx, snapshots) = watch::channel(Arc::new(Snapshot::default()));
        let work = Work::new(rt.handle().clone(), Arc::new(|| {}));
        let files = Files::new(None, &work);
        let vibestd = FakeVibestd::default();
        let store = Store::new(
            snapshots,
            vibestd.client(),
            Cores::new(|_| None),
            Exec::played(&json!([])),
            work,
        );
        let mut app = App::new(&[vibest_ui::register, register, vibest_feature_chat::register]);
        app.put(&DRAWS, Cell::new(0));
        app.put(&STORE, store);
        app.put(&FILES, files);
        app.put(
            &FRAME,
            Frame {
                start_vibest: Arc::new(|_| {}),
                update_vibest: Arc::new(|_| {}),
                check_harnesses: Arc::new(|| {}),
                keeper: None,
                place: place::first(),
                has_moved: false,
                is_first: false,
                store: app.version(&STORE),
                files: None,
                minute: None,
                badge: 0,
            },
        );
        (app, rt, snapshots_tx)
    }

    #[test]
    fn quiet_window_redraws_once_when_the_minute_changes() {
        let (app, _tokio, _snapshots) = quiet_app();
        let mut rt = Runtime::new(app, count_draws, (100., 40.), Env::default());
        rt.poll = Some(tick);
        // 15 seconds into a minute: next minute boundary is 45 seconds ahead.
        let start = UNIX_EPOCH + Duration::from_secs(1_768_435_215);
        rt.set_wall_time(start);

        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.wake_deadline(), Some(45.0));

        // Quiet, same minute: no redraw, wake stays on the minute boundary.
        rt.frame(20.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.wake_deadline(), Some(45.0));

        // Next minute: one redraw, wake moves to the minute after.
        rt.frame(25.0);
        assert_eq!(rt.state[&DRAWS].get(), 2);
        assert_eq!(rt.wake_deadline(), Some(105.0));

        // Still the same minute: no second redraw.
        rt.frame(10.0);
        assert_eq!(rt.state[&DRAWS].get(), 2);
        assert_eq!(rt.wake_deadline(), Some(105.0));

        // Quiet across a 36-minute jump (e.g. sleep/wake): wakes immediately for one redraw.
        rt.advance_wall_time(Duration::from_secs(36 * 60));
        assert_eq!(rt.wake_deadline(), Some(55.0));
        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 3);
        assert_eq!(rt.wake_deadline(), Some(105.0));
    }

    #[test]
    fn typing_flushes_drafts_at_most_once_a_second_and_immediately_on_quit() {
        use vibest_state::identity::{Field, RowId};

        let (app, _tokio, _snapshots) = quiet_app();
        let mut rt = Runtime::new(app, count_draws, (100., 40.), Env::default());
        rt.poll = Some(tick);
        let pane = Field::Message {
            row: RowId::session("here", "one"),
        };

        rt.frame(0.0);
        let store_version = rt.state.version(&STORE);

        rt.state[&vibest_feature_chat::DRAFTS].of(&pane).write("H".into());
        rt.frame(0.25);
        assert!(rt.state[&STORE].unsent().is_empty());
        assert_eq!(rt.state.version(&STORE), store_version);

        rt.state[&vibest_feature_chat::DRAFTS].of(&pane).write("He".into());
        rt.frame(0.25);
        assert!(rt.state[&STORE].unsent().is_empty());
        assert_eq!(rt.state.version(&STORE), store_version);

        rt.state[&vibest_feature_chat::DRAFTS].of(&pane).write("Hel".into());
        rt.frame(0.5);
        assert_eq!(rt.state[&STORE].unsent().len(), 1);
        assert_eq!(rt.state[&STORE].unsent()[0].words, "Hel");
        let after_first_flush = rt.state.version(&STORE);

        rt.state[&vibest_feature_chat::DRAFTS].of(&pane).write("Hell".into());
        rt.frame(0.25);
        rt.frame(0.5);
        assert_eq!(rt.state[&STORE].unsent()[0].words, "Hel");
        assert_eq!(rt.state.version(&STORE), after_first_flush);

        rt.state[&vibest_feature_chat::DRAFTS].of(&pane).write("Hello".into());
        rt.frame(0.25);
        assert_eq!(rt.state[&STORE].unsent()[0].words, "Hello");

        rt.state[&vibest_feature_chat::DRAFTS].of(&pane).write("Hello!".into());
        vibest_feature_chat::keep_unsent(&mut rt.state);
        assert_eq!(rt.state[&STORE].unsent()[0].words, "Hello!");

        rt.state[&vibest_feature_chat::DRAFTS].of(&pane).write(String::new());
        rt.frame(0.25);
        rt.frame(0.75);
        assert!(rt.state[&STORE].unsent().is_empty());
    }
}
