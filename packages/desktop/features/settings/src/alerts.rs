//! From the present client, apps/vibest-desktop/crates/app/src/ui/settings/alerts.rs at aa0908a79; changed: the rows are
//! those of `rows`, and Rune asks for the file.
//!
//! The Alerts page: sounds.

use std::path::Path;

use rune::{Cx, El, FileDialogOptions, Tx, row};
use rune_kit::{Kit, KitCx as _};
use vibest_client::settings::Settings;
use vibest_client::settings::files::FILES;
use vibest_client::sound::{self, Which};
use vibest_kernel::App;
use vibest_ui::messages;
use vibest_ui::parts::pill;
use vibest_ui::style::INLINE_GAP;

use crate::Group;
use crate::rows::{Row, switch};

const FILE: &str = "Choose a file…";

pub fn page(app: &App, cx: &Cx<App>) -> Vec<Group> {
    let sounds = vec![
        switch(app, "Play sounds", |s| s.sounds, |s, on| s.sounds = on)
            .about("When an agent needs you, and when one finishes while you look at something else."),
        chosen(
            app,
            "An agent needs you",
            |s| &s.sound_needs_you,
            |s, sound| s.sound_needs_you = sound,
        ),
        chosen(
            app,
            "An agent finished",
            |s| &s.sound_finished,
            |s, sound| s.sound_finished = sound,
        ),
        Row::own("listen", "Listen", listen(&cx.kit())),
    ];
    #[cfg(target_os = "macos")]
    {
        let menu_bar = vec![
            switch(app, "Show in menu bar", |s| s.menu_bar, |s, on| s.menu_bar = on)
                .about("Shows open questions and Claude's usage in the macOS menu bar."),
        ];
        vec![("Sounds", sounds), ("Menu bar", menu_bar)]
    }
    #[cfg(not(target_os = "macos"))]
    {
        vec![("Sounds", sounds)]
    }
}

/// Plays each of the two.
fn listen(k: &Kit) -> El {
    let play = |name: &str, label: &str, which: Which| {
        pill(label, false)
            .on_press(move |app: &mut App| sound::play(which, app[&FILES].settings()))
            .build(k)
            .key(name)
    };
    row()
        .gap(INLINE_GAP)
        .child(play("play-needs-you", "Needs you", |s| &s.sound_needs_you))
        .child(play("play-finished", "Finished", |s| &s.sound_finished))
}

/// A sound of macOS or a file; choosing one plays it.
fn chosen(app: &App, title: &str, get: Which, set: fn(&mut Settings, String)) -> Row {
    let sound = get(app[&FILES].settings());
    let is_usual = sound == get(&Settings::default());
    let name = Path::new(sound).file_name().and_then(|name| name.to_str());
    let names = |_: &App| {
        let file = FILE.to_string();
        sound::NAMES.iter().cloned().chain([file]).collect()
    };
    let take = move |app: &mut App, sound: &str| {
        app[&FILES].change(|settings| set(settings, sound.into()));
        sound::play(get, app[&FILES].settings());
    };
    let list = Row::list(title, name.unwrap_or(sound), names, move |app, picked, tx| {
        if picked != FILE {
            return take(app, picked);
        }
        let options = FileDialogOptions {
            title: "Choose a sound".into(),
            ..FileDialogOptions::default()
        };
        tx.open_file(options, move |app: &mut App, picked, tx: &mut Tx| match picked {
            Ok(Some(file)) => take(app, &file.to_string_lossy()),
            Ok(None) => {}
            Err(error) => messages::failed(app, "Couldn't choose a file", error.to_string(), tx),
        });
    });
    list.usual(is_usual, move |app| {
        app[&FILES].change(|settings| set(settings, get(&Settings::default()).into()));
    })
}
