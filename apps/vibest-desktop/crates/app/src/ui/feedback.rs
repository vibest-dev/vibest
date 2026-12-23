//! What answers the person at once: the tick of something done, the shake of something refused, and the word that the
//! client is connecting again.

use std::f32::consts::PI;
use std::time::Duration;

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::base::motion::{Keyframe, Keyframes, SignedDuration, Timing, animate_keyframes};
use gpui_kit::component::shimmer::ShimmerText;
use gpui_kit::{
    AnyElement, App, ClipboardItem, InteractiveElement, IntoElement, ParentElement, Pixels, RenderOnce,
    StatefulInteractiveElement, Styled, Task, Window, div, px,
};
use vibest_state::watch::RECONNECTING;

use crate::motion;
use crate::style::{CHROME_ICON, scaled};
use crate::ui::parts::{glyph_button, icon, id};

/// How long the tick of a copy button stays.
const COPIED: Duration = Duration::from_secs(2);

/// Says that something was done: it pops in, in the colour of the text around it.
#[derive(IntoElement)]
pub struct Tick(pub &'static str);

impl RenderOnce for Tick {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let grown = motion::POP.sample(once("pop", Timing::new(motion::MEDIUM), window, cx));
        let size = CHROME_ICON * (0.5 + 0.5 * grown);
        let tick = div().id("tick").size(scaled(size)).child(icon(self.0, size));
        div()
            .flex()
            .flex_none()
            .size(scaled(CHROME_ICON))
            .items_center()
            .justify_center()
            .child(tick.test_support())
    }
}

/// An icon button that copies a text. A tick takes the place of its icon for a while.
#[derive(IntoElement)]
pub struct CopyButton {
    pub name: &'static str,
    pub glyph: &'static str,
    pub label: &'static str,
    pub text: String,
}

impl RenderOnce for CopyButton {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        // Ends the tick; None while there is none.
        let ends = window.use_keyed_state(id(self.name), cx, |_, _| None::<Task<()>>);
        let (glyph, label) = match ends.read(cx) {
            Some(_) => (Tick("check").into_any_element(), "Copied"),
            None => (icon(self.glyph, CHROME_ICON).into_any_element(), self.label),
        };
        glyph_button(self.name, glyph, label, false, cx)
            .on_click(move |_, _, cx| {
                cx.write_to_clipboard(ClipboardItem::new_string(self.text.clone()));
                ends.update(cx, |ends, cx| {
                    *ends = Some(cx.spawn(async move |ends, cx| {
                        cx.background_executor().timer(COPIED).await;
                        let _ = ends.update(cx, |ends, cx| {
                            *ends = None;
                            cx.notify();
                        });
                    }));
                    cx.notify();
                });
            })
            .test_support()
    }
}

/// What the client says about its connection. It shimmers while the client tries again.
pub fn connection_note(note: &str) -> AnyElement {
    let words = note.to_string();
    match note == RECONNECTING {
        true => ShimmerText::new(words)
            .duration(motion::SHIMMER_SWEEP)
            .into_any_element(),
        false => words.into_any_element(),
    }
}

/// How far to the side a message is that shakes its head, once it has come in.
pub fn shaken(window: &mut Window, cx: &mut App) -> Pixels {
    let timing = Timing::new(motion::SLOW).delay(SignedDuration::positive(motion::BASE));
    px(-3. * (3. * PI * once("shake", timing, window, cx)).sin())
}

/// Goes from 0 to 1 after a thing is first drawn, and stays there.
fn once(thing: &'static str, timing: Timing, window: &mut Window, cx: &mut App) -> f32 {
    let way = Keyframes::try_new([Keyframe::new(0., 0.), Keyframe::new(1., 1.)]).expect("a start and an end");
    animate_keyframes(thing, &way, timing, window, cx).value
}
