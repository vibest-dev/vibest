//! How the window answers what the person does.

use gpui_kit::base::Root;
use gpui_kit::test::TestWindowExt;
use gpui_kit::{App, AppContext as _, Bounds, Pixels, TestAppContext, Window, WindowHandle};
use vibest_desktop::ui::overlay::confirm::confirm;
use vibest_desktop::ui::overlay::toast;

use crate::{frame, open_window, snapshot_of};

/// Opens something in a window where things move.
fn opened(cx: &mut TestAppContext, open: impl FnOnce(&mut Window, &mut App)) -> WindowHandle<Root> {
    let (window, _) = open_window(cx, snapshot_of("machines"));
    cx.update(|cx| cx.set_reduce_motion(false));
    cx.update_window(window.into(), |_, window, cx| open(window, cx))
        .unwrap();
    window
}

/// Where a thing is in each of the next frames.
fn places(cx: &mut TestAppContext, window: WindowHandle<Root>, id: &'static str, frames: usize) -> Vec<Bounds<Pixels>> {
    let place = |cx: &mut TestAppContext| {
        frame(cx, window);
        cx.update_window(window.into(), |_, window, _| window.find(id).bounds())
            .unwrap()
    };
    (0..frames).map(|_| place(cx)).collect()
}

#[gpui_kit::test]
fn a_question_settles_in_its_place(cx: &mut TestAppContext) {
    let window = opened(cx, |window, cx| confirm("Stop it?", "", "Stop", |_, _| {}, window, cx));
    let tops: Vec<Pixels> = places(cx, window, "ok", 8).iter().map(|place| place.top()).collect();
    assert!(tops[0] < tops[7], "{tops:?}");
    assert_eq!(tops[6], tops[7]);
}

#[gpui_kit::test]
fn the_tick_of_something_done_pops_in(cx: &mut TestAppContext) {
    let window = opened(cx, |window, cx| toast::done("Copied", window, cx));
    let sizes = places(cx, window, "tick", 8);
    let sizes: Vec<Pixels> = sizes.iter().map(|place| place.size.width).collect();
    let end = sizes[7];
    assert!(sizes[0] < end, "{sizes:?}");
    assert_eq!(sizes[6], end);
}

#[gpui_kit::test]
fn a_refusal_shakes_its_head(cx: &mut TestAppContext) {
    let window = opened(cx, |window, cx| {
        toast::failed("Couldn't stop it", "It is gone.", window, cx)
    });
    let lefts = places(cx, window, "failed", 14);
    let lefts: Vec<Pixels> = lefts.iter().map(|place| place.left()).collect();
    let end = lefts[13];
    assert!(lefts.iter().any(|left| *left < end), "{lefts:?}");
    assert!(lefts.iter().any(|left| *left > end), "{lefts:?}");
    assert_eq!(lefts[0], end);
    assert_eq!(lefts[12], end);
}
