//! From the present client, apps/vibest-desktop/crates/app/src/keys.rs and ui/shell.rs at 1761c6f50; changed: what a
//! command does stands beside its name. "Hide others" and "Show all" are only in the menu bar, where macOS has them.
//!
//! The commands of the window itself.

use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::{Builder, Command};

pub fn register(app: &mut Builder) {
    let commands = [
        Command::new("sidebar.toggle", "Show or hide the sidebar", super::reveal::toggle).keys(&["cmd+b"]),
        Command::new("panel.toggle", "Show or hide the panel", |app, _| {
            app[&STORE].toggle_side();
        })
        .keys(&["cmd+shift+b"])
        .when(|app| app[&STORE].group().is_some() || app[&STORE].bot_pane().is_some()),
        Command::new("zoom.in", "Zoom in", |app, _| app[&FILES].zoom_by(1)),
        Command::new("zoom.out", "Zoom out", |app, _| app[&FILES].zoom_by(-1)),
        Command::new("zoom.reset", "Actual size", |app, _| app[&FILES].zoom_by(0)),
        Command::new("window.minimize", "Minimize", |_, tx| tx.minimize()).keys(&["cmd+m"]),
        Command::new("window.zoom", "Zoom window", |_, tx| tx.toggle_maximized()),
        Command::new("window.close", "Close window", |_, tx| tx.hide_app()),
        Command::new("app.hide", "Hide Vibest", |_, tx| tx.hide_app()).keys(&["cmd+h"]),
        Command::new("app.restart", "Restart Vibest", |_, tx| tx.relaunch()),
        Command::new("app.quit", "Quit Vibest", |_, tx| tx.quit()).keys(&["cmd+q"]),
    ];
    for command in commands {
        app.command(command);
    }
}
