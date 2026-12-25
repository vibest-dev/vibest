//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/image.rs at c1ba40413; changed: the preview of
//! Rune's kit, which has the zoom, the drag and the keys.
//!
//! The picture of the open file over the window.

use rune::{Cx, El, Tx, el};
use rune_kit::{ImageZoom, KitCx as _, Preview};
use vibest_kernel::App;

use crate::PAGE;

#[derive(Default)]
pub struct Zoomed {
    is_open: bool,
    zoom: ImageZoom,
}

pub fn open(app: &mut App) {
    app[&PAGE].picture = Zoomed {
        is_open: true,
        zoom: ImageZoom::new(),
    };
}

/// Whether the picture still moves.
pub fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let picture = &mut app[&PAGE].picture;
    picture.is_open && picture.zoom.gliding() && picture.zoom.poll(now, tx)
}

pub(crate) fn over(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let files = &app[&PAGE];
    let image = files.preview.image.as_ref().filter(|_| files.picture.is_open);
    let Some((image, size)) = image.and_then(|image| Some((image, image.intrinsic_size()?))) else {
        return;
    };
    let (wide, high) = cx.window_size();
    let still = cx.system_reduced_motion();
    let picture = Preview::new(
        |app: &mut App| &mut app[&PAGE].picture.zoom,
        size,
        el().pixels(image.pixels()),
    )
    .label("Picture")
    .on_close(|app: &mut App, _: &mut Tx| app[&PAGE].picture.is_open = false);
    over.push(picture.build(&files.picture.zoom, &cx.kit(), [wide, high], still));
}
