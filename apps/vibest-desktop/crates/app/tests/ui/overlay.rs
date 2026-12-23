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
    let name = named.clone();
    cx.update_window(window.into(), |_, window, cx| {
        rename(
            "Rename tab",
            "zsh",
            move |typed, _, _| *name.borrow_mut() = typed,
            window,
            cx,
        );
    })
    .unwrap();
    frame(cx, window);
    cx.update_window(window.into(), |_, window, cx| window.input("release", cx))
        .unwrap();
    press(cx, window, "enter");
    frame(cx, window);
    assert_eq!(*named.borrow(), "release");
}
