//! From the present client, apps/vibest-desktop/crates/app/src/ui/parts.rs and icons.rs at 281337fb5; changed: Rune draws
//! the card, in one colour that is lighter at its top.
//!
//! The card of an app icon, and a project's. And a picture that fills a page.

use std::cell::RefCell;
use std::path::Path;
use std::rc::Rc;
use std::sync::Arc;

use rune::{Color, El, Image, ImageCache, SurfaceFit, TextStyle, Tx, Waker, el, row, text};
use vibest_kernel::{App, Slot};
use vibest_state::mark::project_mark;

use crate::style::{SPACING_3, TEXT_SM};
use crate::theme::Palette;

/// The corner of a card, and the size of its letters, in sizes of the card.
pub(crate) const CORNER: f32 = 0.28;
const LETTERS: f32 = 0.46;
/// Pixels of a picture for each point: as many as the finest screen has.
const SCALE: f32 = 2.0;

pub(crate) static PICTURES: Slot<Pictures> = Slot::new();

#[derive(Default)]
pub(crate) struct Pictures {
    /// The pictures that were read. There are none before the window opens.
    read: Option<Rc<ImageCache>>,
    blank: Option<Image>,
    /// Those of files that are not decoded yet.
    decoding: Rc<RefCell<Vec<Image>>>,
}

/// Cloneable UI-thread handle to rasterize and track small SVG/raster tiles from `'static` Markdown callbacks.
#[derive(Clone)]
pub(crate) struct PictureLoader {
    read: Rc<ImageCache>,
    decoding: Rc<RefCell<Vec<Image>>>,
}

impl PictureLoader {
    pub(crate) fn svg(&self, bytes: Arc<[u8]>, size_pt: f32) -> Image {
        let image = self.read.svg(bytes, size_pt, SCALE);
        if !image.is_ready() {
            self.decoding.borrow_mut().push(image.clone());
        }
        image
    }

    pub(crate) fn scaled(&self, bytes: Arc<[u8]>, size_pt: f32) -> Image {
        let image = self.read.load_scaled(bytes, size_pt, SCALE);
        if !image.is_ready() {
            self.decoding.borrow_mut().push(image.clone());
        }
        image
    }
}

pub(crate) fn start(app: &mut App, waker: Waker) {
    let read = Rc::new(ImageCache::new(waker));
    let blank = read.rgba(1, 1, vec![0; 4]);
    app[&PICTURES] = Pictures {
        read: Some(read),
        blank: Some(blank.clone()),
        decoding: Rc::new(RefCell::new(vec![blank])),
    };
}

pub(crate) fn loader(app: &App) -> Option<PictureLoader> {
    let pictures = &app[&PICTURES];
    Some(PictureLoader {
        read: pictures.read.clone()?,
        decoding: pictures.decoding.clone(),
    })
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

/// An app icon without what is on it.
pub(crate) fn card(fill: Color, size: f32) -> El {
    row()
        .size(size, size)
        .shrink_by(0.0)
        .center()
        .radius(size * CORNER)
        .gradient(fill.mix(Color::WHITE, 0.14), fill)
        .border(0.5, Color::BLACK.alpha(0.15))
}

/// The part of a project tile visible behind the front one, with no lettering or picture.
pub fn project_back(name: &str, chose: Option<&str>, size: f32) -> El {
    let color = chose.unwrap_or_else(|| project_mark(name).color);
    card(rune::hex(color).unwrap_or(Color::BLACK), size)
}

/// A project's app icon: its favicon on white when its folder has one on this machine, else its letters on its colour, as
/// also once the person `chose` a colour.
pub fn project_tile(app: &App, name: &str, chose: Option<&str>, favicon: Option<&Path>, size: f32) -> El {
    let favicon = favicon.filter(|_| chose.is_none());
    let Some((picture, pictures)) = favicon.zip(app[&PICTURES].read.as_ref()) else {
        let mark = project_mark(name);
        let fill = rune::hex(chose.unwrap_or(mark.color)).unwrap_or(Color::BLACK);
        let font = TextStyle::new(size * LETTERS, 600.0).lh(size);
        let letters = text(mark.text).font(font).color(Color::WHITE);
        return card(fill, size).a11y_hidden().child(letters);
    };
    let room = size - 2.0;
    let picture = pictures.file_scaled(picture, room, SCALE);
    card(Color::WHITE, size).a11y_hidden().child(
        el().size(room, room)
            .radius(size * CORNER - 1.0)
            .pixels_fit(picture.pixels(), SurfaceFit::Fit),
    )
}
