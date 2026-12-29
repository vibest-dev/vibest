//! From the present client, apps/vibest-desktop/crates/app/src/alerts.rs at aa0908a79; changed: what there is to tell is
//! worked out by the client's `alerts`, and Rune's messages show it.
//!
//! What a change tells the person, as a message in the corner: an agent needs them or has finished, which a press opens; a
//! machine needs a login; and a file of their settings can't be read.

#![forbid(unsafe_code)]

#[cfg(test)]
mod tests;

use rune::{El, Tx, row, text};
use rune_kit::{Kit, KitCx as _};
use vibest_client::alerts::{Alert, Alerts, News};
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::{App, Builder, Slot};
use vibest_ui::feedback::copy_button;
use vibest_ui::messages::{self, Kind, Message};
use vibest_ui::parts::pill;
use vibest_ui::style::{INLINE_GAP, TEXT_SM_MONO};
use vibest_ui::theme::Palette;

/// The key of what is said about the person's files.
const WRONG_FILES: &str = "wrong-files";

#[derive(Default)]
struct Followed {
    alerts: Option<Alerts>,
    /// The versions of the store and of the person's files that were followed last.
    store: Option<u64>,
    files: Option<u64>,
    /// The window has the keyboard.
    has_focus: bool,
    close_look: Option<fn(&mut App)>,
    show_session_ask: Option<fn(&mut App, &str, &str)>,
}

static FOLLOWED: Slot<Followed> = Slot::new();

pub fn register(app: &mut Builder) {
    app.slot(&FOLLOWED).on_poll(poll);
}

/// Hands over what closes a look into a session and what unfolds a waiting item in Overview, before the window opens.
pub fn join(app: &mut App, close_look: fn(&mut App), show_session_ask: fn(&mut App, &str, &str)) {
    app[&FOLLOWED].close_look = Some(close_look);
    app[&FOLLOWED].show_session_ask = Some(show_session_ask);
}

/// Hears that the window got or lost the keyboard.
pub fn on_window_focus(app: &mut App, on: bool) {
    app[&FOLLOWED].has_focus = on;
}

fn poll(app: &mut App, _: f64, tx: &mut Tx) -> bool {
    let (store, files) = (app.version(&STORE), app.version(&FILES));
    let has_files = app[&FOLLOWED].files != Some(files);
    if has_files {
        app[&FOLLOWED].files = Some(files);
        warn(app, tx);
    }
    if app[&FOLLOWED].store == Some(store) {
        return has_files;
    }
    let followed = &mut app[&FOLLOWED];
    followed.store = Some(store);
    let (alerts, has_focus) = (followed.alerts.take(), followed.has_focus);
    let mut alerts = alerts.unwrap_or_else(|| Alerts::new(&app[&STORE]));
    let news = alerts.follow(&app[&STORE], app[&FILES].settings(), has_focus);
    app[&FOLLOWED].alerts = Some(alerts);
    let has_news = !news.is_empty();
    for alert in news {
        tell(app, alert, tx);
    }
    has_files || has_news
}

fn login_key(environment_id: &str) -> String {
    format!("login-{environment_id}")
}

fn tell(app: &mut App, alert: Alert, tx: &mut Tx) {
    let message = match alert {
        Alert::Session {
            news,
            environment_id,
            session_id,
            title,
            project,
        } => {
            let kind = match news {
                News::NeedsYou => Kind::Warning,
                News::Finished => Kind::Done,
            };
            let message = Message::new(kind, title).text(project);
            message
                .key(format!("{environment_id}:{session_id}"))
                .on_press(move |app, _| {
                    if let Some(close_look) = app[&FOLLOWED].close_look {
                        close_look(app);
                    }
                    app[&STORE].open_session(&environment_id, &session_id);
                    if news == News::NeedsYou
                        && let Some(show_session_ask) = app[&FOLLOWED].show_session_ask
                    {
                        show_session_ask(app, &environment_id, &session_id);
                    }
                })
        }
        Alert::Login {
            environment_id,
            title,
            line,
        } => {
            let message = Message::new(Kind::Warning, title)
                .key(login_key(&environment_id))
                .stays();
            message.more(move |app, cx| login(app, &line, &cx.kit()))
        }
        Alert::LoggedIn { environment_id } => return messages::close(app, &login_key(&environment_id), tx),
    };
    messages::show(app, message, tx);
}

/// The command, the button that runs it in a terminal and one that copies it.
fn login(app: &App, line: &str, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let words = text(line)
        .font(TEXT_SM_MONO)
        .color(p.foreground)
        .wrap_anywhere()
        .shrink()
        .min_w(0.0);
    let command = line.to_string();
    let run = pill("Log in", true).on_press(move |app: &mut App| app[&STORE].run_line(command.clone()));
    row()
        .center_y()
        .gap(INLINE_GAP)
        .child(words)
        .child(run.build(k).key("log-in"))
        .child(copy_button(app, "copy-login", "Copy command", line.into(), k))
}

/// Says what is wrong with the files of the person's settings, until it is right.
fn warn(app: &mut App, tx: &mut Tx) {
    let mistakes = app[&FILES].mistakes();
    if mistakes.is_empty() {
        return messages::close(app, WRONG_FILES, tx);
    }
    let message = Message::new(Kind::Warning, "Settings can't be read").text(mistakes.join("\n"));
    messages::show(app, message.key(WRONG_FILES), tx);
}
