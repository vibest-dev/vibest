//! The command palette: every command the window can run now, found by its name; and the list it shares with Go to….

use std::rc::Rc;

use gpui_kit::component::command::{Command, CommandGroup, CommandItem, CommandState};
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::kbd::Kbd;
use gpui_kit::component::{IndexPath, WindowExt as _, h_flex};
use gpui_kit::{
    AnyElement, App, AppContext as _, IntoElement, ParentElement, SharedString, Styled, Window, div, px,
    transparent_black,
};

use super::Opens;
use crate::{glass, keys};

pub const OPEN: Opens = Some(|_, window, cx| open(window, cx));

const WIDTH: f32 = 560.;

fn open(window: &mut Window, cx: &mut App) {
    let mut commands = keys::commands();
    // The numbered ones are for keys: Go to… finds a tab or a project by its name.
    commands.retain(|command| {
        let numbered = command.name.contains(':');
        !numbered && command.name != "palette.open" && window.is_action_available(command.action.as_ref(), cx)
    });
    let rows = commands.iter().map(|command| {
        let hint = Kbd::global_binding_for_action(command.action.as_ref(), window);
        row(
            &command.label,
            |_, _| None,
            move |_, _| hint.clone().map(IntoElement::into_any_element),
        )
    });
    let rows = CommandGroup::new().items(rows.collect::<Vec<_>>());
    let run = move |at: IndexPath, window: &mut Window, cx: &mut App| {
        window.dispatch_action(commands[at.row].action.boxed_clone(), cx);
    };
    choose("Run a command", vec![rows], run, window, cx);
}

/// A row of a list: its name between what stands before it and what stands at its end.
pub(super) fn row(
    name: &str,
    before: impl Fn(&mut Window, &mut App) -> Option<AnyElement> + 'static,
    end: impl Fn(&mut Window, &mut App) -> Option<AnyElement> + 'static,
) -> CommandItem {
    let name = SharedString::from(name.to_string());
    CommandItem::new().label(name.clone()).child(move |window, cx| {
        h_flex()
            .w_full()
            .gap_2()
            .children(before(window, cx))
            .child(div().flex_1().min_w_0().truncate().child(name.clone()))
            .children(end(window, cx))
    })
}

/// Opens a list to choose from by typing. `on_pick` gets the place of the chosen row once the list is gone and the
/// keyboard is back where it was.
pub(super) fn choose(
    placeholder: &'static str,
    groups: Vec<CommandGroup>,
    on_pick: impl Fn(IndexPath, &mut Window, &mut App) + 'static,
    window: &mut Window,
    cx: &mut App,
) {
    let state = cx.new(|cx| CommandState::new(window, cx));
    let field = state.clone();
    let on_pick = Rc::new(on_pick);
    window.open_dialog(cx, move |dialog, _, cx| {
        let on_pick = on_pick.clone();
        let list = groups.iter().cloned().fold(Command::new(&state), Command::group);
        glass::surface(dialog, cx)
            .entrance(DialogEntrance::FadeSlide)
            .w(px(WIDTH))
            .close_button(false)
            .p_0()
            .child(
                list.placeholder(placeholder)
                    .bordered(false)
                    // The dialog has the glass.
                    .bg(transparent_black())
                    .on_confirm(move |at, window, cx| {
                        window.close_dialog(cx);
                        on_pick(at, window, cx);
                    }),
            )
    });
    // Kit gives the dialog the keyboard when it opens, so the field asks for it after that.
    field.update(cx, |field, cx| field.focus(window, cx));
}
