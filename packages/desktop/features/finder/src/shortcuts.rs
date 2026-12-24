//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/shortcuts.rs at aa0908a79; changed: Rune's
//! elements and key caps, and the keys are those the kernel has.
//!
//! The list of the keyboard shortcuts, with the keys the person gave them, found by what they do and by their keys.

use rune::{El, KeySequence, ScrollSpec, TextEdit, col, row, text};
use rune_kit::{Kit, TextInput};
use vibest_kernel::{App, Command, keys};
use vibest_ui::parts::section_label;
use vibest_ui::style::{BODY, CARD_INSET_X, HEADING, INLINE_GAP};
use vibest_ui::theme::Palette;

use crate::{OPEN, Shows, caps};

pub const TITLE: &str = "Keyboard shortcuts";
const WIDTH: f32 = 460.0;
/// The most of the list that shows at once.
const HEIGHT: f32 = 480.0;
const PADDING: f32 = 16.0;
const ROW: f32 = 28.0;
const KEYS_GAP: f32 = 6.0;

pub struct Shortcut {
    /// What tells it from the others.
    id: String,
    label: String,
    group: &'static str,
    keys: Vec<KeySequence>,
    /// What it is found by: its label and its keys, as they are written and as they are shown.
    words: String,
}

impl Shortcut {
    /// `written` are the keys as keys.json has them.
    fn new(id: &str, label: String, command: &Command, keys: Vec<KeySequence>, written: &[&str]) -> Self {
        let shown: Vec<String> = keys.iter().map(|key| key.keycaps().join(" ")).collect();
        Self {
            id: id.into(),
            words: format!("{label} {} {}", written.join(" "), shown.join(" ")).to_lowercase(),
            label,
            group: command.group(),
            keys,
        }
    }
}

/// Whether all nine commands of a numbered family have the keys they come with.
fn is_usual(app: &App, family: &str) -> bool {
    (1..=9).all(|at| {
        let command = app.command(&format!("{family}:{at}"));
        command.is_some_and(|command| {
            let usual = command.keys.iter().filter_map(|key| keys::sequence(key));
            usual.eq(app.keys_of(&command.name))
        })
    })
}

/// The commands with a key that the window can run now, and the person's own entries. Of numbered ones with their usual
/// keys the first stands for all nine.
pub fn all(app: &App) -> Shows {
    let commands = app.commands().iter().filter(|command| command.can_run(app));
    let listed = commands.filter_map(|command| {
        let number = command.name.split_once(':').and_then(|(family, at)| {
            let at: usize = at.parse().ok()?;
            is_usual(app, family).then_some(at)
        });
        let label = match number {
            Some(1) => format!("{} to 9", command.label),
            Some(2..=9) => return None,
            _ => command.label.clone(),
        };
        let keys = app.keys_of(&command.name);
        let written = app.bound().iter().filter(|(_, (entry, _))| *entry == command.name);
        let written: Vec<&str> = written.map(|(key, _)| key.as_str()).collect();
        (!keys.is_empty()).then(|| Shortcut::new(&command.name, label, command, keys, &written))
    });
    let own = app.bound().iter().filter_map(|(key, (entry, command))| {
        let command = command.as_ref().filter(|command| command.can_run(app))?;
        let is_listed = entry.as_str().is_some_and(|name| app.command(name).is_some());
        let keys = (!is_listed).then(|| keys::sequence(key))??;
        Some(Shortcut::new(key, command.label.clone(), command, vec![keys], &[key]))
    });
    let mut all: Vec<Shortcut> = listed.chain(own).collect();
    let order: Vec<&str> = all.iter().map(|shortcut| shortcut.group).collect();
    all.sort_by_key(|shortcut| order.iter().position(|group| *group == shortcut.group));
    Shows::Shortcuts(all)
}

pub fn view(all: &[Shortcut], typed: &TextEdit, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let words = typed.text.to_lowercase();
    let fits = |shortcut: &&Shortcut| words.split_whitespace().all(|word| shortcut.words.contains(word));
    let mut group = "";
    let mut rows = vec![];
    for shortcut in all.iter().filter(fits) {
        if group != shortcut.group {
            group = shortcut.group;
            rows.push(section_label(group, p.muted));
        }
        rows.push(shortcut_row(shortcut, k));
    }
    if rows.is_empty() {
        rows.push(text("No shortcut fits").font(BODY).color(p.muted).px(CARD_INSET_X));
    }
    let field = TextInput::new(typed)
        .label("Find by name or key")
        .placeholder("Find by name or key")
        .width(None)
        .on_edit_opt(|app: &mut App| Some(&mut app[&OPEN].as_mut()?.field))
        .autofocus()
        .build(k);
    let rows = col()
        .key("shortcuts")
        .label(TITLE)
        .w_full()
        .max_h(HEIGHT)
        .scroll(ScrollSpec::default())
        .children(rows);
    col()
        .w(WIDTH)
        .padding(PADDING)
        .gap(INLINE_GAP)
        .child(text(TITLE).font(HEADING).color(p.foreground))
        .child(field.key("shortcuts-field"))
        .child(rows)
}

fn shortcut_row(shortcut: &Shortcut, k: &Kit) -> El {
    let label = text(shortcut.label.as_str()).font(BODY).color(k.c.text_base);
    row()
        .key(format!("shortcut-{}", shortcut.id))
        .label(shortcut.label.as_str())
        .w_full()
        .h(ROW)
        .px(CARD_INSET_X)
        .gap(KEYS_GAP)
        .center_y()
        .child(label.truncate().grow(1.0).shrink().min_w(0.0))
        .children(shortcut.keys.iter().map(|key| caps(key, k)))
}
