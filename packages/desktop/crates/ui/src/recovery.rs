use rune::{El, col, row, text};
use rune_kit::Kit;
use vibest_kernel::{App, Slot};
use vibest_state::handoff::usage_limit;
use vibest_state::model::Session;

use crate::parts::pill;
use crate::style::{INLINE_GAP, META};
use crate::theme::Palette;

pub static HANDOFF: Slot<fn(&mut App, &Session)> = Slot::new();

pub fn recovery(session: &Session, k: &Kit) -> Option<El> {
    let limit = usage_limit(session)?;
    let words = match limit.reset_time() {
        Some(time) => format!("Usage limit · Resets {time}"),
        None => "Usage limit reached".into(),
    };
    let key = format!("recover-{}", session.key());
    let session = session.clone();
    let button = pill("Hand off…", false).on_press(move |app: &mut App| {
        let open = app[&HANDOFF];
        open(app, &session);
    });
    Some(
        col()
            .w_full()
            .gap(INLINE_GAP)
            .child(text(words).font(META).color(k.ext::<Palette>().muted).wrap().w_full())
            .child(row().child(button.build(k).key(key))),
    )
}
