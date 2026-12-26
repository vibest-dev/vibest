//! The fixed keys for standard Mac commands, terminal editing and the two View toggles (Cmd+B and Cmd+Shift+B).
//! Every other key goes to what has the keyboard.

use rune::{El, KeyBinding, Keymap, Tx};

use crate::{App, Command};

impl App {
    /// The keys for the window, which gets them through `rune::App::keymap`.
    pub fn keymap(&self) -> Keymap {
        let bindings = self.commands().iter().flat_map(|command| {
            let keys = command.keys.iter().cloned();
            keys.map(|key| KeyBinding::new(key, command.name.clone()))
        });
        bindings.fold(Keymap::new(), Keymap::with_binding)
    }

    /// Lets the root of the window hear the keys. What is inside it can take a command for itself with
    /// `El::on_action_id` and the command's name; a dialog keeps them all from the window.
    pub fn listen(&self, root: El) -> El {
        self.listen_to(root, |_| true)
    }

    /// Lets a part of the window hear the keys of these commands, so that it has them in a dialog too.
    pub fn listen_to(&self, part: El, is_heard: impl Fn(&Command) -> bool) -> El {
        let commands = self.commands().iter().filter(|command| !command.keys.is_empty());
        let heard = commands.filter(|command| is_heard(command)).cloned();
        heard.fold(part, |part, command| {
            part.on_action_id(command.name.clone(), move |app: &mut Self, tx: &mut Tx| {
                command.run(app, tx)
            })
        })
    }
}
