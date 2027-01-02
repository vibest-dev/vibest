//! From the present client, apps/vibest-desktop/crates/app/src/ui/overlay/image.rs at c1ba40413; changed: the preview of
//! Rune's kit, which has the zoom, the drag and the keys.
//!
//! A picture over the window, such as the open file or one of a conversation.

use rune::{Cx, El, Image, Spring, SpringPair, Transition, Tx, el};
use rune_kit::{ImageZoom, KitCx as _, Preview};
use vibest_kernel::{App, Slot};

use crate::motion::BASE;
use crate::theme::Palette;

/// So far that rows behind the picture stay rows and no word can be read.
const BLUR: f32 = 10.0;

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

/// Whether a picture is over the window. What the veil cannot blur, such as a web view, leaves it meanwhile.
pub fn is_open(app: &App) -> bool {
    app[&OPEN].image.is_some()
}

pub fn close(app: &mut App) {
    app[&OPEN].image = None;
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
        .on_close(|app: &mut App, _: &mut Tx| close(app));
    let k = cx.kit();
    // Without the blur, which the system's "Reduce transparency" takes away, only a thick ground hides the words.
    let ground = match (cx.system_reduced_transparency(), k.dark) {
        (true, _) => 0.9,
        (false, true) => 0.5,
        (false, false) => 0.45,
    };
    let spring = Spring::new(BASE, 0.0);
    let fade = Transition::opacity().springs(SpringPair::new(spring, spring));
    // The one float that blurs: what is below would be read as part of the picture.
    over.push(
        el().key("picture-veil")
            .absolute(0.0, 0.0)
            .size(wide, high)
            .backdrop_blur(BLUR)
            .fill(k.ext::<Palette>().background.alpha(ground))
            .transition(fade.clone()),
    );
    over.push(picture.build(&open.zoom, &k, [wide, high], still).transition(fade));
}
