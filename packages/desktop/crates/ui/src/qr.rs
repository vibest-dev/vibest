//! QR codes drawn as one crisp dark path on white with a four-module quiet zone.

use qrcode::{Color as Module, QrCode};
use rune::{Color, El, Path, Shape, canvas};

use crate::style::RADIUS_LG;

const MARGIN: usize = 4;

/// A pre-encoded QR code ready to paint at any square size.
#[derive(Clone, Debug, PartialEq)]
pub struct Qr {
    shape: Shape,
    modules: usize,
}

impl Qr {
    /// Encodes `text` into a QR code. Returns `None` if `text` exceeds QR capacity.
    pub fn new(text: &str) -> Option<Self> {
        let code = QrCode::new(text.as_bytes()).ok()?;
        let modules = code.width();
        let path = dark_path(modules, &code.to_colors());
        let total = (modules + MARGIN * 2) as f32;
        let shape = Shape::new().view_box(total, total).fill_path_crisp(&path, Color::BLACK);
        Some(Self { shape, modules })
    }

    pub fn modules(&self) -> usize {
        self.modules
    }

    pub fn view(&self, size: f32) -> El {
        canvas(self.shape.clone())
            .size(size, size)
            .fill(Color::WHITE)
            .radius(RADIUS_LG)
            .label("QR code")
    }
}

/// One compound path of dark horizontal runs, shifted inside a [`MARGIN`]-module quiet zone.
fn dark_path(width: usize, colors: &[Module]) -> Path {
    let mut path = Path::new();
    for y in 0..width {
        let row = &colors[y * width..(y + 1) * width];
        let mut x = 0;
        while x < width {
            if row[x] == Module::Dark {
                let start = x;
                while x < width && row[x] == Module::Dark {
                    x += 1;
                }
                let x0 = (start + MARGIN) as f32;
                let x1 = (x + MARGIN) as f32;
                let y0 = (y + MARGIN) as f32;
                let y1 = y0 + 1.0;
                path = path.polygon([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
            } else {
                x += 1;
            }
        }
    }
    path
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_a_pairing_link_inside_a_four_module_quiet_zone() {
        let url = "vibest://connect?link=this-is-a-made-up-code-for-a-drawing-and-it-connects-nothing-0001.not-a-real-secret-000000000000000.https%3A%2F%2Frelay.example.com%2F";
        let qr = Qr::new(url).expect("pairing link fits in a QR code");
        let total = (qr.modules() + MARGIN * 2) as f32;
        assert_eq!(qr.shape.view_box, Some([total, total]));
        assert!(!qr.shape.is_empty());

        let code = QrCode::new(url.as_bytes()).unwrap();
        let path = dark_path(code.width(), &code.to_colors());
        let [min_x, min_y, w, h] = path.bounds().expect("non-empty bounds");
        assert_eq!(min_x, MARGIN as f32);
        assert_eq!(min_y, MARGIN as f32);
        assert_eq!(w, code.width() as f32);
        assert_eq!(h, code.width() as f32);

        let width = code.width();
        let mut grid = vec![Module::Light; width * width];
        for sub in &path.subpaths {
            let x0 = sub.points[0][0] as usize - MARGIN;
            let x1 = sub.points[1][0] as usize - MARGIN;
            let y = sub.points[0][1] as usize - MARGIN;
            grid[y * width + x0..y * width + x1].fill(Module::Dark);
        }
        assert_eq!(grid, code.to_colors());
    }

    #[test]
    fn merges_horizontal_runs_without_dropping_any_dark_module() {
        let colors = [
            Module::Dark,
            Module::Dark,
            Module::Light,
            Module::Dark,
            Module::Light,
            Module::Dark,
            Module::Dark,
            Module::Light,
            Module::Light,
        ];
        let path = dark_path(3, &colors);
        let rects: Vec<[f32; 4]> = path
            .subpaths
            .iter()
            .map(|sub| [sub.points[0][0], sub.points[0][1], sub.points[2][0], sub.points[2][1]])
            .collect();
        assert_eq!(
            rects,
            [
                [4.0, 4.0, 6.0, 5.0],
                [4.0, 5.0, 5.0, 6.0],
                [6.0, 5.0, 7.0, 6.0],
                [4.0, 6.0, 5.0, 7.0],
            ]
        );
        let [min_x, min_y, w, h] = path.bounds().unwrap();
        assert_eq!([min_x, min_y, w, h], [4.0, 4.0, 3.0, 3.0]);
    }

    #[test]
    fn returns_none_when_the_text_exceeds_qr_capacity() {
        let huge = "a".repeat(10_000);
        assert!(Qr::new(&huge).is_none());
    }
}
