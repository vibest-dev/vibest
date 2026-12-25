//! From OpenCode, packages/desktop/crates/opencode-kernel/src/commands.rs at 43d7c61db (MIT); changed: the
//! names and keys of our commands, and no arguments, translations or slash commands.
//!
//! The commands: one table that the palette, the menu bar and the keys read.

use std::rc::Rc;

use rune::{KeySequence, Tx};

use crate::App;

type Run = Rc<dyn Fn(&mut App, &mut Tx)>;

/// Something the person can have done, from the menu bar, from the palette or by key.
#[derive(Clone)]
pub struct Command {
    /// Its name, by which the menu bar and a script have it too.
    pub name: String,
    pub label: String,
    /// The keys it has, the one to show first. Most have none.
    pub keys: Vec<KeySequence>,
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

    /// Gives it keys, as in `cmd+m`. Only what every Mac app has and what writes in a terminal gets some.
    pub fn keys(mut self, keys: &[&str]) -> Self {
        self.keys = keys.iter().map(|key| KeySequence::new(key)).collect();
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
