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

use rune::{CloseResponse, ColorScheme, Key, KeyEvent, Mods, PowerEvent, Tx};
use vibest_client::prose_files::PROSE_FILES;
use vibest_client::saved::{Keeper, Place};
use vibest_client::settings::ColorMode;
use vibest_client::settings::files::FILES;
use vibest_client::start::Started;
use vibest_client::store::{Event, STORE, Store};
use vibest_feature_panes::{Chats, Terminals};
use vibest_feature_terminal::{herdr_core, panes};
use vibest_kernel::{App, Builder, Layer, Slot};
use vibest_ui::clock;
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
    review_words: u64,
    files: Option<u64>,
    /// The number on the icon in the Dock.
    badge: usize,
    /// Whether the OS screen is locked; suppresses reconnect on wake until the screen unlocks.
    screen_locked: bool,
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

/// Builds the wired application state for a window or a headless test runtime.
pub(crate) fn build(started: Started) -> App {
    let place = started.place;
    let mut app = App::new(crate::PARTS);
    vibest_feature_project::join(
        &mut app,
        vibest_feature_project::Others {
            agent_menu: vibest_feature_panes::open_agent_menu,
            waiting: vibest_feature_hub::overview_section,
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
            known_session: |app, id| app[&STORE].linked_session(None, id).is_some(),
            open_session: |app, scope, id| {
                let env = scope.vibest_project.as_ref().map(|(env, _, _)| env.as_str());
                app[&STORE].open_linked_session(env, id);
            },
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
            review_words: app[&STORE].review_words_turn(),
            files: None,
            badge: 0,
            screen_locked: false,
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
    let viewers = vibest_feature_hub::Viewers {
        sync_file: vibest_feature_files::sync_standalone,
        take_navigated_file: vibest_feature_files::standalone_take_navigated,
        web_meta: vibest_feature_files::standalone_web_meta,
        view_file: vibest_feature_files::view_standalone,
        file_comment_button: vibest_feature_files::standalone_comment_button,
        flush_file_comments: vibest_feature_files::flush_standalone_comments,
        sync_file_comment_words: vibest_feature_files::sync_standalone_comment_words,
        drawing_ask: vibest_feature_files::standalone_drawing_ask,
        escape_file: vibest_feature_files::escape_standalone,
        file_on_key: vibest_feature_files::standalone_on_key,
        file_captures_keys: vibest_feature_files::standalone_captures_keys,
        reveal_file_comment: vibest_feature_files::reveal_standalone_comment,
        reconcile_file_comments: vibest_feature_files::reconcile_standalone_comments,
        is_mark_gone: vibest_feature_files::is_standalone_mark_gone,
        comment_place: vibest_feature_files::standalone_comment_place,
        loaded_text: vibest_feature_files::standalone_loaded_text,
        sync_pull: vibest_feature_pulls::sync_standalone,
        view_pull: vibest_feature_pulls::view_standalone,
        sync_issue: vibest_feature_project::sync_issue_standalone,
        view_issue: vibest_feature_project::view_issue_standalone,
    };
    vibest_feature_hub::join(&mut app, asking, vibest_feature_pulls::known, viewers);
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
    app
}

/// The window with all that is in it, not yet opened.
pub fn open(window: rune::App<App>, started: Started) -> rune::App<App> {
    let window = match &started.place {
        Some(place) => window.window_placement(place::restored(place)),
        None => window.centered(),
    };
    let app = build(started);
    let window = reveal::hear_wheel(window, &app);
    window
        .keymap(app.keymap())
        .init(move || app)
        .transparent(true)
        .on_placement(place::moved)
        .on_visibility(on_visibility)
        .on_power(on_power)
        // Closing the window hides the app; what runs in it goes on. Cmd-Q quits.
        .on_close_request(|app, tx| {
            vibest_feature_chat::keep_unsent(app);
            flush_keeper(app);
            tx.hide_app();
            CloseResponse::Defer
        })
        .on_quit(|app, _| {
            vibest_feature_chat::keep_unsent(app);
            vibest_feature_files::flush_standalone_comments(app);
            if let Some(mut keeper) = app[&FRAME].keeper.take() {
                keeper.write(&app[&STORE], &app[&FRAME].place);
            }
        })
}

/// Stops age wakes while the window is hidden, and refreshes ages once when it becomes visible.
fn on_visibility(app: &mut App, is_visible: bool, tx: &mut Tx) {
    let was_visible = app[&STORE].visible();
    app[&STORE].set_visible(is_visible);
    if !is_visible {
        clock::disarm(app, tx);
        return;
    }
    if !was_visible {
        clock::set_now(app, tx.unix_ms());
    }
}

/// Reconnects peers that are not connected once the person is back: on screen unlock, or on a wake without a lock.
fn on_power(app: &mut App, event: PowerEvent, _tx: &mut Tx) {
    let reconnect = match event {
        PowerEvent::ScreenLocked => {
            app[&FRAME].screen_locked = true;
            false
        }
        PowerEvent::ScreenUnlocked => {
            app[&FRAME].screen_locked = false;
            true
        }
        PowerEvent::DidWake { user: true } => !app[&FRAME].screen_locked,
        _ => false,
    };
    if reconnect {
        app[&STORE].reconnect_disconnected();
    }
}

/// Hears that the window got or lost the keyboard.
pub fn on_focus(app: &mut App, on: bool, tx: &mut Tx) {
    vibest_feature_terminal::on_window_focus(app, on, tx);
    vibest_feature_alerts::on_window_focus(app, on);
    if on {
        (app[&FRAME].check_harnesses)();
    } else {
        vibest_feature_chat::keep_unsent(app);
        flush_keeper(app);
    }
}

/// Escape, Enter and arrow keys handled by Attention when active; otherwise Escape leaves a full-window page.
pub fn on_key(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    #[cfg(feature = "tooling")]
    if crate::status_bar::stories::on_key(app, event, tx) {
        return true;
    }
    if vibest_feature_hub::on_key(app, event, tx) {
        return true;
    }
    event.mods == Mods::default() && event.key == Key::Escape && app[&STORE].leave_page()
}

/// Polls every part of the app, then updates the frame clock if anything redrew or a built age came due.
pub fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let changed = app.poll(now, tx);
    let store_changed = app[&FRAME].store != app.version(&STORE);
    let is_new_age = follow_clock(app, tx, changed || store_changed);
    keep(app);
    changed || is_new_age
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
    vibest_feature_chat::follow_unsent(app, now, tx);
    count_in_dock(app);
    has_news || is_new || prose_news
}

#[cfg(feature = "tooling")]
pub fn ready(app: &App) -> bool {
    let frame = &app[&FRAME];
    frame
        .keeper
        .as_ref()
        .is_none_or(|keeper| keeper.is_settled() && frame.store == app.version(&STORE) && !frame.has_moved)
}

/// Advances the frame clock only when a built age changes text (or another change already redraws),
/// and keeps age wakes disarmed while the window is hidden.
fn follow_clock(app: &mut App, tx: &mut Tx, redrawing: bool) -> bool {
    if !app[&STORE].visible() {
        clock::disarm(app, tx);
        return false;
    }
    let now_ms = tx.unix_ms();
    if clock::is_unset(app) {
        clock::set_now(app, now_ms);
        return false;
    }
    if clock::is_due(app, now_ms) {
        clock::disarm(app, tx);
        clock::set_now(app, now_ms);
        return true;
    }
    if redrawing {
        clock::set_now(app, now_ms);
    }
    clock::sync_wake(app, true, tx);
    false
}

/// Does what the store has to tell.
fn hear(app: &mut App, tx: &mut Tx) {
    for event in app[&STORE].take_events() {
        match event {
            Event::Failed { title, refusal } => herdr_core::refused(app, title, refusal, tx),
            Event::CoreAnswers => herdr_core::answers(app, tx),
            Event::CoreInstalled => herdr_core::installed(app, tx),
            Event::CoreFixed { fix, result } => herdr_core::finished(app, fix, result, tx),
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
    let words_turn = app[&STORE].review_words_turn();
    let frame = &mut app[&FRAME];
    let prev_version = std::mem::replace(&mut frame.store, version);
    let prev_words = std::mem::replace(&mut frame.review_words, words_turn);
    let has_changed = prev_version != version;
    let has_moved = std::mem::take(&mut frame.has_moved);
    let typing_only =
        has_changed && !has_moved && words_turn != prev_words && (version - prev_version) == (words_turn - prev_words);
    if let Some(mut keeper) = frame.keeper.take() {
        keeper.tick(has_changed || has_moved, typing_only, &app[&STORE], &app[&FRAME].place);
        app[&FRAME].keeper = Some(keeper);
    }
}

/// Flushes any pending or unsaved `state.json` write immediately when closing or leaving the window.
fn flush_keeper(app: &mut App) {
    let version = app.version(&STORE);
    let words_turn = app[&STORE].review_words_turn();
    let frame = &mut app[&FRAME];
    let pending = frame.keeper.as_ref().is_some_and(|keeper| !keeper.is_settled());
    if !(pending || frame.store != version || frame.has_moved) {
        return;
    }
    frame.store = version;
    frame.review_words = words_turn;
    frame.has_moved = false;
    if let Some(mut keeper) = frame.keeper.take() {
        keeper.write(&app[&STORE], &app[&FRAME].place);
        app[&FRAME].keeper = Some(keeper);
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::time::{Duration, UNIX_EPOCH};

    use rune::{Cx, El, col, text};
    use serde_json::json;
    use tokio::sync::watch;
    use vibest_client::cores::Cores;
    use vibest_client::exec::Exec;
    use vibest_client::fake::FakeVibestd;
    use vibest_client::live::{Snapshot, now as live_now};
    use vibest_client::settings::files::Files;
    use vibest_client::work::Work;
    use vibest_kernel::testing::Window;
    use vibest_state::handoff::AtReset;
    use vibest_state::model::{Session, relative_time};
    use vibest_state::watch::{apply_event, empty_state, sessions_read, with_inventory};

    use super::*;

    static DRAWS: Slot<Cell<usize>> = Slot::new();
    static PRESSED: Slot<Cell<usize>> = Slot::new();
    static SHOWN_AT: Slot<Cell<Option<i64>>> = Slot::new();
    static SHOWN_TEXT: Slot<RefCell<String>> = Slot::new();
    static LIMITED: Slot<Option<Session>> = Slot::new();
    static OFFERED: Slot<Cell<bool>> = Slot::new();

    fn age_view(app: &App, _: &mut Cx<App>) -> El {
        clock::draw(app, app[&STORE].visible(), || {
            app[&DRAWS].set(app[&DRAWS].get() + 1);
            let words = match app[&SHOWN_AT].get() {
                Some(at) => relative_time(Some(at), live_now()),
                None => String::new(),
            };
            *app[&SHOWN_TEXT].borrow_mut() = words.clone();
            col().size(100.0, 40.0).child(text(words))
        })
    }

    fn clock_view(app: &App, _: &mut Cx<App>) -> El {
        clock::draw(app, app[&STORE].visible(), || {
            let now_ms = live_now();
            let words = match app[&SHOWN_AT].get() {
                Some(at) => format!("{} ({now_ms})", relative_time(Some(at), now_ms)),
                None => now_ms.to_string(),
            };
            col()
                .size(100.0, 40.0)
                .on_press(|app: &mut App, tx: &mut Tx| {
                    app[&PRESSED].set(app[&PRESSED].get() + 1);
                    tx.live_only();
                })
                .child(text(words))
        })
    }

    fn reset_view(app: &App, _: &mut Cx<App>) -> El {
        clock::draw(app, app[&STORE].visible(), || {
            app[&DRAWS].set(app[&DRAWS].get() + 1);
            let offered = app[&LIMITED]
                .as_ref()
                .and_then(|session| AtReset::new(session, None, live_now(), false))
                .is_some();
            app[&OFFERED].set(offered);
            col()
                .size(100.0, 40.0)
                .child(text(if offered { "Go on at the reset" } else { "" }))
        })
    }

    fn quiet_app(shown_at: Option<i64>) -> (App, tokio::runtime::Runtime, watch::Sender<Arc<Snapshot>>) {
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
        app.put(&PRESSED, Cell::new(0));
        app.put(&SHOWN_AT, Cell::new(shown_at));
        app.put(&SHOWN_TEXT, RefCell::new(String::new()));
        app.put(&LIMITED, None);
        app.put(&OFFERED, Cell::new(false));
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
                review_words: 0,
                files: None,
                badge: 0,
                screen_locked: false,
            },
        );
        (app, rt, snapshots_tx)
    }

    #[test]
    fn shown_age_redraws_only_at_text_boundaries_and_rests_in_between() {
        let start_secs: u64 = 1_768_435_200;
        let start_ms = (start_secs * 1_000) as i64;
        let (app, _tokio, _snapshots) = quiet_app(Some(start_ms));
        let mut rt = Window::new(app, age_view, (100., 40.))
            .with_poll(poll)
            .with_wall_time(UNIX_EPOCH + Duration::from_secs(start_secs));

        // At 0s: "now", wakes in 60s.
        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "now");
        assert_eq!(rt.wake_deadline(), Some(60.0));

        // At 59s: still "now", nothing drawn between changes.
        rt.frame(59.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "now");
        assert_eq!(rt.wake_deadline(), Some(60.0));

        // At 60s: one redraw -> "1m", next wake at 120s.
        rt.frame(1.0);
        assert_eq!(rt.state[&DRAWS].get(), 2);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "1m");
        assert_eq!(rt.wake_deadline(), Some(120.0));

        // Mid-minute: nothing drawn.
        rt.frame(30.0);
        assert_eq!(rt.state[&DRAWS].get(), 2);
        assert_eq!(rt.wake_deadline(), Some(120.0));

        // Jump to 59m: redraws once -> "59m", wakes in 60s for "1h".
        rt.advance_wall_time(Duration::from_secs(59 * 60 - 90));
        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 3);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "59m");
        assert_eq!(rt.wake_deadline(), Some(150.0));

        // At 59m 59s: still "59m", nothing drawn.
        rt.frame(59.0);
        assert_eq!(rt.state[&DRAWS].get(), 3);
        assert_eq!(rt.wake_deadline(), Some(150.0));

        // At 60m (1h): redraws once -> "1h", next wake is 1 hour ahead.
        rt.frame(1.0);
        assert_eq!(rt.state[&DRAWS].get(), 4);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "1h");
        assert_eq!(rt.wake_deadline(), Some(150.0 + 3_600.0));

        // Across 59 quiet minutes: nothing drawn.
        rt.frame(59.0 * 60.0);
        assert_eq!(rt.state[&DRAWS].get(), 4);
        assert_eq!(rt.wake_deadline(), Some(150.0 + 3_600.0));

        // At 2h: redraws once -> "2h", next wake is 1 hour ahead.
        rt.frame(60.0);
        assert_eq!(rt.state[&DRAWS].get(), 5);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "2h");
        assert_eq!(rt.wake_deadline(), Some(3_750.0 + 3_600.0));

        // Jump to 23h: redraws once -> "23h", wakes in 1 hour for "1d".
        rt.advance_wall_time(Duration::from_secs(21 * 3_600));
        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 6);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "23h");
        assert_eq!(rt.wake_deadline(), Some(3_750.0 + 3_600.0));

        // At 23h 59m 59s: still "23h", nothing drawn.
        rt.frame(3_599.0);
        assert_eq!(rt.state[&DRAWS].get(), 6);

        // At 24h (1d): redraws once -> "1d", next wake is 24 hours ahead.
        rt.frame(1.0);
        assert_eq!(rt.state[&DRAWS].get(), 7);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "1d");
        assert_eq!(rt.wake_deadline(), Some(7_350.0 + 86_400.0));

        // Across 23 quiet hours: nothing drawn.
        rt.frame(23.0 * 3_600.0);
        assert_eq!(rt.state[&DRAWS].get(), 7);
        assert_eq!(rt.wake_deadline(), Some(7_350.0 + 86_400.0));
    }

    #[test]
    fn quiet_window_without_shown_ages_sets_no_wake() {
        let start_secs: u64 = 1_768_435_200;
        let (app, _tokio, _snapshots) = quiet_app(None);
        let mut rt = Window::new(app, age_view, (100., 40.))
            .with_poll(poll)
            .with_wall_time(UNIX_EPOCH + Duration::from_secs(start_secs));

        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.wake_deadline(), None);

        rt.frame(3_600.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.wake_deadline(), None);
    }

    #[test]
    fn hidden_window_cancels_age_wakes_and_draws_once_when_visible_again() {
        let start_secs: u64 = 1_768_435_200;
        let start_ms = (start_secs * 1_000) as i64;
        let (app, _tokio, _snapshots) = quiet_app(Some(start_ms));
        let mut rt = Window::new(app, age_view, (100., 40.))
            .with_poll(poll)
            .with_wall_time(UNIX_EPOCH + Duration::from_secs(start_secs));

        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "now");
        assert_eq!(rt.wake_deadline(), Some(60.0));

        // Hiding cancels the armed wake and polling while hidden does not draw or re-arm wakes.
        rt.update(|app, tx| on_visibility(app, false, tx));
        rt.hidden_wake();
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.wake_deadline(), None);

        // Even hours later while hidden, polling does not draw or re-arm wakes.
        rt.advance_wall_time(Duration::from_secs(3 * 3_600));
        rt.hidden_wake();
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert_eq!(rt.wake_deadline(), None);

        // Becoming visible draws once with the updated age and arms the next hourly change.
        rt.update(|app, tx| on_visibility(app, true, tx));
        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 2);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "3h");
        assert_eq!(rt.wake_deadline(), Some(3_600.0));

        // Hiding and re-showing within the same hour still re-arms the same next-hour wake.
        rt.frame(600.0);
        assert_eq!(rt.state[&DRAWS].get(), 2);
        rt.update(|app, tx| on_visibility(app, false, tx));
        rt.hidden_wake();
        assert_eq!(rt.wake_deadline(), None);
        rt.advance_wall_time(Duration::from_secs(600));
        rt.update(|app, tx| on_visibility(app, true, tx));
        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 3);
        assert_eq!(rt.state[&SHOWN_TEXT].borrow().as_str(), "3h");
        assert_eq!(rt.wake_deadline(), Some(600.0 + 40.0 * 60.0));
    }

    #[test]
    fn live_only_events_use_frame_clock_without_view_mismatch_warnings() {
        let start_secs: u64 = 1_768_435_200;
        let start_ms = (start_secs * 1_000) as i64;
        let (app, _tokio, _snapshots) = quiet_app(Some(start_ms));
        let mut rt = Window::new(app, clock_view, (100., 40.))
            .with_poll(poll)
            .with_wall_time(UNIX_EPOCH + Duration::from_secs(start_secs));
        rt.check_live_only(true);

        rt.frame(0.0);
        // Advance past Rune's 0.25s live-only check window (still within the first minute) and
        // trigger a live-only press: the view still reads the committed frame clock, not wall time.
        rt.frame(0.5);
        rt.pointer_down(10.0, 10.0);
        rt.pointer_up(10.0, 10.0);
        rt.frame(0.0);
        assert_eq!(rt.state[&PRESSED].get(), 1);
        assert!(rt.live_only_warnings().is_empty(), "{:?}", rt.live_only_warnings());
    }

    #[test]
    fn reset_offer_disappears_at_its_cutoff_and_stops_waking() {
        let start_secs: u64 = 1_768_435_200;
        let start_ms = (start_secs * 1_000) as i64;
        let env = "00000000-0000-4000-8000-000000000001";
        let sid = "ses_000000000001FixtureFixture";
        let mut watched = empty_state("");
        with_inventory(&mut watched, env, &[]);
        let session = serde_json::from_value(json!({
            "sessionId": sid, "environmentId": env, "projectId": "prj_000000000001FixtureFixture",
            "parentSessionId": null, "title": "Work", "agent": "general", "harness": "claude",
            "provider": null, "model": null, "runtime": "hc", "directory": "/work", "to": [],
            "task": null, "execution": { "executionId": 7, "outcome": "failed", "summary": "limit", "endedAt": 1 },
            "terminal": null, "state": "open", "needs": null, "createdAt": 1, "activeAt": 1,
        }))
        .unwrap();
        sessions_read(&mut watched, env, &[session]);
        let failed = serde_json::from_value(json!({
            "type": "session.execution.failed",
            "eventId": "evt_000000000001FixtureFixture",
            "createdAt": start_ms,
            "environmentId": env,
            "durable": { "aggregateId": sid, "seq": 1, "version": 1 },
            "data": {
                "sessionId": sid,
                "executionId": 7,
                "failure": { "kind": "limit", "message": "limit", "resetAt": start_ms + 120_000 }
            }
        }))
        .unwrap();
        apply_event(&mut watched, &failed, start_ms);

        let (mut app, _tokio, _snapshots) = quiet_app(None);
        app[&LIMITED] = Some(watched.sessions.remove(0));
        let mut rt = Window::new(app, reset_view, (100., 40.))
            .with_poll(poll)
            .with_wall_time(UNIX_EPOCH + Duration::from_secs(start_secs));

        // Offer stays until resetAt + 1 minute (180 s).
        rt.frame(0.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert!(rt.state[&OFFERED].get());
        assert_eq!(rt.wake_deadline(), Some(180.0));

        rt.frame(179.0);
        assert_eq!(rt.state[&DRAWS].get(), 1);
        assert!(rt.state[&OFFERED].get());

        // At 180 s it redraws once without the offer and arms no further wake.
        rt.frame(1.0);
        assert_eq!(rt.state[&DRAWS].get(), 2);
        assert!(!rt.state[&OFFERED].get());
        assert_eq!(rt.wake_deadline(), None);
    }

    #[test]
    fn ninety_eight_ages_under_one_hour_repaint_once_per_minute() {
        const START_SECS: u64 = 1_768_435_200;
        const START_MS: i64 = (START_SECS * 1_000) as i64;
        fn many_ages_view(app: &App, _: &mut Cx<App>) -> El {
            clock::draw(app, app[&STORE].visible(), || {
                app[&DRAWS].set(app[&DRAWS].get() + 1);
                let now_ms = live_now();
                col().size(100.0, 40.0).children(
                    (0_i64..98).map(|i| text(relative_time(Some(START_MS - (i * 15_000 + i * 613 + 7)), now_ms))),
                )
            })
        }

        let (app, _tokio, _snapshots) = quiet_app(None);
        let mut rt = Window::new(app, many_ages_view, (100., 40.))
            .with_poll(poll)
            .with_wall_time(UNIX_EPOCH + Duration::from_secs(START_SECS + 12));

        rt.frame(0.0);
        let initial_draws = rt.state[&DRAWS].get();
        assert_eq!(rt.wake_deadline(), Some(48.0));

        for _ in 0..180 {
            rt.frame(1.0);
        }
        assert_eq!(rt.state[&DRAWS].get() - initial_draws, 3);
        assert_eq!(rt.wake_deadline(), Some(228.0));
    }
}
