//! The Keyboard page: what each key does.

use std::collections::BTreeSet;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::h_flex;
use gpui_kit::component::kbd::Kbd;
use gpui_kit::component::setting::{SettingField, SettingItem, SettingPage};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    App, Context, Entity, FocusHandle, InteractiveElement, IntoElement, Keystroke, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, Window,
};

use super::{choice, group, page as page_of};
use crate::keys::{self, Command, TERMINAL};
use crate::settings::OptionKey;
use crate::settings::files::give_key;
use crate::style::{INLINE_GAP, scaled};
use crate::ui::overlay::confirm::confirm;
use crate::ui::parts::{icon_button, pill};

/// The command that gets the next key pressed, for as long as its button has the keyboard.
pub struct Waiting {
    focus: FocusHandle,
    /// Its name and its label.
    command: Option<(String, String)>,
}

impl Waiting {
    pub fn new(cx: &mut Context<Self>) -> Self {
        let this = cx.weak_entity();
        // A key that is bound does what it is bound to before any view hears of it.
        cx.intercept_keystrokes(move |event, window, cx| {
            let Some(this) = this.upgrade() else { return };
            let Some(command) = this.read(cx).command(window).cloned() else {
                return;
            };
            cx.stop_propagation();
            let (key, held) = (&event.keystroke.key, &event.keystroke.modifiers);
            let types = !(held.platform || held.control || held.alt);
            let function = key.strip_prefix('f').is_some_and(|at| at.parse::<u8>().is_ok());
            if types && !function && key != "escape" {
                return;
            }
            this.update(cx, |this, cx| {
                this.command = None;
                cx.notify();
            });
            if key != "escape" {
                take(event.keystroke.unparse(cx.platform_info().os), command, window, cx);
            }
        })
        .detach();
        Self {
            focus: cx.focus_handle(),
            command: None,
        }
    }

    fn command(&self, window: &Window) -> Option<&(String, String)> {
        self.command.as_ref().filter(|_| self.focus.is_focused(window))
    }
}

/// Gives the key to the command, and asks first when another one has it.
fn take(key: String, (name, label): (String, String), window: &mut Window, cx: &mut App) {
    let owner = keys::bound(cx).get(&key).filter(|owner| **owner != name);
    let Some(owner) = owner.and_then(|owner| keys::command_of(owner).ok()?) else {
        return give_key(&key, &name, cx);
    };
    confirm(
        format!("\"{}\" has this key", owner.label),
        format!("Give it to \"{label}\" instead?"),
        "Change",
        move |_, cx| give_key(&key, &name, cx),
        window,
        cx,
    );
}

pub fn page(waiting: &Entity<Waiting>, cx: &App) -> SettingPage {
    let option = choice(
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
    .description("Programs in a terminal get Alt; an Option key that isn't Alt types characters.");
    let (terminal, window) = keys::commands().into_iter().partition(Command::in_terminal);
    let rows = |commands: Vec<Command>| commands.into_iter().map(|command| row(command, waiting, cx));
    let terminal = std::iter::once(option).chain(rows(terminal));
    page_of("Keyboard", [group("Window", rows(window)), group("Terminal", terminal)])
}

fn keys_of(name: &str, cx: &App) -> BTreeSet<String> {
    let keys = keys::bound(cx).iter().filter(|(_, command)| *command == name);
    keys.map(|(key, _)| key.clone()).collect()
}

/// A command with its keys, each with a button that takes it away, and one that waits for another key.
fn row(command: Command, waiting: &Entity<Waiting>, cx: &App) -> SettingItem {
    let Command { name, label, keys, .. } = command;
    let usual: BTreeSet<String> = keys.iter().filter_map(|key| keys::written(key, cx)).collect();
    let (waiting, of, title) = (waiting.clone(), name.clone(), label.clone());
    let field = SettingField::<SharedString>::render(move |_, window, cx| {
        let waits = waiting.read(cx).command(window).is_some_and(|(name, _)| *name == of);
        let focus = waiting.read(cx).focus.clone();
        let text = if waits { "Press the keys…" } else { "Add" };
        let (waiting, command) = (waiting.clone(), (of.clone(), label.clone()));
        let add = pill(format!("add-key-{of}"), text, false, false, cx)
            .when(waits, |el| el.track_focus(&focus))
            .on_click(move |_, window, cx| {
                focus.focus(window, cx);
                waiting.update(cx, |waiting, cx| {
                    waiting.command = (!waits).then(|| command.clone());
                    cx.notify();
                });
            });
        h_flex()
            .gap(scaled(INLINE_GAP))
            .items_center()
            .children(keys_of(&of, cx).into_iter().map(|key| chip(key, cx)))
            .child(add.test_support())
    });
    let of = name.clone();
    let is_usual = usual.clone();
    let field = field.on_reset(
        move |cx| keys_of(&of, cx) != is_usual,
        move |_, cx| {
            for key in keys_of(&name, cx).difference(&usual) {
                give_key(key, TERMINAL, cx);
            }
            for key in &usual {
                give_key(key, &name, cx);
            }
        },
    );
    SettingItem::new(title, field)
}

fn chip(key: String, cx: &App) -> impl IntoElement + use<> {
    let os = cx.platform_info().os;
    let strokes = key
        .split(' ')
        .filter_map(|stroke| Keystroke::parse_with_os(stroke, os).ok());
    let strokes: Vec<Kbd> = strokes.map(Kbd::new).collect();
    let drop = icon_button(format!("drop-key-{key}"), "x", "Take this key away", false, cx);
    h_flex().items_center().children(strokes).child(
        drop.on_click(move |_, _, cx| give_key(&key, TERMINAL, cx))
            .test_support(),
    )
}
