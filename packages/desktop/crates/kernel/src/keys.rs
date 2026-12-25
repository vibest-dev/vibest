//! From apps/vibest-desktop/crates/app/src/keys.rs at e0b634ffa; changed: the keys go to Rune's keymap.
//!
//! What the keys do: the usual keys of the commands with the changes in the person's keys.json.

use std::collections::BTreeMap;

use rune::{Chord, ChordKey, ChordMod, El, KeyBinding, KeySequence, Keymap, Tx};
use serde::Deserialize;
use serde_json::{Map, Value};

use crate::{App, Args, Command};

/// What each key does, by key, as keys.json writes it: the name of a command, `name:value` for one that takes a value,
/// [`TERMINAL`], or `{ "command": name, "args": { … } }`.
pub type Keys = BTreeMap<String, Value>;

/// The name that gives a key back to the program in the terminal.
pub const TERMINAL: &str = "terminal";

/// The command that brings the usual keys back. It keeps its keys whatever keys.json says.
const RESET: &str = "keys.reset";

/// The entry each key has now and the command it stands for, by key as [`written`] writes it.
pub type Bound = BTreeMap<String, (Value, Option<Command>)>;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WithArgs {
    command: String,
    #[serde(default)]
    args: Map<String, Value>,
}

/// The name of an entry's action in Rune's keymap: a command's own name when it has no arguments.
fn action(entry: &Value) -> String {
    entry.as_str().map_or_else(|| entry.to_string(), str::to_string)
}

/// One stroke as keys.json writes it, such as `cmd-shift-p` or `cmd--`.
fn stroke(text: &str) -> Option<Chord> {
    let (held, key) = match text.strip_suffix('-') {
        Some("") => (None, "-"),
        Some(held) => (Some(held.strip_suffix('-')?), "-"),
        None => text
            .rsplit_once('-')
            .map_or((None, text), |(held, key)| (Some(held), key)),
    };
    let held = held.map(|held| held.replace('-', "+").replace("secondary", "cmd") + "+");
    Chord::parse(&(held.unwrap_or_default() + key)).ok()
}

/// A key as keys.json writes it. None when it is no key.
pub fn sequence(key: &str) -> Option<KeySequence> {
    let chords = key.split_whitespace().map(stroke).collect::<Option<Vec<_>>>()?;
    KeySequence::from_chords(chords).ok()
}

/// A key in the one way we write it: a person can write the same key in several ways. None when it is no key.
pub fn written(key: &str) -> Option<String> {
    let strokes = sequence(key)?.chords().iter().map(written_stroke).collect::<Vec<_>>();
    Some(strokes.join(" "))
}

fn written_stroke(chord: &Chord) -> String {
    let mut shift = chord.has(ChordMod::Shift);
    let key = match chord.key() {
        // Rune reads the braces as Shift with the brackets; keys.json has them as they are typed.
        ChordKey::Char('[') if shift => {
            shift = false;
            "{".to_string()
        }
        ChordKey::Char(']') if shift => {
            shift = false;
            "}".to_string()
        }
        ChordKey::Char(' ') => "space".to_string(),
        ChordKey::Char(key) => key.to_string(),
        _ => chord.to_string().rsplit('+').next().unwrap_or_default().to_string(),
    };
    let held = [
        (chord.has(ChordMod::Ctrl), "ctrl-"),
        (chord.has(ChordMod::Alt), "alt-"),
        (chord.has(ChordMod::Super), "cmd-"),
        (shift, "shift-"),
    ];
    let held: String = held
        .into_iter()
        .filter(|(held, _)| *held)
        .map(|(_, name)| name)
        .collect();
    held + &key
}

impl App {
    /// The command an entry of keys.json stands for. None leaves the key to the program in the terminal.
    pub fn command_of(&self, entry: &Value) -> Result<Option<Command>, String> {
        let (name, mut args) = match entry {
            Value::String(name) if name == TERMINAL => return Ok(None),
            Value::String(name) => (name.clone(), Map::new()),
            entry => {
                let entry = WithArgs::deserialize(entry).map_err(|error| error.to_string())?;
                (entry.command, entry.args)
            }
        };
        if args.is_empty()
            && let Some(command) = self.command(&name)
        {
            return Ok(Some(command.clone()));
        }
        let (name, value) = name
            .split_once(':')
            .map_or((name.as_str(), None), |(name, value)| (name, Some(value)));
        let family = self.parts.families.iter().find(|family| family.name == name);
        let Some((family, first)) = family.and_then(|family| Some((family, *family.takes.first()?))) else {
            return Err(match self.command(name) {
                Some(_) => format!("{name} takes no arguments"),
                None => format!("there is no command {name}"),
            });
        };
        if let Some(value) = value {
            args.insert(first.to_string(), value.into());
        }
        if args.len() == 1
            && let Some(Value::String(value)) = args.get(first)
            && let Some(command) = self.command(&format!("{name}:{value}"))
        {
            return Ok(Some(command.clone()));
        }
        let is_known = args.keys().all(|arg| family.takes.contains(&arg.as_str()));
        let args = Args(args);
        let command = is_known.then(|| (family.read)(&args)).flatten();
        let wrong = || {
            format!(
                "{name} takes {}, not {}",
                family.takes.join(", "),
                Value::Object(args.0.clone())
            )
        };
        command.map(Some).ok_or_else(wrong)
    }

    /// Gives the commands their keys, with the changes in the person's keys.json, in place of the ones they had. Answers
    /// what is wrong with the entries it cannot read. The window hears the new keys once it gets [`Self::keymap`].
    pub fn bind(&mut self, person: &Keys) -> Vec<String> {
        let usual = |command: &Command| {
            let name = Value::from(command.name.as_str());
            let keys = command.keys.clone().into_iter();
            keys.map(move |key| (key, name.clone())).collect::<Vec<_>>()
        };
        let person = person.iter().map(|(key, entry)| (key.clone(), entry.clone()));
        let reset = self.command(RESET).into_iter().flat_map(usual);
        let entries: Vec<_> = self
            .commands()
            .iter()
            .flat_map(usual)
            .chain(person)
            .chain(reset)
            .collect();
        let mut keys = Bound::new();
        let mut unreadable = vec![];
        for (key, entry) in entries {
            let written = written(&key).ok_or("there is no such key".to_string());
            match written.and_then(|written| Ok((written, self.command_of(&entry)?))) {
                Ok((written, command)) => {
                    keys.insert(written, (entry, command));
                }
                Err(why) => unreadable.push(format!("{key}: {why}")),
            }
        }
        *self.keys = keys;
        unreadable
    }

    /// What each key does now.
    pub fn bound(&self) -> &Bound {
        &self.keys
    }

    /// The keys a command has now, its usual ones first.
    pub fn keys_of(&self, name: &str) -> Vec<KeySequence> {
        let usual = self.command(name).map_or(&[][..], |command| &command.keys);
        let place = |key: &str| usual.iter().position(|usual| written(usual).as_deref() == Some(key));
        let mut keys: Vec<_> = self
            .keys
            .iter()
            .filter(|(_, (entry, _))| *entry == name)
            .map(|(key, _)| key)
            .collect();
        keys.sort_by_key(|key| place(key).unwrap_or(usize::MAX));
        keys.into_iter().filter_map(|key| sequence(key)).collect()
    }

    /// The keys for the window: at its start through `rune::App::keymap`, after a change through `Tx::set_keymap`.
    pub fn keymap(&self) -> Keymap {
        let bindings = self.keys.iter().filter(|(_, (_, command))| command.is_some());
        let bindings = bindings.filter_map(|(key, (entry, _))| Some(KeyBinding::new(sequence(key)?, action(entry))));
        bindings.fold(Keymap::new(), Keymap::with_binding)
    }

    /// Lets the root of the window hear the keys. What is inside it can take a command for itself with
    /// `El::on_action_id` and the command's name; a dialog keeps them all from the window.
    pub fn listen(&self, root: El) -> El {
        self.listen_to(root, |_| true)
    }

    /// Lets a part of the window hear the keys of these commands, so that it has them in a dialog too.
    pub fn listen_to(&self, part: El, is_heard: impl Fn(&Command) -> bool) -> El {
        let bound = self
            .keys
            .values()
            .filter_map(|(entry, command)| Some((action(entry), command.clone()?)));
        let heard = bound.filter(|(_, command)| is_heard(command));
        heard.fold(part, |part, (action, command)| {
            part.on_action_id(action, move |app: &mut Self, tx: &mut Tx| command.run(app, tx))
        })
    }
}
