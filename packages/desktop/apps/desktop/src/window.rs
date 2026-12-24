//! What the window itself can do. The menu bar has macOS's own items for these.

use vibest_kernel::{Builder, Command};

pub fn register(app: &mut Builder) {
    let minimize = Command::new("window.minimize", "Minimize", |_, tx| tx.minimize());
    let hide = Command::new("app.hide", "Hide Vibest", |_, tx| tx.hide_app());
    let quit = Command::new("app.quit", "Quit Vibest", |_, tx| tx.quit());
    app.command(minimize.keys(&["cmd-m"]))
        .command(hide.keys(&["cmd-h"]))
        .command(quit.keys(&["cmd-q"]));
}
