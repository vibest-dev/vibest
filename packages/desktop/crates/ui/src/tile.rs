//! From the present client, apps/vibest-desktop/crates/app/src/ui/parts.rs and icons.rs at 281337fb5; changed: Rune draws
//! the card, in one colour that is lighter at its top.
//!
//! The card of an app icon, and a project's. And a picture that fills a page.

use std::cell::RefCell;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use rune::{Color, El, Image, ImageCache, Shadow, SurfaceFit, TextStyle, Tx, Waker, el, row, text};
use vibest_kernel::{App, Slot};
use vibest_state::mark::project_mark;

use crate::style::{SPACING_3, TEXT_SM};
use crate::theme::Palette;

/// The height of a card, the corner of it and the size of its letters, in widths of the card.
const HEIGHT: f32 = 0.8;
pub(crate) const CORNER: f32 = 0.2;
const LETTERS: f32 = 0.425;
/// Pixels of a picture for each point: as many as the finest screen has.
const SCALE: f32 = 2.0;
const RGBA_CAP: usize = 256;

pub(crate) static PICTURES: Slot<Pictures> = Slot::new();

#[derive(Default)]
pub(crate) struct Pictures {
    /// The pictures that were read. There are none before the window opens.
    read: Option<ImageCache>,
    blank: Option<Image>,
    /// Those of files that are not decoded yet.
    decoding: RefCell<Vec<Image>>,
    /// Retained RGBA image handles (such as site favicons) keyed by monotonic id.
    rgba: RefCell<HashMap<u64, Image>>,
}

pub(crate) fn start(app: &mut App, waker: Waker) {
    let read = ImageCache::new(waker);
    let blank = read.rgba(1, 1, vec![0; 4]);
    app[&PICTURES] = Pictures {
        read: Some(read),
        blank: Some(blank.clone()),
        decoding: RefCell::new(vec![blank]),
        rgba: RefCell::new(HashMap::new()),
    };
}

/// Decoded RGBA image handed to Rune's picture cache and retained across redraws by `id`.
pub fn rgba_image(app: &App, id: u64, width: u32, height: u32, rgba: Arc<[u8]>) -> Option<Image> {
    let pictures = &app[&PICTURES];
    if let Some(image) = pictures.rgba.borrow().get(&id) {
        return Some(image.clone());
    }
    let image = pictures.read.as_ref()?.rgba(width, height, rgba);
    if !image.is_ready() {
        pictures.decoding.borrow_mut().push(image.clone());
    }
    let mut cache = pictures.rgba.borrow_mut();
    if cache.len() >= RGBA_CAP {
        cache.clear();
    }
    cache.insert(id, image.clone());
    Some(image)
}

/// A picture with nothing on it, for a place that wants one before it is there.
pub fn blank(app: &App) -> Option<Image> {
    app[&PICTURES].blank.clone()
}

/// The picture in these bytes of a file. It is decoded beside the window, which draws it when it is there.
pub fn picture(app: &App, bytes: Arc<[u8]>) -> Option<Image> {
    let pictures = &app[&PICTURES];
    let image = pictures.read.as_ref()?.load(bytes);
    if !image.is_ready() {
        pictures.decoding.borrow_mut().push(image.clone());
    }
    Some(image)
}

/// The picture of a file on its way to the screen, where it goes when it can be drawn.
#[derive(Clone)]
pub struct Arriving {
    bytes: Arc<[u8]>,
    pub image: Option<Image>,
}

impl Arriving {
    pub fn new(app: &App, bytes: Arc<[u8]>) -> Self {
        let image = picture(app, bytes.clone());
        Self { bytes, image }
    }

    pub fn is_of(&self, bytes: &Arc<[u8]>) -> bool {
        Arc::ptr_eq(&self.bytes, bytes)
    }

    /// Whether it is decoded, or cannot be.
    pub fn is_ready(&self) -> bool {
        self.image.as_ref().is_none_or(Image::is_ready)
    }
}

/// Whether a picture is there now that was not: it has a size only from then on, so the window lays it out anew.
pub(crate) fn poll(app: &mut App, _: f64, _: &mut Tx) -> bool {
    let mut decoding = app[&PICTURES].decoding.borrow_mut();
    let before = decoding.len();
    decoding.retain(|image| !image.is_ready());
    decoding.len() < before
}

/// Whether every picture is there, for `App::settle_ready`.
pub fn ready(app: &App) -> bool {
    app[&PICTURES].decoding.borrow().is_empty()
}

/// A page with this picture in its middle, as large as it is unless there is less room.
pub fn picture_page(image: Option<&Image>, p: &Palette) -> El {
    let page = row().w_full().h_full().padding(SPACING_3).center();
    let Some(image) = image else { return page };
    if image.error().is_some() {
        return page.child(
            text("Unable to load image preview")
                .font(TEXT_SM)
                .color(p.destructive_foreground),
        );
    }
    let [wide, high] = image.intrinsic_size().unwrap_or_default();
    page.child(
        el().w_full()
            .h_full()
            .max_w(wide)
            .max_h(high)
            .pixels_fit(image.pixels(), SurfaceFit::Fit),
    )
}

/// How high a card of this width is.
pub fn card_height(width: f32) -> f32 {
    width * HEIGHT
}

/// A black card is a warm white one in a dark window, and what is on it is black there.
fn turns_light(fill: Color, dark: bool) -> bool {
    dark && [0x000000ff_u32, 0x1c1d21ff]
        .into_iter()
        .any(|black| fill == Color::srgba(black))
}

/// The colour of what is on a card of `fill`, which in a light window is `ink`.
pub(crate) fn card_ink(fill: Color, ink: Color, dark: bool) -> Color {
    if turns_light(fill, dark) { Color::BLACK } else { ink }
}

/// An app icon without what is on it: its colour lit from above, a lit line inside its upper edge, and a dark rim and a
/// small shadow outside.
pub(crate) fn card(fill: Color, size: f32, dark: bool) -> El {
    let (top, bottom, lit) = match turns_light(fill, dark) {
        true => (Color::srgba(0xf5f3f1ff), Color::srgba(0xe2dfdcff), [1.0, 0.75, 0.55]),
        false => (
            fill.mix(Color::WHITE, 0.26),
            fill.mix(Color::BLACK, 0.06),
            if dark { [0.42, 0.12, 0.08] } else { [0.6, 0.2, 0.14] },
        ),
    };
    let stops = [0.0, 0.4, 1.0].into_iter().zip(lit);
    let stops: Vec<_> = stops.map(|(at, a)| (at, Color::WHITE.alpha(a))).collect();
    let (rim, drop) = if dark { (0.6, 0.5) } else { (0.22, 0.26) };
    row()
        .size(size, card_height(size))
        .shrink_by(0.0)
        .center()
        .radius(size * CORNER)
        .gradient(top, bottom)
        .border_linear_gradient(0.5, std::f32::consts::PI, stops)
        .box_shadows_slice(&[
            Shadow {
                spread: 0.5,
                color: Color::BLACK.alpha(rim),
                ..Shadow::default()
            },
            Shadow {
                y: 1.0,
                blur: 2.0,
                color: Color::BLACK.alpha(drop),
                ..Shadow::default()
            },
        ])
}

/// The part of a project tile visible behind the front one, with no lettering or picture.
pub fn project_back(name: &str, chose: Option<&str>, size: f32, dark: bool) -> El {
    let color = chose.unwrap_or_else(|| project_mark(name).color);
    card(rune::hex(color).unwrap_or(Color::BLACK), size, dark)
}

/// A project's app icon: its favicon, bare, when its folder has one on this machine, else its letters on its colour, as
/// also once the person `chose` a colour. Either takes the place of a card.
pub fn project_tile(app: &App, name: &str, chose: Option<&str>, favicon: Option<&Path>, size: f32, dark: bool) -> El {
    let high = card_height(size);
    let favicon = favicon.filter(|_| chose.is_none());
    let Some((picture, pictures)) = favicon.zip(app[&PICTURES].read.as_ref()) else {
        let mark = project_mark(name);
        let fill = rune::hex(chose.unwrap_or(mark.color)).unwrap_or(Color::BLACK);
        let font = TextStyle::new(size * LETTERS, 600.0).lh(high);
        let letters = text(mark.text).font(font).color(Color::WHITE);
        return card(fill, size, dark).a11y_hidden().child(letters);
    };
    let picture = pictures.file_scaled(picture, high, SCALE);
    row().size(size, high).shrink_by(0.0).center().a11y_hidden().child(
        el().size(high, high)
            .radius(size * CORNER)
            .pixels_fit(picture.pixels(), SurfaceFit::Fit),
    )
}
