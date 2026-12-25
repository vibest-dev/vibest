//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/image.rs at c1ba40413; changed: the preview of
//! Rune's kit, which has the zoom, the drag and the keys.
//!
//! The picture of the open file over the window.

use rune::{Cx, El, Tx, el};
use rune_kit::{ImageZoom, KitCx as _, Preview};
use vibest_kernel::App;

use crate::{PAGE, PageId};

#[derive(Default)]
pub struct Zoomed {
    is_open: bool,
    zoom: ImageZoom,
}

pub fn open(app: &mut App, id: PageId) {
    app[&PAGE][id].picture = Zoomed {
        is_open: true,
        zoom: ImageZoom::new(),
    };
}

/// Whether the picture still moves.
pub fn poll(app: &mut App, id: PageId, now: f64, tx: &mut Tx) -> bool {
    let picture = &app[&PAGE][id].picture;
    picture.is_open && picture.zoom.gliding() && app[&PAGE][id].picture.zoom.poll(now, tx)
}

pub(crate) fn over(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(id) = crate::focused(app) else { return };
    let files = &app[&PAGE][id];
    let image = files.preview.image.as_ref().filter(|_| files.picture.is_open);
    let Some((image, size)) = image.and_then(|image| Some((image, image.intrinsic_size()?))) else {
        return;
    };
    let (wide, high) = cx.window_size();
    let still = cx.system_reduced_motion();
    let picture = Preview::new(
        move |app: &mut App| &mut app[&PAGE][id].picture.zoom,
        size,
        el().pixels(image.pixels()),
    )
    .label("Picture")
    .on_close(move |app: &mut App, _: &mut Tx| app[&PAGE][id].picture.is_open = false);
    over.push(picture.build(&files.picture.zoom, &cx.kit(), [wide, high], still));
}
