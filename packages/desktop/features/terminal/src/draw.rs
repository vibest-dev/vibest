// From https://github.com/anomalyco/opencode at 43d7c61db9fb730e2a723efa7477063361112b6d
// (packages/desktop/features/terminal-surface/src/draw.rs), MIT.
// Changed by vibest: only the underlines, which are those of herdr-app's src/terminal.rs
// (https://github.com/herdrdev/herdr-app at 11ca88ff7f968cf7bb6503b9707893ebb7b53bef, Apache-2.0).
//! Underlines, drawn as shapes on a terminal's rows.

use rune::{Color, LineCap, Shape};
use vibest_terminal::vt::Underline;

use crate::metrics::Metrics;

/// Underlines the cells from `x` on, `w` points wide, as Ghostty does.
pub(crate) fn underline(shape: Shape, kind: Underline, x: f32, w: f32, metrics: &Metrics, color: Color) -> Shape {
    let Metrics {
        cell: (cell, _),
        underline: y,
        thick,
        scale: s,
        ..
    } = *metrics;
    let end = x + w;
    match kind {
        Underline::Single => shape.rect([x, y, w, thick], color),
        Underline::Double => shape
            .rect([x, y - thick, w, thick], color)
            .rect([x, y + thick, w, thick], color),
        Underline::Curly => {
            // One wave a cell.
            let steps = (w / cell * 16.0).round().max(16.0);
            let points: Vec<[f32; 2]> = (0..=steps as usize)
                .map(|i| {
                    let at = w * i as f32 / steps;
                    let wave = (at / cell * std::f32::consts::TAU).cos();
                    [x + at, y + thick / 2.0 - wave * thick]
                })
                .collect();
            shape.stroke_with(points, false, thick, LineCap::Butt, color)
        }
        Underline::Dotted => {
            let radius = thick * std::f32::consts::FRAC_1_SQRT_2;
            let dots = (cell / (4.0 * radius)).round().max(1.0);
            let step = cell / dots;
            let (mut shape, mut at) = (shape, x + step / 2.0);
            while at < end {
                let dot = [at - radius, y + thick / 2.0 - radius, 2.0 * radius, 2.0 * radius];
                shape = shape.rounded_rect(dot, radius, color);
                at += step;
            }
            shape
        }
        Underline::Dashed => {
            let dash = ((cell * s / 3.0).floor() + 1.0) / s;
            let (mut shape, mut at) = (shape, x);
            // A dash, a gap and the start of the next dash, in every cell.
            while at < end - 0.01 {
                shape = shape
                    .rect([at, y, dash, thick], color)
                    .rect([at + 2.0 * dash, y, (cell - 2.0 * dash).max(0.0), thick], color);
                at += cell;
            }
            shape
        }
    }
}
