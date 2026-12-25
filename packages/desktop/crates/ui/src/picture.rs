//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/image.rs at c1ba40413; changed: the preview of
//! Rune's kit, which has the zoom, the drag and the keys.
//!
//! A picture over the window, such as the open file or one of a conversation.

use rune::{Cx, El, Image, Tx, el};
use rune_kit::{ImageZoom, KitCx as _, Preview};
use vibest_kernel::{App, Slot};

use crate::theme::Palette;

pub(crate) static OPEN: Slot<Zoomed> = Slot::new();

#[derive(Default)]
pub(crate) struct Zoomed {
    image: Option<Image>,
    zoom: ImageZoom,
}

/// Shows the picture over the window, until the person closes it.
pub fn open(app: &mut App, image: Image) {
    app[&OPEN] = Zoomed {
        image: Some(image),
        zoom: ImageZoom::new(),
    };
}

/// Whether the picture still moves.
pub(crate) fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let open = &app[&OPEN];
    open.image.is_some() && open.zoom.gliding() && app[&OPEN].zoom.poll(now, tx)
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let open = &app[&OPEN];
    let Some((image, size)) = open
        .image
        .as_ref()
        .and_then(|image| Some((image, image.intrinsic_size()?)))
    else {
        return;
    };
    let (wide, high) = cx.window_size();
    let still = cx.system_reduced_motion();
    let picture = Preview::new(|app: &mut App| &mut app[&OPEN].zoom, size, el().pixels(image.pixels()))
        .label("Picture")
        .on_close(|app: &mut App, _: &mut Tx| app[&OPEN].image = None);
    let k = cx.kit();
    // Thicker than the scrim of a dialog: what is below would be read as part of the picture.
    over.push(
        el().absolute(0.0, 0.0)
            .size(wide, high)
            .fill(k.ext::<Palette>().background.alpha(0.9)),
    );
    over.push(picture.build(&open.zoom, &k, [wide, high], still));
}
