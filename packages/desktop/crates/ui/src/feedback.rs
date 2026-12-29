//! From the present client, apps/vibest-desktop/crates/app/src/ui/feedback.rs at 1761c6f50; changed: Rune's keyframes,
//! and the kernel's state for the button that copied last.
//!
//! What answers the person at once: the tick of something done, the shake of something refused, and the button that
//! copies.

use rune::{Beat, Easing, El, Icon, LoopSpec, Sequence, Tx, WakeKey, icon};
use rune_kit::ControlSize;
use vibest_kernel::{App, Slot};

use crate::icons;
use crate::motion::POP;
use crate::parts::{icon_button, inline_icon_button};
use crate::style::{SIZE_ICON, SIZE_ICON_SM};

const POPS: &[Beat] = &[Beat::new(0.0).scale(0.5), Beat::new(0.24).easing(POP)];
const SHAKES: &[Beat] = &[
    Beat::new(0.0),
    Beat::new(0.05).translate(-3.0, 0.0).easing(Easing::EASE_OUT),
    Beat::new(0.16).translate(3.0, 0.0),
    Beat::new(0.27).translate(-3.0, 0.0),
    Beat::new(0.32),
];

/// Says that something was done: it pops in.
pub fn tick(glyph: &'static Icon) -> El {
    tick_sized(glyph, SIZE_ICON)
}

fn tick_sized(glyph: &'static Icon, size: f32) -> El {
    icon(glyph, size).looping(LoopSpec::sequence(Sequence::new(POPS)))
}

/// Shakes its head once it has come in, for something that did not work.
pub fn shaken(refusal: El) -> El {
    refusal.looping(LoopSpec::sequence(Sequence::new(SHAKES).delay(0.2)))
}

/// How long the tick of a button that copies stays, in seconds.
const COPIED_FOR: f64 = 2.0;
const WAKE: WakeKey = WakeKey::new(0x7669_6265_636f_7079);

/// The button that copied last, and when its tick goes.
#[derive(Default)]
pub(crate) struct Copied(Option<(String, f64)>);

pub(crate) static COPIED: Slot<Copied> = Slot::new();

/// An inline icon button that copies a text. A tick takes the place of its icon for a while. `name` is its key.
pub fn copy_button(app: &App, name: &str, label: &str, words: String, k: &rune_kit::Kit) -> El {
    copies(last_copied(app).as_deref(), name, label, words, k)
}

/// A bar-sized icon button that copies a text, matching other icon buttons in a toolbar.
pub fn copy_bar_button(app: &App, name: &str, label: &str, words: String, k: &rune_kit::Kit) -> El {
    copies_sized(last_copied(app).as_deref(), name, label, words, ControlSize::Regular, k)
}

/// The name of the button that copied last, as long as its tick stays.
pub fn last_copied(app: &App) -> Option<String> {
    app[&COPIED].0.as_ref().map(|(name, _)| name.clone())
}

/// A `copy_button` where there is no app to ask, such as in a text that the kit draws.
pub fn copies(last_copied: Option<&str>, name: &str, label: &str, words: String, k: &rune_kit::Kit) -> El {
    copies_sized(last_copied, name, label, words, ControlSize::Small, k)
}

fn copies_sized(
    last_copied: Option<&str>,
    name: &str,
    label: &str,
    words: String,
    size: ControlSize,
    k: &rune_kit::Kit,
) -> El {
    let icon_size = if size == ControlSize::Small {
        SIZE_ICON_SM
    } else {
        SIZE_ICON
    };
    let button = match last_copied == Some(name) {
        true => rune_kit::IconButton::from_el(tick_sized(&icons::CHECK, icon_size).color(k.c.icon_base))
            .variant(rune_kit::IconButtonVariant::GhostMuted)
            .control_size(size)
            .help("Copied"),
        false if size == ControlSize::Small => inline_icon_button(&icons::FILES, label, false),
        false => icon_button(&icons::FILES, label, false),
    };
    let copied = name.to_string();
    let copy = move |app: &mut App, tx: &mut Tx| {
        tx.copy(words.as_str());
        let until = tx.clock() + COPIED_FOR;
        app[&COPIED] = Copied(Some((copied.clone(), until)));
        tx.wake_at_key(WAKE, until);
    };
    button.on_press(copy).build(k).key(name)
}

pub(crate) fn poll(app: &mut App, now: f64, _: &mut Tx) -> bool {
    let over = app[&COPIED].0.as_ref().is_some_and(|(_, until)| *until <= now);
    if over {
        app[&COPIED] = Copied(None);
    }
    over
}
