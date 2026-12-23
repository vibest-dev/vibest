//! What floats over the window.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use gpui_kit::test::TestWindowExt;
use gpui_kit::{AppContext as _, TestAppContext};
use vibest_desktop::ui::overlay::confirm::{confirm, rename};

use crate::{click, frame, open_window, press, snapshot_of, until};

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
