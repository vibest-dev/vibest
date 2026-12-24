//! The menu of the button that adds a tab: a terminal and the agents a project can start, on each of its machines. The
//! start page picks from the same list of harnesses, and a pane opens the same beside it.

use std::rc::Rc;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::base::actions::Cancel;
use gpui_kit::component::command::{CommandGroup, CommandItem};
use gpui_kit::component::menu::{PopupMenu, PopupMenuItem};
use gpui_kit::component::{IndexPath, h_flex};
use gpui_kit::{
    AnyElement, App, Context, Entity, Focusable as _, InteractiveElement, IntoElement, ParentElement, Styled, Window,
    div,
};
use vibest_state::harness::harness_view;
use vibest_state::model::EnvironmentPlace;
use vibest_state::split_layout::{Side, environment_of};
use vibest_state::start::harness_rows;

use crate::keys::NewSession;
use crate::store::{Beside, Store};
use crate::style::{CHROME_ICON, INLINE_GAP, META, palette, scaled};
use crate::terminals;
use crate::ui::overlay::palette::{choose, row};
use crate::ui::overlay::toast;
use crate::ui::parts::{color, harness_label, harness_tile, icon, id, machine_icon};

/// A machine's name in a menu.
pub fn machine_label(place: &EnvironmentPlace) -> String {
    place.label.clone().unwrap_or_else(|| "This machine".into())
}

/// Adds the harnesses of a machine. A click or its number picks one. One that cannot start says why, and runs the command
/// that helps when that is known and the machine is this one.
pub fn harnesses(
    mut menu: PopupMenu,
    store: &Entity<Store>,
    environment_id: &str,
    picked: Option<&str>,
    pick: impl Fn(&str, &mut Window, &mut App) + 'static,
    cx: &mut Context<PopupMenu>,
) -> PopupMenu {
    let state = &store.read(cx).snapshot().state;
    let here = state.local_environment_id.as_deref() == Some(environment_id);
    let view = harness_view(state, environment_id);
    if view.harnesses.is_empty() {
        return menu.label(match (view.loading, view.failed) {
            (true, _) => "Checking harnesses…",
            (_, true) => "Couldn't load harnesses",
            _ => "No harnesses found",
        });
    }
    let pick = Rc::new(pick);
    for (harness, row) in view.harnesses.iter().zip(harness_rows(&view.harnesses)) {
        let id = harness.id.clone();
        let label = harness_label(&id).to_string();
        let fix = harness.fix_label().zip(harness.fix.as_ref()).filter(|_| here);
        let hint = match fix {
            Some((fix, _)) => format!("{} · {fix}", row.hint),
            None => row.hint.clone(),
        };
        let tile = {
            let id = id.clone();
            move |cx: &App| harness_tile(&id, CHROME_ICON, None, color(palette(cx).popover)).into_any_element()
        };
        let item = entry(format!("harness-{id}"), tile, label, hint)
            .checked(picked == Some(id.as_str()))
            .disabled(!row.enabled && fix.is_none());
        menu = menu.item(if let Some((_, fix)) = fix {
            let (store, line) = (store.clone(), fix.join(" "));
            item.on_click(move |_, window, cx| terminals::run(&store, line.clone(), window, cx))
        } else if row.enabled {
            on_key(row.hint, cx, {
                let (pick, id) = (pick.clone(), id.clone());
                move |window, cx| pick(&id, window, cx)
            });
            let pick = pick.clone();
            item.on_click(move |_, window, cx| pick(&id, window, cx))
        } else {
            item
        });
    }
    menu
}

/// A row: its icon, its name, and at the end its key or what is wrong.
pub fn entry(name: String, lead: impl Fn(&App) -> AnyElement + 'static, label: String, hint: String) -> PopupMenuItem {
    let said = label.clone();
    let row = move |_: &mut Window, cx: &mut App| {
        h_flex()
            .id(id(name.clone()))
            .flex_1()
            .gap(scaled(INLINE_GAP))
            .child(lead(cx))
            .child(div().flex_1().truncate().child(label.clone()))
            .child(
                div()
                    .flex_none()
                    .text_size(scaled(META))
                    .text_color(color(palette(cx).dim))
                    .child(hint.clone()),
            )
            .test_support()
    };
    PopupMenuItem::element(row).accessibility_label(said)
}

/// Lets a key choose a row while the menu has the keyboard.
fn on_key(key: String, cx: &mut Context<PopupMenu>, choose: impl Fn(&mut Window, &mut App) + 'static) {
    cx.observe_keystrokes(move |menu, event, window, cx| {
        let typed = &event.keystroke;
        if typed.key == key && !typed.modifiers.modified() && menu.focus_handle(cx).is_focused(window) {
            // First, as it closes the menu that has the keyboard, which the choice moves.
            window.dispatch_action(Box::new(Cancel), cx);
            choose(window, cx);
        }
    })
    .detach();
}

/// Fills the menu with what a project can open: a terminal or an agent on the machine it starts them on, the same on each
/// other machine it is on, and the start page. With `to` they open beside a pane, whose machine comes first.
pub fn fill(
    store: &Entity<Store>,
    project: &str,
    to: Option<Beside>,
) -> impl Fn(PopupMenu, &mut Window, &mut Context<PopupMenu>) -> PopupMenu + 'static + use<> {
    let (store, project) = (store.clone(), project.to_string());
    move |mut menu, window, cx| {
        let shown = store.read(cx);
        let on = to.as_ref().and_then(|to| environment_of(&to.pane));
        let Some((group, at)) = shown.group_of(&project).zip(shown.start_place(&project, on)) else {
            return menu;
        };
        let places = group.members.iter().map(|member| member.place.clone());
        let (here, others): (Vec<_>, Vec<_>) = places.partition(|place| place.environment_id == at.environment_id);
        for place in here {
            menu = on_machine(menu, &store, &project, &place, to.as_ref(), cx);
        }
        for place in others {
            let machine = machine_icon(store.read(cx), &place.environment_id);
            let (store, project, to) = (store.clone(), project.clone(), to.clone());
            menu = menu.submenu_with_icon(Some(machine), machine_label(&place), window, cx, move |menu, _, cx| {
                on_machine(menu, &store, &project, &place, to.as_ref(), cx)
            });
        }
        if to.is_some() {
            return menu;
        }
        let lead = |_: &App| icon("square-pen", CHROME_ICON).into_any_element();
        let start = entry("start-task".into(), lead, "Start with a task…".into(), String::new())
            .action(Box::new(NewSession))
            .on_click(Store::on(&store, {
                let project = project.clone();
                move |store, cx| store.open_start(&project, None, cx)
            }));
        menu.separator().item(start)
    }
}

/// Adds what the project can open on one machine.
fn on_machine(
    menu: PopupMenu,
    store: &Entity<Store>,
    project: &str,
    place: &EnvironmentPlace,
    to: Option<&Beside>,
    cx: &mut Context<PopupMenu>,
) -> PopupMenu {
    let open_terminal = {
        let (store, project, on) = (store.clone(), project.to_string(), place.environment_id.clone());
        let to = to.cloned();
        Rc::new(move |window: &mut Window, cx: &mut App| match to.clone() {
            Some(to) => terminals::open_beside(&store, to, &on, window, cx),
            None => terminals::open(&store, &project, Some(&on), None, window, cx),
        })
    };
    let lead = |_: &App| icon("terminal", CHROME_ICON).into_any_element();
    let terminal = entry("new-terminal".into(), lead, "Terminal".into(), "T".into()).on_click({
        let open_terminal = open_terminal.clone();
        move |_, window, cx| open_terminal(window, cx)
    });
    on_key("t".into(), cx, move |window, cx| open_terminal(window, cx));
    let menu = menu.item(terminal).label(match &place.label {
        Some(machine) => format!("Start an agent on {machine}"),
        None => "Start an agent".into(),
    });
    let (starts, project, on, to) = (
        store.clone(),
        project.to_string(),
        place.environment_id.clone(),
        to.cloned(),
    );
    let start = move |harness: &str, window: &mut Window, cx: &mut App| {
        launch(&starts, &project, &on, harness, to.clone(), window, cx);
    };
    harnesses(menu, store, &place.environment_id, None, start, cx)
}

/// Starts an agent in a tab of its own, or beside a pane.
fn launch(
    store: &Entity<Store>,
    project: &str,
    environment_id: &str,
    harness: &str,
    to: Option<Beside>,
    window: &mut Window,
    cx: &mut App,
) {
    let started = store.update(cx, |store, cx| match to {
        Some(to) => store.launch_beside(to, environment_id, harness, cx),
        None => store.launch(project, environment_id, harness, "", cx),
    });
    let title = format!("Couldn't start {}", harness_label(harness));
    window
        .spawn(cx, async move |cx| {
            if let Err(error) = started.await {
                let _ = cx.update(|window, cx| toast::failed(title, error.message(), window, cx));
            }
        })
        .detach();
}

/// Lets the person choose by typing what opens beside the pane with the keyboard: a terminal or an agent, on each machine
/// of the project.
pub fn split_with(store: &Entity<Store>, side: Side, window: &mut Window, cx: &mut App) {
    let shown = store.read(cx);
    let Some((group, to)) = shown.group().zip(shown.beside(side)) else {
        return;
    };
    let own = environment_of(&to.pane);
    let mut places: Vec<&EnvironmentPlace> = group.members.iter().map(|member| &member.place).collect();
    places.sort_by_key(|place| own != Some(place.environment_id.as_str()));
    let (mut groups, mut choices) = (vec![], vec![]);
    for place in places {
        let on = &place.environment_id;
        let view = harness_view(&shown.snapshot().state, on);
        let ready = harness_rows(&view.harnesses).into_iter().filter(|row| row.enabled);
        let agents: Vec<String> = ready.map(|row| row.harness).collect();
        let glyph = |_: &mut Window, _: &mut App| Some(icon("terminal", CHROME_ICON).into_any_element());
        let mut rows: Vec<CommandItem> = vec![row("Terminal", glyph, |_, _| None)];
        rows.extend(agents.iter().map(|id| {
            let harness = id.clone();
            let mark = move |_: &mut Window, cx: &mut App| {
                let ring = color(palette(cx).popover);
                Some(harness_tile(&harness, CHROME_ICON, None, ring).into_any_element())
            };
            row(harness_label(id), mark, |_, _| None)
        }));
        groups.push(CommandGroup::new().label(machine_label(place)).items(rows));
        choices.push((on.clone(), agents));
    }
    let store = store.clone();
    let open = move |at: IndexPath, window: &mut Window, cx: &mut App| {
        let (on, agents) = &choices[at.section];
        match at.row.checked_sub(1).map(|agent| &agents[agent]) {
            Some(harness) => launch(&store, &to.project, on, harness, Some(to.clone()), window, cx),
            None => terminals::open_beside(&store, to.clone(), on, window, cx),
        }
    };
    choose("Open a terminal or an agent beside this pane", groups, open, window, cx);
}
