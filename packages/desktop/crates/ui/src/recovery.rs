use rune::{El, col, row, text};
use rune_kit::Kit;
use vibest_kernel::{App, Slot};
use vibest_state::handoff::{AtReset, usage_limit};
use vibest_state::model::Session;

use crate::parts::pill;
use crate::style::{INLINE_GAP, INLINE_GAP_TIGHT, TEXT_XS};
use crate::theme::Palette;

pub static HANDOFF: Slot<fn(&mut App, &Session)> = Slot::new();
/// Has an agent go on after the reset, or no longer.
pub static GO_ON: Slot<fn(&mut App, &Session, bool)> = Slot::new();

/// What a person can do after a usage limit; `at_reset` is what the store says of it.
pub fn recovery(session: &Session, at_reset: Option<AtReset>, k: &Kit) -> Option<El> {
    let limit = usage_limit(session);
    let goes_on = at_reset.as_ref().and_then(|at_reset| at_reset.goes_on.as_ref());
    let words = match (goes_on, limit.map(|limit| limit.reset_time())) {
        (Some(time), _) => format!("Usage limit · Goes on at {time}"),
        (None, Some(Some(time))) => format!("Usage limit · Resets {time}"),
        (None, Some(None)) => "Usage limit reached".into(),
        (None, None) => return None,
    };
    let key = session.widget();
    let go_on = at_reset.map(|at_reset| {
        let wanted = at_reset.goes_on.is_none();
        let label = if wanted { "Go on at the reset" } else { "Don't go on" };
        let session = session.clone();
        pill(label, false)
            .disabled(at_reset.is_changing)
            .on_press(move |app: &mut App| {
                let go_on = app[&GO_ON];
                go_on(app, &session, wanted);
            })
            .build(k)
            .key(format!("go-on-{key}"))
    });
    let session = session.clone();
    let hand_off = pill("Hand off…", false).on_press(move |app: &mut App| {
        let open = app[&HANDOFF];
        open(app, &session);
    });
    let buttons = row()
        .w_full()
        .flex_wrap()
        .gap(INLINE_GAP_TIGHT)
        .children(go_on)
        .child(hand_off.build(k).key(format!("recover-{key}")));
    Some(
        col()
            .w_full()
            .gap(INLINE_GAP)
            .child(
                text(words)
                    .font(TEXT_XS)
                    .color(k.ext::<Palette>().muted_foreground)
                    .wrap()
                    .w_full(),
            )
            .child(buttons),
    )
}
