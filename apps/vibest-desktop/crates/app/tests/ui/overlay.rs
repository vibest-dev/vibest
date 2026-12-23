//! What floats over the window.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, Modifiers, TestAppContext, VisualTestContext, WindowHandle};
use vibest_desktop::store::Page;
use vibest_desktop::ui::overlay::confirm::{confirm, rename};

use crate::{click, frame, groups_of, open_window, press, snapshot_of, until};

#[gpui_kit::test]
fn a_question_does_its_work_only_after_a_yes(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    let stopped = Rc::new(Cell::new(0));
    for (button, times) in [("cancel", 0), ("ok", 1)] {
        let count = stopped.clone();
        cx.update_window(window.into(), |_, window, cx| {
            let stop = move |_: &mut _, _: &mut _| count.set(count.get() + 1);
            confirm("Stop it?", "What it is doing is lost.", "Stop", stop, window, cx);
        })
        .unwrap();
        frame(cx, window);
        click(cx, window, button);
        until(cx, window, |window| window.try_find(button).is_none());
        assert_eq!(stopped.get(), times, "{button}");
    }
}

#[gpui_kit::test]
fn a_new_name_takes_the_place_of_the_old_one(cx: &mut TestAppContext) {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    let named = Rc::new(RefCell::new(String::new()));
    for (new, with_enter) in [("release", true), ("server", false)] {
        let name = named.clone();
        cx.update_window(window.into(), |_, window, cx| {
            let on_name = move |typed, _: &mut _, _: &mut _| *name.borrow_mut() = typed;
            rename("Rename tab", "zsh", on_name, window, cx);
        })
        .unwrap();
        frame(cx, window);
        cx.update_window(window.into(), |_, window, cx| window.input(new, cx))
            .unwrap();
        match with_enter {
            true => press(cx, window, "enter"),
            false => click(cx, window, "ok"),
        }
        until(cx, window, |window| window.try_find("ok").is_none());
        assert_eq!(*named.borrow(), new);
    }
}

pub fn hold(cx: &mut TestAppContext, window: WindowHandle<Root>, held: Modifiers) {
    VisualTestContext::from_window(window.into(), cx).simulate_modifiers_change(held);
    frame(cx, window);
}

#[gpui_kit::test]
fn letting_go_of_control_opens_the_project_of_the_chosen_card(cx: &mut TestAppContext) {
    let snapshot = snapshot_of("machines");
    let keys: Vec<String> = groups_of(&snapshot).into_iter().map(|group| group.key).collect();
    let (window, store) = open_window(cx, snapshot);
    let page = |cx: &mut TestAppContext| store.read_with(cx, |store, _| store.page().clone());
    for key in [&keys[2], &keys[1]] {
        click(cx, window, format!("project-{key}"));
    }

    // Once goes back to the project before this one.
    hold(cx, window, Modifiers::control());
    press(cx, window, "ctrl-tab");
    hold(cx, window, Modifiers::none());
    assert_eq!(page(cx), Page::Project(keys[2].clone()));

    // Twice goes to the one after it, which was never opened.
    hold(cx, window, Modifiers::control());
    press(cx, window, "ctrl-tab");
    press(cx, window, "ctrl-tab");
    frame(cx, window);
    let card = format!("switcher-card-{}", keys[0]);
    let shown = cx.update_window(window.into(), |_, window, _| window.try_find(card).is_some());
    assert!(shown.unwrap());
    hold(cx, window, Modifiers::none());
    assert_eq!(page(cx), Page::Project(keys[0].clone()));

    // Escape stays.
    hold(cx, window, Modifiers::control());
    press(cx, window, "ctrl-tab");
    press(cx, window, "ctrl-escape");
    hold(cx, window, Modifiers::none());
    assert_eq!(page(cx), Page::Project(keys[0].clone()));
}
