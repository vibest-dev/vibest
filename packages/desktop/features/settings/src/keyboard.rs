//! From the present client, apps/vibest-desktop/crates/app/src/ui/settings/keyboard.rs and `give_key` of settings/files.rs
//! at aa0908a79; changed: Rune's elements, and the button that waits hears the keys itself.
//!
//! The Keyboard page: what each key does.

use std::collections::BTreeSet;

use rune::{El, Key, KeyEvent, Tx, row};
use rune_kit::{Keybind, Kit};
use vibest_client::settings::OptionKey;
use vibest_client::settings::files::FILES;
use vibest_kernel::keys::{TERMINAL, sequence, written};
use vibest_kernel::{App, Command};
use vibest_ui::dialog::confirm;
use vibest_ui::icons;
use vibest_ui::parts::{icon_button, pill};
use vibest_ui::style::{INLINE_GAP, INLINE_GAP_TIGHT};

use crate::pressed::pressed;
use crate::rows::{Row, choice};
use crate::{Group, OPEN};

pub fn page(app: &App, k: &Kit) -> Vec<Group> {
    let option = choice(
        app,
        "Option key as Alt",
        &[
            (OptionKey::On, "Both"),
            (OptionKey::Left, "Left"),
            (OptionKey::Right, "Right"),
            (OptionKey::Off, "Neither"),
            (OptionKey::Auto, "By keyboard layout"),
        ],
        |s| s.option_key,
        |s, key| s.option_key = key,
    )
    .about("Programs in a terminal get Alt; an Option key that isn't Alt types characters.");
    let mut groups: Vec<Group> = vec![("Terminal", vec![option])];
    let mut put = |title: &'static str, item: Row| match groups.iter_mut().find(|(other, _)| *other == title) {
        Some((_, items)) => items.push(item),
        None => groups.push((title, vec![item])),
    };
    for command in app.commands() {
        put(command.group(), command_row(app, command, k));
    }
    // An entry of keys.json with arguments of its own can be taken away here, and is written in the file.
    for (key, (entry, command)) in app.bound() {
        let is_listed = entry.as_str().is_some_and(|name| app.command(name).is_some());
        if let Some(command) = command.as_ref().filter(|_| !is_listed) {
            put("Your own", Row::own(key, &command.label, chip(key, k)));
        }
    }
    // A person looks for the commands first.
    groups.rotate_left(1);
    groups
}

fn keys_of(app: &App, name: &str) -> BTreeSet<String> {
    let bound = app.bound().iter().filter(|(_, (entry, _))| *entry == name);
    bound.map(|(key, _)| key.clone()).collect()
}

/// A command with its keys, each with a button that takes it away, and one that waits for another key.
fn command_row(app: &App, command: &Command, k: &Kit) -> Row {
    let name = &command.name;
    let usual: BTreeSet<String> = command.keys.iter().filter_map(|key| written(key)).collect();
    let keys = keys_of(app, name);
    let control = row()
        .gap(INLINE_GAP)
        .center_y()
        .children(keys.iter().map(|key| chip(key, k)))
        .child(add(app, name, k));
    let of = name.clone();
    Row::own(name, &command.label, control).usual(keys == usual, move |app| {
        for key in keys_of(app, &of).difference(&usual) {
            give(app, key, TERMINAL);
        }
        for key in &usual {
            give(app, key, &of);
        }
    })
}

/// The button that waits for a key, for as long as it has the keyboard.
fn add(app: &App, name: &str, k: &Kit) -> El {
    let waits = app[&OPEN].waiting.as_deref() == Some(name);
    let words = if waits { "Press the keys…" } else { "Add" };
    let id = format!("add-key-{name}");
    let (command, button, left) = (name.to_string(), id.clone(), name.to_string());
    pill(words, false)
        .on_press(move |app: &mut App, tx: &mut Tx| {
            app[&OPEN].waiting = (!waits).then(|| command.clone());
            tx.focus(button.as_str(), false);
        })
        .build(k)
        .key(id)
        .on_focus_change(move |app: &mut App, has_keyboard, _: &mut Tx| {
            let waiting = &mut app[&OPEN].waiting;
            if !has_keyboard && waiting.as_deref() == Some(left.as_str()) {
                *waiting = None;
            }
        })
        // A key that is bound does what it is bound to before the button hears of it otherwise.
        .on_key_preview(hear)
}

fn hear(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    let Some(command) = app[&OPEN].waiting.clone() else {
        return false;
    };
    let key = pressed(event, tx);
    if event.key == Key::Escape || key.is_some() {
        app[&OPEN].waiting = None;
    }
    if let Some(key) = key {
        take(app, key, command);
    }
    true
}

/// Gives the key to the command, and asks first when another one has it.
fn take(app: &mut App, key: String, name: String) {
    let owner = app.bound().get(&key).filter(|(entry, _)| *entry != name);
    let owner = owner.and_then(|(_, command)| Some(command.as_ref()?.label.clone()));
    let label = app.command(&name).map(|command| command.label.clone());
    let (Some(owner), Some(label)) = (owner, label) else {
        return give(app, &key, &name);
    };
    confirm(
        app,
        format!("\"{owner}\" has this key"),
        format!("Give it to \"{label}\" instead?"),
        "Change",
        move |app, _| give(app, &key, &name),
    );
}

/// Gives a key, as [`written`] writes it, to a command, or with [`TERMINAL`] back to the program in the terminal.
fn give(app: &mut App, key: &str, command: &str) {
    let is_it = |other: &str| written(other).as_deref() == Some(key);
    let mut person = app[&FILES].keys().clone();
    person.retain(|other, _| !is_it(other));
    let mut commands = app.commands().iter();
    let usual = commands.find(|command| command.keys.iter().any(|other| is_it(other)));
    if usual.map_or(TERMINAL, |command| &command.name) != command {
        person.insert(key.into(), command.into());
    }
    app[&FILES].change_keys(person);
}

fn chip(key: &str, k: &Kit) -> El {
    let caps = sequence(key).map(|key| Keybind::new(&key.keycaps()).build(k));
    let of = key.to_string();
    let drop = icon_button(&icons::X, "Take this key away", false)
        .on_press(move |app: &mut App| give(app, &of, TERMINAL))
        .build(k)
        .key(format!("drop-key-{key}"));
    row().gap(INLINE_GAP_TIGHT).center_y().children(caps).child(drop)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use tokio::runtime::Handle;
    use vibest_client::settings::files::Files;
    use vibest_client::work::Work;
    use vibest_kernel::Builder;
    use vibest_kernel::keys::Keys;

    use super::*;

    fn sidebar(app: &mut Builder) {
        app.command(Command::new("sidebar.toggle", "Sidebar", |_, _| {}).keys(&["cmd-b"]));
    }

    #[tokio::test]
    async fn the_usual_key_again_is_no_change() {
        let mut app = App::new(&[sidebar]);
        app.put(&FILES, Files::new(None, &Work::new(Handle::current(), Arc::new(|| {}))));
        give(&mut app, "cmd-e", "sidebar.toggle");
        give(&mut app, "cmd-b", TERMINAL);
        let changed = [("cmd-b", TERMINAL), ("cmd-e", "sidebar.toggle")];
        let changed: Keys = changed.map(|(key, name)| (key.into(), name.into())).into();
        assert_eq!(*app[&FILES].keys(), changed);

        give(&mut app, "cmd-b", "sidebar.toggle");
        give(&mut app, "cmd-e", TERMINAL);
        assert!(app[&FILES].keys().is_empty());
    }
}
