//! From OpenCode, packages/desktop/crates/opencode-kernel/src/commands.rs at 43d7c61db (MIT); changed: the
//! names, keys and arguments of our commands, and no translations or slash commands.
//!
//! The commands: one table that the palette, the menu bar, the list of shortcuts and the keys read.

use std::rc::Rc;

use rune::Tx;
use serde_json::{Map, Value};

use crate::App;

type Run = Rc<dyn Fn(&mut App, &mut Tx)>;

/// Something the person can have done, by key, from the menu bar or from the palette.
#[derive(Clone)]
pub struct Command {
    /// Its name in keys.json.
    pub name: String,
    pub label: String,
    /// The keys it has when keys.json says nothing about it, the one to show first.
    pub keys: Vec<String>,
    can_run: fn(&App) -> bool,
    run: Run,
}

impl Command {
    pub fn new(name: impl Into<String>, label: impl Into<String>, run: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        Self {
            name: name.into(),
            label: label.into(),
            keys: vec![],
            can_run: |_| true,
            run: Rc::new(run),
        }
    }

    pub fn keys(mut self, keys: &[&str]) -> Self {
        self.keys = keys.iter().map(|key| key.to_string()).collect();
        self
    }

    /// Says when it can run. While it cannot, no list shows it, the menu bar greys it, and its keys go on to what has
    /// the keyboard.
    pub fn when(mut self, can_run: fn(&App) -> bool) -> Self {
        self.can_run = can_run;
        self
    }

    pub fn can_run(&self, app: &App) -> bool {
        (self.can_run)(app)
    }

    /// Runs it if it can run now, and answers whether it did.
    pub fn run(&self, app: &mut App, tx: &mut Tx) -> bool {
        let can_run = self.can_run(app);
        if can_run {
            (self.run)(app, tx);
        }
        can_run
    }

    /// The heading it stands under in a list.
    pub fn group(&self) -> &'static str {
        match self.name.split(['.', ':']).next() {
            Some("session" | "tab") => "Tab",
            Some("pane") => "Pane",
            Some("agent") => "Agent",
            Some("project") => "Project",
            Some("terminal" | "send") => "Terminal",
            Some("theme") => "Theme",
            _ => "Window",
        }
    }
}

/// Commands that take arguments. An entry of keys.json writes one as `name:value`, which gives the first argument, or as
/// `{ "command": name, "args": { … } }`.
#[derive(Clone, Copy)]
pub struct Family {
    pub name: &'static str,
    /// The arguments it knows.
    pub takes: &'static [&'static str],
    /// The command for these arguments, or None when they make no sense.
    pub read: fn(&Args) -> Option<Command>,
}

/// The arguments of an entry in keys.json.
pub struct Args(pub(crate) Map<String, Value>);

impl Args {
    pub fn text(&self, name: &str) -> Option<&str> {
        self.0.get(name)?.as_str()
    }

    /// A whole number, which `name:value` gives as text.
    pub fn whole(&self, name: &str) -> Option<i64> {
        let value = self.0.get(name)?;
        value.as_i64().or_else(|| value.as_str()?.parse().ok())
    }

    pub fn number(&self, name: &str) -> Option<f64> {
        self.0.get(name)?.as_f64()
    }
}

impl App {
    /// Every command, in the order a list shows them.
    pub fn commands(&self) -> &[Command] {
        &self.parts.commands
    }

    pub fn command(&self, name: &str) -> Option<&Command> {
        self.commands().iter().find(|command| command.name == name)
    }

    /// Runs the command of this name if it can run now, and answers whether it did.
    pub fn run(&mut self, name: &str, tx: &mut Tx) -> bool {
        let command = self.command(name).cloned();
        command.is_some_and(|command| command.run(self, tx))
    }
}
