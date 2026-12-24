//! The list of the keyboard shortcuts, with the keys the person gave them.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::kbd::Kbd;
use gpui_kit::component::{WindowExt as _, h_flex};
use gpui_kit::{
    App, InteractiveElement, IntoElement, KeyBinding, KeyContext, Keystroke, ParentElement, Styled, Window, div, px,
};

use super::Opens;
use crate::style::{BODY, CARD_INSET_X, palette, scaled};
use crate::terminal::keys as terminal;
use crate::ui::parts::{color, id, section_label};
use crate::{glass, keys};

pub const OPEN: Opens = Some(|_, window, cx| open(window, cx));

const WIDTH: f32 = 460.;
const ROW: f32 = 28.;

struct Shortcut {
    name: String,
    label: String,
    keys: Vec<Kbd>,
}

fn kbds(bindings: &[KeyBinding]) -> Vec<Kbd> {
    let strokes = bindings.iter().flat_map(|binding| binding.keystrokes());
    strokes
        .map(|stroke| {
            Kbd::new(Keystroke {
                modifiers: *stroke.modifiers(),
                key: stroke.key().into(),
                key_char: None,
            })
        })
        .collect()
}

/// The commands the window can run now. Of the numbered ones the first stands for all nine.
fn of_the_window(window: &Window, cx: &App) -> Vec<Shortcut> {
    let commands = keys::commands().into_iter().filter(|command| !command.in_terminal());
    let commands = commands.filter_map(|command| {
        let number = command
            .name
            .split_once(':')
            .and_then(|(_, at)| at.parse::<usize>().ok());
        let label = match number {
            Some(1) => format!("{} to 9", command.label),
            Some(_) => return None,
            None => command.label,
        };
        let bindings = window.bindings_for_action_in_context(command.action.as_ref(), KeyContext::default());
        let listed = !bindings.is_empty() && window.is_action_available(command.action.as_ref(), cx);
        listed.then(|| Shortcut {
            name: command.name,
            label,
            keys: kbds(&bindings),
        })
    });
    commands.collect()
}

fn of_the_terminal(window: &Window) -> Vec<Shortcut> {
    let here = KeyContext::parse(terminal::CONTEXT).expect("the terminal's key context");
    let commands = keys::commands().into_iter().filter(keys::Command::in_terminal);
    let commands = commands.filter_map(|command| {
        let bindings = window.bindings_for_action_in_context(command.action.as_ref(), here.clone());
        (!bindings.is_empty()).then(|| Shortcut {
            name: command.name,
            label: command.label,
            keys: kbds(&bindings),
        })
    });
    commands.collect()
}

fn open(window: &mut Window, cx: &mut App) {
    let sections = [
        ("Window", of_the_window(window, cx)),
        ("In a terminal", of_the_terminal(window)),
    ];
    window.open_dialog(cx, move |dialog, _, cx| {
        let p = palette(cx);
        let rows = sections.iter().flat_map(|(title, shortcuts)| {
            let rows = shortcuts.iter().map(|shortcut| {
                h_flex()
                    .id(id(format!("shortcut-{}", shortcut.name)))
                    .flex_none()
                    .h(scaled(ROW))
                    .px(scaled(CARD_INSET_X))
                    .gap(scaled(6.))
                    .text_size(scaled(BODY))
                    .child(div().flex_1().min_w_0().truncate().child(shortcut.label.clone()))
                    .children(shortcut.keys.iter().cloned())
                    .test_support()
                    .into_any_element()
            });
            std::iter::once(section_label(title, color(p.muted)).into_any_element()).chain(rows)
        });
        glass::surface(dialog, cx)
            .entrance(DialogEntrance::FadeSlide)
            .w(px(WIDTH))
            .title("Keyboard shortcuts")
            .children(rows)
    });
}
