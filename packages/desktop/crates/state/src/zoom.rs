//! zoom.ts: zooming and moving an image.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Size {
    pub width: f32,
    pub height: f32,
}

/// How far the image is zoomed, and how far its middle is moved from the middle of the window.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Zoomed {
    pub zoom: f32,
    pub x: f32,
    pub y: f32,
}

pub const FIT: Zoomed = Zoomed { zoom: 1., x: 0., y: 0. };

const MAX_ZOOM: f32 = 10.;

/// The window and the size of the image that fills it.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Canvas {
    #[serde(rename = "box")]
    pub window: Size,
    pub fitted: Size,
}

pub fn fit_in(window: Size, natural: Size) -> Canvas {
    let fitted = if natural.width == 0. || natural.height == 0. {
        window
    } else {
        let scale = (window.width / natural.width).min(window.height / natural.height);
        Size {
            width: natural.width * scale,
            height: natural.height * scale,
        }
    };
    Canvas { window, fitted }
}

impl Zoomed {
    /// Moves the image; its edge stops at the edge of the window.
    pub fn pan_to(self, to: Point, canvas: Canvas) -> Zoomed {
        let within = |value: f32, fitted: f32, visible: f32| {
            let hidden = ((fitted * self.zoom - visible) / 2.).max(0.);
            value.clamp(-hidden, hidden)
        };
        Zoomed {
            zoom: self.zoom,
            x: within(to.x, canvas.fitted.width, canvas.window.width),
            y: within(to.y, canvas.fitted.height, canvas.window.height),
        }
    }

    /// Zooms and keeps what is under `at` there; without it, the middle.
    pub fn zoom_by(self, factor: f32, canvas: Canvas, at: Option<Point>) -> Zoomed {
        let zoom = (self.zoom * factor).clamp(1., MAX_ZOOM);
        let grown = zoom / self.zoom;
        let from = at.map_or(Point { x: 0., y: 0. }, |at| Point {
            x: at.x - canvas.window.width / 2.,
            y: at.y - canvas.window.height / 2.,
        });
        let to = Point {
            x: from.x - (from.x - self.x) * grown,
            y: from.y - (from.y - self.y) * grown,
        };
        Zoomed { zoom, ..self }.pan_to(to, canvas)
    }
}
