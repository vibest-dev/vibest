//! From the present client, apps/vibest-desktop/crates/app/src/ui/feedback.rs at 1761c6f50; changed: Rune's keyframes,
//! and the kernel's state for the button that copied last.
//!
//! What answers the person at once: the tick of something done, the shake of something refused, and the button that
//! copies.

use rune::{Beat, Easing, El, Icon, LoopSpec, Sequence, Tx, WakeKey, icon};
use vibest_kernel::{App, Slot};

use crate::icons;
use crate::motion::POP;
use crate::parts::{icon_button, pill};
use crate::style::CHROME_ICON;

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
    icon(glyph, CHROME_ICON).looping(LoopSpec::sequence(Sequence::new(POPS)))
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

/// An icon button that copies a text. A tick takes the place of its icon for a while. `name` is its key.
pub fn copy_button(app: &App, name: &str, label: &str, words: String, k: &rune_kit::Kit) -> El {
    copies(last_copied(app).as_deref(), name, label, words, k)
}

/// A `copy_button` with words in place of an icon.
pub fn copy_pill(app: &App, name: &str, label: &str, words: String, k: &rune_kit::Kit) -> El {
    let label = match last_copied(app).as_deref() == Some(name) {
        true => "Copied",
        false => label,
    };
    pill(label, false).on_press(copy(name, words)).build(k).key(name)
}

/// The name of the button that copied last, as long as its tick stays.
pub fn last_copied(app: &App) -> Option<String> {
    app[&COPIED].0.as_ref().map(|(name, _)| name.clone())
}

/// A `copy_button` where there is no app to ask, such as in a text that the kit draws.
pub fn copies(last_copied: Option<&str>, name: &str, label: &str, words: String, k: &rune_kit::Kit) -> El {
    let button = match last_copied == Some(name) {
        true => rune_kit::IconButton::from_el(tick(&icons::CHECK).color(k.c.icon_base))
            .variant(rune_kit::IconButtonVariant::GhostMuted)
            .help("Copied"),
        false => icon_button(&icons::FILES, label, false),
    };
    button.on_press(copy(name, words)).build(k).key(name)
}

fn copy(name: &str, words: String) -> impl Fn(&mut App, &mut Tx) + 'static {
    let copied = name.to_string();
    move |app, tx| {
        tx.copy(words.as_str());
        let until = tx.clock() + COPIED_FOR;
        app[&COPIED] = Copied(Some((copied.clone(), until)));
        tx.wake_at_key(WAKE, until);
    }
}

pub(crate) fn poll(app: &mut App, now: f64, _: &mut Tx) -> bool {
    let over = app[&COPIED].0.as_ref().is_some_and(|(_, until)| *until <= now);
    if over {
        app[&COPIED] = Copied(None);
    }
    over
}
