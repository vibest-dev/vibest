//! Resume reading a page after Rune removes it to show another tab or project.

use std::collections::VecDeque;

use rune::{El, ScrollPos};
use vibest_kernel::{App, Slot};

const RECENT: usize = 256;
pub(crate) static POSITIONS: Slot<VecDeque<(String, [f32; 2])>> = Slot::new();

pub fn remember(viewport: El, owner: &str, key: &str) -> El {
    let name = format!("{owner}/{key}");
    let (lookup, target) = (name.clone(), key.to_owned());
    viewport
        .key(key)
        .on_mount(move |app: &mut App, tx| {
            if let Some((_, [x, y])) = app[&POSITIONS].iter().find(|(id, _)| *id == lookup) {
                tx.scroll_to_instant(&target, *x, *y);
            }
        })
        .on_scroll_offset_state(move |app: &mut App, at: ScrollPos, _| {
            let recent = &mut app[&POSITIONS];
            if let Some(i) = recent.iter().position(|(id, _)| *id == name) {
                recent.remove(i);
            }
            if at.offset != [0., 0.] {
                recent.push_front((name.clone(), at.offset));
                recent.truncate(RECENT);
            }
        })
}
