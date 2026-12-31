//! Menu bar status item and popover panel controller: tracks open questions, refreshes local
//! Claude usage at most every five minutes when opened, and routes panel clicks to Attention.

#[cfg(any(target_os = "macos", test))]
pub(crate) mod icon;
pub(crate) mod platform;
#[cfg(feature = "tooling")]
pub(crate) mod stories;
#[cfg(test)]
mod tests;
#[cfg(any(target_os = "macos", feature = "tooling"))]
pub(crate) mod view;

use std::cell::Cell;
use std::rc::Rc;
use std::sync::OnceLock;

use rune::{AppHandle, Tx, WakeKey};
use vibest_client::settings::files::FILES;
use vibest_client::store::{Page, STORE};
use vibest_client::work::Job;
use vibest_kernel::{App, Builder, Slot};
use vibest_state::clock::scope;
use vibest_state::menu_bar::{ClaudeUsage, MenuBarPanel, RowTarget, should_refresh_usage};
use vibest_ui::look::{self, Look};

use self::platform::{HostEvent, StatusBarHost};

#[cfg(feature = "tooling")]
pub use self::stories::STORIES;

const AGE_WAKE: WakeKey = WakeKey::new(0x7374_6174_7573_6272);

static WINDOW: OnceLock<AppHandle<App>> = OnceLock::new();
static STATUS_BAR: Slot<StatusBar> = Slot::new();

#[derive(Default)]
struct StatusBar {
    host: Option<Box<dyn StatusBarHost>>,
    visible: bool,
    count: Option<usize>,
    open: bool,
    usage: Option<ClaudeUsage>,
    usage_fetched_at: Option<f64>,
    usage_job: Option<Job<Result<Option<ClaudeUsage>, String>>>,
    usage_dirty: bool,
    store_version: Option<u64>,
    next_age_ms: Option<i64>,
    last_panel: Option<(MenuBarPanel, Look)>,
}

impl StatusBar {
    fn clear_open(&mut self, tx: &mut Tx) {
        self.open = false;
        self.usage_dirty = false;
        self.store_version = None;
        self.next_age_ms = None;
        self.last_panel = None;
        tx.cancel_wake(AGE_WAKE);
    }
}

pub fn register(app: &mut Builder) {
    app.slot(&STATUS_BAR).on_poll(poll);
    #[cfg(feature = "tooling")]
    app.slot(&stories::PANEL_STORY);
}

pub fn attach(window: AppHandle<App>) {
    WINDOW.set(window).ok();
}

fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let mut host = app[&STATUS_BAR]
        .host
        .take()
        .unwrap_or_else(|| platform::create(WINDOW.get().cloned()));
    let mut changed = false;

    let want_visible = app[&FILES].settings().menu_bar;
    if app[&STATUS_BAR].visible != want_visible {
        app[&STATUS_BAR].visible = want_visible;
        if !want_visible {
            app[&STATUS_BAR].count = None;
            app[&STATUS_BAR].clear_open(tx);
        }
        host.set_visible(want_visible);
    }

    let count = app[&STORE].attention_count();
    if app[&STATUS_BAR].visible && app[&STATUS_BAR].count != Some(count) {
        app[&STATUS_BAR].count = Some(count);
        host.set_count(count);
    }

    if app[&STATUS_BAR].usage_job.as_ref().is_some_and(Job::is_ready)
        && let Some(mut job) = app[&STATUS_BAR].usage_job.take()
        && let Some(Ok(usage)) = job.take()
        && app[&STATUS_BAR].usage != usage
    {
        app[&STATUS_BAR].usage = usage;
        app[&STATUS_BAR].usage_dirty = true;
    }

    let now_ms = tx.unix_ms();
    let mut just_opened = false;

    for event in host.take_events() {
        match event {
            HostEvent::ToggleIcon => {
                if !app[&STATUS_BAR].visible {
                    continue;
                }
                if app[&STATUS_BAR].open {
                    app[&STATUS_BAR].clear_open(tx);
                    host.close_panel();
                    just_opened = false;
                } else {
                    app[&STATUS_BAR].open = true;
                    maybe_refresh_usage(app, now, now_ms);
                    let (panel, look, next_age) = snapshot(app, now_ms);
                    let store_version = app.version(&STORE);
                    let status = &mut app[&STATUS_BAR];
                    status.usage_dirty = false;
                    status.store_version = Some(store_version);
                    status.next_age_ms = next_age;
                    status.last_panel = Some((panel.clone(), look.clone()));
                    host.open_panel(panel, look);
                    arm_age_wake(tx, next_age);
                    just_opened = true;
                }
            }
            HostEvent::Closed => {
                if app[&STATUS_BAR].open {
                    app[&STATUS_BAR].clear_open(tx);
                    host.close_panel();
                    just_opened = false;
                }
            }
            HostEvent::Activate(target) => {
                app[&STATUS_BAR].clear_open(tx);
                host.close_panel();
                host.bring_to_front();
                vibest_feature_panes::close_look(app);
                app[&STORE].open(Page::Attention);
                if let RowTarget::Ask(key) = target {
                    vibest_feature_hub::show_ask(app, key);
                }
                just_opened = false;
                changed = true;
            }
        }
    }

    if app[&STATUS_BAR].open && !just_opened {
        let store_version = app.version(&STORE);
        let status = &app[&STATUS_BAR];
        let look_changed = status
            .last_panel
            .as_ref()
            .is_none_or(|(_, prev_look)| prev_look != look::look(app));
        let age_due = status.next_age_ms.is_some_and(|at| now_ms >= at);
        if status.store_version != Some(store_version) || status.usage_dirty || look_changed || age_due {
            let (panel, look, next_age) = snapshot(app, now_ms);
            let same = app[&STATUS_BAR]
                .last_panel
                .as_ref()
                .is_some_and(|(prev_panel, prev_look)| prev_panel == &panel && prev_look == &look);
            let status = &mut app[&STATUS_BAR];
            status.usage_dirty = false;
            status.store_version = Some(store_version);
            status.next_age_ms = next_age;
            if !same {
                status.last_panel = Some((panel.clone(), look.clone()));
                host.update_panel(panel, look);
            }
            arm_age_wake(tx, next_age);
        }
    }

    app[&STATUS_BAR].host = Some(host);
    changed
}

fn maybe_refresh_usage(app: &mut App, now: f64, now_ms: i64) {
    let status = &app[&STATUS_BAR];
    if !should_refresh_usage(status.usage_fetched_at, now, status.usage_job.is_some()) {
        return;
    }
    if let Some(job) = app[&STORE].local_claude_usage(now_ms) {
        let status = &mut app[&STATUS_BAR];
        status.usage_job = Some(job);
        status.usage_fetched_at = Some(now);
    }
}

fn snapshot(app: &App, now_ms: i64) -> (MenuBarPanel, Look, Option<i64>) {
    let next_age = Rc::new(Cell::new(None));
    let (rows, total) = scope(now_ms, &next_age, || app[&STORE].menu_bar_rows(now_ms));
    let panel = MenuBarPanel {
        rows,
        total,
        usage: app[&STATUS_BAR].usage.clone(),
    };
    (panel, look::look(app).clone(), next_age.get())
}

fn arm_age_wake(tx: &mut Tx, next_age_ms: Option<i64>) {
    match next_age_ms {
        Some(at_ms) => {
            let wait_secs = ((at_ms - tx.unix_ms()).max(1) as f64) / 1_000.0;
            tx.wake_at_key(AGE_WAKE, tx.clock() + wait_secs);
        }
        None => tx.cancel_wake(AGE_WAKE),
    }
}
