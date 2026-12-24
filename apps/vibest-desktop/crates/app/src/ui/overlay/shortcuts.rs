//! The list of the keyboard shortcuts, with the keys the person gave them, found by what they do and by their keys.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::input::{Input, InputEvent, InputState};
use gpui_kit::component::kbd::Kbd;
use gpui_kit::component::{WindowExt as _, h_flex, v_flex};
use gpui_kit::{
    App, AppContext as _, Context, Entity, InteractiveElement, IntoElement, Keystroke, ParentElement, Render, Styled,
    Window, div, px,
};

use super::Opens;
use super::list::keyed;
use crate::glass;
use crate::keys::{self, OpenShortcuts};
use crate::style::{BODY, CARD_INSET_X, INLINE_GAP, palette, scaled};
use crate::ui::parts::{color, id, section_label};

pub const OPEN: Opens = Some(|_, window, cx| open(window, cx));

const WIDTH: f32 = 460.;
const ROW: f32 = 28.;

struct Shortcut {
    name: String,
    label: String,
    group: &'static str,
    keys: Vec<Kbd>,
    /// What it is found by: its label and its keys, as they are written and as they are shown.
    words: String,
}

/// A key as GPUI writes it, as pictures of keys: one for each stroke.
pub fn kbds(key: &str, cx: &App) -> Vec<Kbd> {
    strokes(key, cx).into_iter().map(Kbd::new).collect()
}

fn strokes(key: &str, cx: &App) -> Vec<Keystroke> {
    let os = cx.platform_info().os;
    let strokes = key
        .split(' ')
        .filter_map(|stroke| Keystroke::parse_with_os(stroke, os).ok());
    strokes.collect()
}

/// Whether all nine commands of a numbered family have the keys they come with.
fn is_usual(family: &str, cx: &App) -> bool {
    let mut numbered = (1..=9).map(|at| format!("{family}:{at}"));
    let usual = keys::commands();
    numbered.all(|name| {
        let usual = usual.iter().find(|command| command.name == name);
        let usual = usual.into_iter().flat_map(|command| &command.keys);
        keys::keys_of(&name.into(), cx) == usual.filter_map(|key| keys::written(key, cx)).collect()
    })
}

/// The commands with a key that the window can run now, and the person's own entries. Of numbered ones with their usual
/// keys the first stands for all nine.
fn shortcuts(window: &Window, cx: &App) -> Vec<Shortcut> {
    let listed = keys::commands().into_iter().map(|command| {
        let keys = keys::keys_of(&command.name.as_str().into(), cx);
        (keys.into_iter().collect::<Vec<String>>(), command)
    });
    let own = keys::own(cx).into_iter().map(|(key, command)| (vec![key], command));
    let shortcuts = listed.chain(own).filter_map(|(keys, command)| {
        let number = command.name.split_once(':').and_then(|(family, at)| {
            let at: usize = at.parse().ok()?;
            is_usual(family, cx).then_some(at)
        });
        let label = match number {
            Some(1) => format!("{} to 9", command.label),
            Some(2..=9) => return None,
            _ => command.label.clone(),
        };
        let runs = command.in_terminal() || window.is_action_available(command.action.as_ref(), cx);
        if keys.is_empty() || !runs {
            return None;
        }
        let strokes: Vec<Keystroke> = keys.iter().flat_map(|key| strokes(key, cx)).collect();
        let shown: Vec<String> = strokes.iter().map(Kbd::format).collect();
        Some(Shortcut {
            words: format!("{label} {} {}", keys.join(" "), shown.join(" ")).to_lowercase(),
            group: command.group(),
            name: command.name,
            label,
            keys: strokes.into_iter().map(Kbd::new).collect(),
        })
    });
    shortcuts.collect()
}

struct Shortcuts {
    all: Vec<Shortcut>,
    field: Entity<InputState>,
}

impl Render for Shortcuts {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let muted = color(palette(cx).muted);
        let typed = self.field.read(cx).value().to_lowercase();
        let fits = |shortcut: &&Shortcut| typed.split_whitespace().all(|word| shortcut.words.contains(word));
        let mut group = "";
        let mut rows = vec![];
        for shortcut in self.all.iter().filter(fits) {
            if group != shortcut.group {
                group = shortcut.group;
                rows.push(section_label(group, muted).into_any_element());
            }
            let row = h_flex()
                .id(id(format!("shortcut-{}", shortcut.name)))
                .flex_none()
                .h(scaled(ROW))
                .px(scaled(CARD_INSET_X))
                .gap(scaled(6.))
                .text_size(scaled(BODY))
                .child(div().flex_1().min_w_0().truncate().child(shortcut.label.clone()))
                .children(shortcut.keys.iter().cloned());
            rows.push(row.test_support().into_any_element());
        }
        let none = rows
            .is_empty()
            .then(|| div().text_color(muted).child("No shortcut fits"));
        keyed(&OpenShortcuts)
            .gap(scaled(INLINE_GAP))
            .child(Input::new(&self.field))
            .child(v_flex().children(rows).children(none))
    }
}

fn open(window: &mut Window, cx: &mut App) {
    let mut all = shortcuts(window, cx);
    let order: Vec<&str> = all.iter().map(|shortcut| shortcut.group).collect();
    all.sort_by_key(|shortcut| order.iter().position(|group| *group == shortcut.group));
    let field = cx.new(|cx| InputState::new(window, cx).placeholder("Find by name or key"));
    let typed = field.clone();
    let list = cx.new(|cx| {
        cx.subscribe(&field, |_, _, event: &InputEvent, cx| {
            if matches!(event, InputEvent::Change) {
                cx.notify();
            }
        })
        .detach();
        Shortcuts { all, field }
    });
    window.open_dialog(cx, move |dialog, _, cx| {
        glass::surface(dialog, cx)
            .entrance(DialogEntrance::FadeSlide)
            .w(px(WIDTH))
            .title("Keyboard shortcuts")
            .child(list.clone())
    });
    // Kit gives the dialog the keyboard when it opens, so the field asks for it after that.
    typed.update(cx, |field, cx| field.focus(window, cx));
}
