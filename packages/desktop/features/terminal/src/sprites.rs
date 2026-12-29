// From https://github.com/herdrdev/herdr-app at 51704c84ae953579165ea68210111b4cdb20f0fd (src/sprites.rs), Apache-2.0.
// Changed by vibest: shapes on a terminal's row in place of GPUI's quads and paths.
//! Box drawing, block and braille characters drawn as shapes that fit their cell
//! exactly, as Ghostty does. Font glyphs for these rarely span the whole
//! cell, so tables get gaps between rows and block art gets seams.

use rune::{Color, LineCap, LineJoin, Shape, ShapeGradient, StrokeStyle};

/// Per direction (up, right, down, left): 0 none, 1 light, 2 heavy, 3 double.
fn lines(c: char) -> Option<[u8; 4]> {
    const LIGHT_HEAVY: &str = "\
        0101 0202 1010 2020 0101 0202 1010 2020 0101 0202 1010 2020 \
        0110 0210 0120 0220 0011 0012 0021 0022 1100 1200 2100 2200 \
        1001 1002 2001 2002 1110 1210 2110 1120 2120 2210 1220 2220 \
        1011 1012 2011 1021 2021 2012 1022 2022 0111 0112 0211 0212 \
        0121 0122 0221 0222 1101 1102 1201 1202 2101 2102 2201 2202 \
        1111 1112 1211 1212 2111 1121 2121 2112 2211 1122 1221 2212 \
        1222 2122 2221 2222 0101 0202 1010 2020";
    const DOUBLE: &str = "\
        0303 3030 0310 0130 0330 0013 0031 0033 1300 3100 3300 1003 \
        3001 3003 1310 3130 3330 1013 3031 3033 0313 0131 0333 1303 \
        3101 3303 1313 3131 3333 0110 0011 1001 1100";
    const SINGLES: &str = "0001 1000 0100 0010 0002 2000 0200 0020 0201 1020 0102 2010";
    let code = c as u32;
    let (table, base) = match code {
        0x2500..=0x254F => (LIGHT_HEAVY, 0x2500),
        0x2550..=0x2570 => (DOUBLE, 0x2550),
        0x2574..=0x257F => (SINGLES, 0x2574),
        _ => return None,
    };
    let word = table.split_whitespace().nth((code - base) as usize)?;
    let mut out = [0u8; 4];
    for (o, b) in out.iter_mut().zip(word.bytes()) {
        *o = b - b'0';
    }
    Some(out)
}

/// Rounded corners (╭╮╯╰): which way their two arms leave the center,
/// (right or left, down or up). Drawn as arcs, as Ghostty does.
fn arc(c: char) -> Option<(f32, f32)> {
    match c {
        '╭' => Some((1.0, 1.0)),
        '╮' => Some((-1.0, 1.0)),
        '╯' => Some((-1.0, -1.0)),
        '╰' => Some((1.0, -1.0)),
        _ => None,
    }
}

/// Dashed lines: (dashes per cell, heavy, horizontal), as Ghostty draws them.
fn dashes(c: char) -> Option<(u8, bool, bool)> {
    Some(match c {
        '┄' => (3, false, true),
        '┅' => (3, true, true),
        '┆' => (3, false, false),
        '┇' => (3, true, false),
        '┈' => (4, false, true),
        '┉' => (4, true, true),
        '┊' => (4, false, false),
        '┋' => (4, true, false),
        '╌' => (2, false, true),
        '╍' => (2, true, true),
        '╎' => (2, false, false),
        '╏' => (2, true, false),
        _ => return None,
    })
}

/// Rectangles in cell fractions (x0, y0, x1, y1) and an alpha, for block elements.
fn blocks(c: char) -> Option<(Vec<[f32; 4]>, f32)> {
    let e = 1.0 / 8.0;
    let r = |x0: f32, y0: f32, x1: f32, y1: f32| [x0, y0, x1, y1];
    let quads = |ul: bool, ur: bool, ll: bool, lr: bool| {
        let mut v = Vec::new();
        if ul {
            v.push(r(0.0, 0.0, 0.5, 0.5))
        }
        if ur {
            v.push(r(0.5, 0.0, 1.0, 0.5))
        }
        if ll {
            v.push(r(0.0, 0.5, 0.5, 1.0))
        }
        if lr {
            v.push(r(0.5, 0.5, 1.0, 1.0))
        }
        v
    };
    Some(match c {
        '▀' => (vec![r(0.0, 0.0, 1.0, 0.5)], 1.0),
        '▁'..='█' => {
            let n = (c as u32 - '▁' as u32 + 1) as f32;
            (vec![r(0.0, 1.0 - n * e, 1.0, 1.0)], 1.0)
        }
        '▉'..='▏' => {
            let n = (8 - (c as u32 - '▉' as u32 + 1)) as f32;
            (vec![r(0.0, 0.0, n * e, 1.0)], 1.0)
        }
        '▐' => (vec![r(0.5, 0.0, 1.0, 1.0)], 1.0),
        '░' => (vec![r(0.0, 0.0, 1.0, 1.0)], 0.25),
        '▒' => (vec![r(0.0, 0.0, 1.0, 1.0)], 0.5),
        '▓' => (vec![r(0.0, 0.0, 1.0, 1.0)], 0.75),
        '▔' => (vec![r(0.0, 0.0, 1.0, e)], 1.0),
        '▕' => (vec![r(1.0 - e, 0.0, 1.0, 1.0)], 1.0),
        '▖' => (quads(false, false, true, false), 1.0),
        '▗' => (quads(false, false, false, true), 1.0),
        '▘' => (quads(true, false, false, false), 1.0),
        '▙' => (quads(true, false, true, true), 1.0),
        '▚' => (quads(true, false, false, true), 1.0),
        '▛' => (quads(true, true, true, false), 1.0),
        '▜' => (quads(true, true, false, true), 1.0),
        '▝' => (quads(false, true, false, false), 1.0),
        '▞' => (quads(false, true, true, false), 1.0),
        '▟' => (quads(false, true, true, true), 1.0),
        _ => return None,
    })
}

/// Ghostty's dot sizing, with vertical spacing even across adjacent cells.
/// Bit order is 1,2,3,7 down the left, 4,5,6,8 down the right.
fn braille(c: char, width: i32, height: i32) -> Option<Vec<[i32; 4]>> {
    if !('\u{2800}'..='\u{28FF}').contains(&c) {
        return None;
    }
    let mut dot = (width / 4).min(height / 8);
    let (mut xs, ys) = (width / 4, height / 8);
    let (mut xm, ym) = (xs / 2, ys / 2);
    let mut xr = width - 2 * xm - xs - 2 * dot;
    let mut yr = height - 2 * ym - 3 * ys - 4 * dot;
    if xr >= 2 && yr >= 4 && dot == 0 {
        dot += 1;
        xr -= 2;
        yr -= 4;
    }
    if xr >= 2 && xm == 0 {
        xm = 1;
        xr -= 2;
    }
    if yr >= 2 && ym == 0 {
        yr -= 2;
    }
    if xr >= 1 {
        xs += 1;
        xr -= 1;
    }
    if yr >= 3 {
        yr -= 3;
    }
    if xr >= 2 {
        xm += 1;
        xr -= 2;
    }
    if yr >= 2 {
        yr -= 2;
    }
    if xr >= 2 && yr >= 4 {
        dot += 1;
    }
    let mut rects = Vec::new();
    for (bit, col, row) in [
        (0, 0, 0),
        (1, 0, 1),
        (2, 0, 2),
        (3, 1, 0),
        (4, 1, 1),
        (5, 1, 2),
        (6, 0, 3),
        (7, 1, 3),
    ] {
        if (c as u32) & (1 << bit) != 0 {
            let x = xm + col * (dot + xs);
            let y = ((2 * row + 1) * height - 4 * dot + 4) / 8;
            rects.push([x, y, x + dot, y + dot]);
        }
    }
    Some(rects)
}

/// ⏺ (Claude Code marks every step with it): few terminal fonts have it, and
/// the fallback may draw nothing.
const RECORD: char = '\u{23FA}';

const BRANCH: std::ops::RangeInclusive<char> = '\u{F5D0}'..='\u{F60D}';

pub(crate) fn is_sprite(c: char) -> bool {
    matches!(c, '\u{2500}'..='\u{2570}' | '\u{2574}'..='\u{259F}' | '\u{2800}'..='\u{28FF}' | '\u{E0B0}'..='\u{E0BF}')
        || BRANCH.contains(&c)
        || c == RECORD
}

/// A cell on its row: how far from the row's start, how large, and device pixels a point.
#[derive(Clone, Copy)]
pub(crate) struct Place {
    pub x: f32,
    pub w: f32,
    pub h: f32,
    pub scale: f32,
}

/// Draws a sprite character into its cell, snapped to device pixels.
pub(crate) fn paint(shape: &mut Shape, c: char, cell: Place, color: Color) {
    // Kitty branch drawing, in the order of Ghostty's sprite/draw/branch.zig.
    // A junction overlays ordinary box strokes in the same cell.
    const TURNS: [&str; 24] = [
        "╭",
        "╮",
        "╰",
        "╯",
        "│╰",
        "│╭",
        "╰╭",
        "│╯",
        "│╮",
        "╯╮",
        "╮─",
        "╭─",
        "╭╮",
        "╯─",
        "╰─",
        "╰╯",
        "│╯╰",
        "│╮╭",
        "─╮╯",
        "─╰╭",
        "│╯╭",
        "│╰╮",
        "─╯╭",
        "─╰╮",
    ];
    match c {
        '\u{F5D0}' => paint_part(shape, '─', cell, color),
        '\u{F5D1}' => paint_part(shape, '│', cell, color),
        '\u{F5D6}'..='\u{F5ED}' => {
            for part in TURNS[c as usize - 0xF5D6].chars() {
                paint_part(shape, part, cell, color);
            }
        }
        _ => paint_part(shape, c, cell, color),
    }
}

fn paint_part(shape: &mut Shape, c: char, cell: Place, color: Color) {
    let Place { x, w, h, scale } = cell;
    let snap = |v: f32| (v * scale).round() / scale;
    let mut rect = |x0: f32, y0: f32, x1: f32, y1: f32, color: Color| {
        let (x0, y0, x1, y1) = (snap(x0), snap(y0), snap(x1), snap(y1));
        if x1 > x0 && y1 > y0 {
            *shape = std::mem::take(shape).rect([x0, y0, x1 - x0, y1 - y0], color);
        }
    };

    let (dw, dh) = ((w * scale).round(), (h * scale).round());
    if let Some(dots) = braille(c, dw as i32, dh as i32) {
        for dot in dots {
            let [x0, y0, x1, y1] = dot.map(|v| v as f32 / scale);
            rect(x + x0, y0, x + x1, y1, color);
        }
        return;
    }
    if c == RECORD {
        let d = snap((w * 0.62).min(h * 0.5));
        let at = [snap(x + (w - d) / 2.0), snap((h - d) / 2.0), d, d];
        *shape = std::mem::take(shape).rounded_rect(at, d / 2.0, color);
        return;
    }
    if ('\u{E0B0}'..='\u{E0BF}').contains(&c) {
        *shape = powerline(std::mem::take(shape), c, cell, color);
        return;
    }
    if let Some((rects, alpha)) = blocks(c) {
        let color = color.alpha(color.a * alpha);
        for [x0, y0, x1, y1] in rects {
            rect(x + x0 * w, y0 * h, x + x1 * w, y1 * h, color);
        }
        return;
    }
    let light = line_width(cell);
    let (cx, cy) = (snap(x + w / 2.0), snap(h / 2.0));
    // Center curves and nodes between the pixel-aligned edges of the solid arms.
    let edges = |v| (snap(v - light / 2.0), snap(v + light / 2.0));
    if matches!(c, '\u{F5D2}'..='\u{F5D5}' | '\u{F5EE}'..='\u{F60D}') {
        let ((x0, x1), (y0, y1)) = (edges(cx), edges(cy));
        let (left, right, top, bottom) = (snap(x), snap(x + w), 0.0, snap(h));
        if c <= '\u{F5D5}' {
            let (from, to, bounds) = match c {
                '\u{F5D2}' => ([left, y0], [right, y0], [left, y0, right - left, y1 - y0]),
                '\u{F5D3}' => ([right, y0], [left, y0], [left, y0, right - left, y1 - y0]),
                '\u{F5D4}' => ([x0, top], [x0, bottom], [x0, top, x1 - x0, bottom - top]),
                _ => ([x0, bottom], [x0, top], [x0, top, x1 - x0, bottom - top]),
            };
            let fade = ShapeGradient::linear(from, to, [(0.0, color), (1.0, color.alpha(0.0))]);
            *shape = std::mem::take(shape).rect_gradient(bounds, fade);
            return;
        }

        // Each set of arms has a filled node followed by a hollow one.
        const ARMS: [&str; 16] = [
            "", "r", "l", "rl", "d", "u", "ud", "rd", "dl", "ur", "ul", "urd", "udl", "rdl", "url", "urdl",
        ];
        let index = c as usize - 0xF5EE;
        let arms = ARMS[index / 2];
        let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
        let r = (cx - left).min(right - cx).min(cy - top).min(bottom - cy);
        if r <= 0.0 {
            return;
        }
        let stroke = x1 - x0;
        let join = (r - stroke / 2.0).max(0.0);
        if arms.contains('u') {
            rect(x0, top, x1, cy - join, color);
        }
        if arms.contains('r') {
            rect(cx + join, y0, right, y1, color);
        }
        if arms.contains('d') {
            rect(x0, cy + join, x1, bottom, color);
        }
        if arms.contains('l') {
            rect(left, y0, cx - join, y1, color);
        }
        let drawn = std::mem::take(shape);
        *shape = if index.is_multiple_of(2) {
            drawn.rounded_rect([cx - r, cy - r, 2.0 * r, 2.0 * r], r, color)
        } else {
            let circle = (0..32).map(|i| {
                let (sin, cos) = (i as f32 / 32.0 * std::f32::consts::TAU).sin_cos();
                [cx + join * cos, cy + join * sin]
            });
            curve(drawn, circle.collect(), true, stroke, color)
        };
        return;
    }
    if let Some((sx, sy)) = arc(c) {
        let ((x0, x1), (y0, y1)) = (edges(cx), edges(cy));
        let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
        let ex = snap(if sx > 0.0 { x + w } else { x });
        let ey = snap(if sy > 0.0 { h } else { 0.0 });
        // Keep the turn inside the snapped cell, without doubling back.
        let (r, k) = ((ex - cx).abs().min((ey - cy).abs()), 0.25);
        let mut path = vec![[cx, ey], [cx, cy + sy * r]];
        curve_to(
            &mut path,
            [cx, cy + sy * k * r],
            [cx + sx * k * r, cy],
            [cx + sx * r, cy],
        );
        path.push([ex, cy]);
        *shape = curve(std::mem::take(shape), path, false, x1 - x0, color);
        return;
    }
    if let Some((n, heavy, horizontal)) = dashes(c) {
        // Gaps are at most half the cell. A horizontal line keeps half a gap
        // at each end and a vertical one its gap below, so neighbors tile evenly.
        let t = if heavy { light * 2.0 } else { light };
        let (len, from) = if horizontal { (w, x) } else { (h, 0.0) };
        let gap = (len / (2.0 * n as f32)).min(light.max(4.0 / scale));
        let dash = (len - gap * n as f32) / n as f32;
        let mut at = from + if horizontal { gap / 2.0 } else { 0.0 };
        for _ in 0..n {
            if horizontal {
                rect(at, cy - t / 2.0, at + dash, cy + t / 2.0, color);
            } else {
                rect(cx - t / 2.0, at, cx + t / 2.0, at + dash, color);
            }
            at += dash + gap;
        }
        return;
    }
    let Some(dirs) = lines(c) else { return };
    let thick = |k: u8| if k == 2 { light * 2.0 } else { light };
    // Where a line along an arm starts, measured from the center toward the
    // arm: `before` and `after` are the crossing arms on this line's side and
    // the other side. Negative reaches past the center so joins close.
    let cover = |k: u8| if k == 3 { light * 1.5 } else { thick(k) / 2.0 };
    let start = |before: u8, after: u8, double: bool| -> f32 {
        match (before, after) {
            // A double line stops at a double crossing on its side (inner corner).
            (3, _) if double => light / 2.0,
            (0, 0) => 0.0,
            (0, k) | (k, _) => -cover(k),
        }
    };
    // Arms: (direction, sign along the axis, horizontal?).
    for (i, sign, horizontal) in [
        (0usize, -1.0f32, false),
        (1, 1.0, true),
        (2, 1.0, false),
        (3, -1.0, true),
    ] {
        let k = dirs[i];
        if k == 0 {
            continue;
        }
        // The crossing arms on each side of this arm (up/down for a horizontal arm).
        let (side_a, side_b) = if horizontal {
            (dirs[0], dirs[2])
        } else {
            (dirs[3], dirs[1])
        };
        let lines = if k == 3 {
            vec![(-light, light, side_a, side_b), (light, light, side_b, side_a)]
        } else {
            vec![(0.0, thick(k), side_a.max(side_b), side_a.min(side_b))]
        };
        for (off, t, before, after) in lines {
            let near = start(before, after, k == 3);
            let (c, edge) = match (horizontal, sign > 0.0) {
                (true, true) => (cx, x + w),
                (true, false) => (cx, x),
                (false, true) => (cy, h),
                (false, false) => (cy, 0.0),
            };
            let from = c + sign * near;
            let (a0, a1) = if sign > 0.0 { (from, edge) } else { (edge, from) };
            if horizontal {
                rect(a0, cy + off - t / 2.0, a1, cy + off + t / 2.0, color);
            } else {
                rect(cx + off - t / 2.0, a0, cx + off + t / 2.0, a1, color);
            }
        }
    }
}

fn line_width(cell: Place) -> f32 {
    (cell.w / 8.0).round().max(1.0 / cell.scale)
}

/// A line along a path of short pieces, drawn as one: Rune's plain stroke is pale where every piece has soft ends.
pub(crate) fn curve(shape: Shape, path: Vec<[f32; 2]>, closed: bool, width: f32, color: Color) -> Shape {
    let whole = StrokeStyle::new().with_cap(LineCap::Butt).with_join(LineJoin::Miter);
    shape.stroke_styled(path, closed, width, whole, color)
}

/// Goes on from the last point of a path along a cubic curve.
fn curve_to(path: &mut Vec<[f32; 2]>, a: [f32; 2], b: [f32; 2], to: [f32; 2]) {
    let Some(&from) = path.last() else { return };
    for i in 1..=16 {
        let t = i as f32 / 16.0;
        let s = 1.0 - t;
        let at = |axis: usize| {
            s * s * s * from[axis] + 3.0 * s * s * t * a[axis] + 3.0 * s * t * t * b[axis] + t * t * t * to[axis]
        };
        path.push([at(0), at(1)]);
    }
}

/// Nerd Font powerline separators (U+E0B0..E0BF): arrows, half circles and
/// slants, drawn to fill the cell exactly as Ghostty does. Fonts that have
/// them rarely match the cell, and fonts that don't fall back to whatever
/// font has those codes (on Linux, sometimes digits).
fn powerline(shape: Shape, c: char, cell: Place, color: Color) -> Shape {
    let Place { x, w, h, scale } = cell;
    let solid = (c as u32).is_multiple_of(2);
    // A solid shape reaches a device pixel past its cell's sides, so its flat
    // edge meets the neighbor's color without an anti-aliased seam.
    let ext = if solid { 1.0 / scale } else { 0.0 };
    let p = |px: f32, py: f32| [x + px * w + (px - 0.5) * 2.0 * ext, py * h];
    // Half an ellipse filling the cell: four quarter arcs as cubics.
    const K: f32 = 0.552_284_8;
    let path = match c {
        '\u{E0B0}' | '\u{E0B1}' => vec![p(0.0, 0.0), p(1.0, 0.5), p(0.0, 1.0)],
        '\u{E0B2}' | '\u{E0B3}' => vec![p(1.0, 0.0), p(0.0, 0.5), p(1.0, 1.0)],
        '\u{E0B4}' | '\u{E0B5}' => {
            let mut path = vec![p(0.0, 0.0)];
            curve_to(&mut path, p(K, 0.0), p(1.0, 0.5 - K / 2.0), p(1.0, 0.5));
            curve_to(&mut path, p(1.0, 0.5 + K / 2.0), p(K, 1.0), p(0.0, 1.0));
            path
        }
        '\u{E0B6}' | '\u{E0B7}' => {
            let mut path = vec![p(1.0, 0.0)];
            curve_to(&mut path, p(1.0 - K, 0.0), p(0.0, 0.5 - K / 2.0), p(0.0, 0.5));
            curve_to(&mut path, p(0.0, 0.5 + K / 2.0), p(1.0 - K, 1.0), p(1.0, 1.0));
            path
        }
        '\u{E0B8}' => vec![p(0.0, 0.0), p(1.0, 1.0), p(0.0, 1.0)],
        '\u{E0BA}' => vec![p(1.0, 0.0), p(1.0, 1.0), p(0.0, 1.0)],
        '\u{E0BC}' => vec![p(0.0, 0.0), p(1.0, 0.0), p(0.0, 1.0)],
        '\u{E0BE}' => vec![p(0.0, 0.0), p(1.0, 0.0), p(1.0, 1.0)],
        '\u{E0B9}' | '\u{E0BF}' => vec![p(0.0, 0.0), p(1.0, 1.0)],
        _ => vec![p(0.0, 1.0), p(1.0, 0.0)], // E0BB, E0BD
    };
    if solid {
        shape.fill(path, color)
    } else {
        curve(shape, path, false, line_width(cell), color)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn braille_patterns_use_all_eight_bits_and_stay_in_the_cell() {
        assert!(!is_sprite('\u{27FF}') && !is_sprite('\u{2900}'));
        assert_eq!(braille('A', 8, 22), None);
        let positions = [(1, 2), (1, 7), (1, 13), (5, 2), (5, 7), (5, 13), (1, 18), (5, 18)];
        for pattern in 0u32..256 {
            let c = char::from_u32(0x2800 + pattern).unwrap();
            assert!(is_sprite(c));
            let expected: Vec<_> = positions
                .iter()
                .enumerate()
                .filter(|(bit, _)| pattern & (1 << bit) != 0)
                .map(|(_, &(x, y))| [x, y, x + 2, y + 2])
                .collect();
            assert_eq!(braille(c, 8, 22).unwrap(), expected);
        }
        for w in 0..80 {
            for h in 0..160 {
                for [x0, y0, x1, y1] in braille('⣿', w, h).unwrap() {
                    assert!(0 <= x0 && x0 <= x1 && x1 <= w);
                    assert!(0 <= y0 && y0 <= y1 && y1 <= h);
                    assert_eq!(x1 - x0, y1 - y0);
                }
                let dots = braille('⡇', w, h).unwrap();
                let gaps = [
                    dots[1][1] - dots[0][1],
                    dots[2][1] - dots[1][1],
                    dots[3][1] - dots[2][1],
                    h + dots[0][1] - dots[3][1],
                ];
                assert!(
                    gaps.iter().max().unwrap() - gaps.iter().min().unwrap() <= 1,
                    "{w}x{h}: {gaps:?}"
                );
            }
        }
    }

    #[test]
    fn tables_cover_their_ranges() {
        assert_eq!(lines('─'), Some([0, 1, 0, 1]));
        assert_eq!(lines('┼'), Some([1, 1, 1, 1]));
        assert_eq!(lines('╋'), Some([2, 2, 2, 2]));
        assert_eq!(lines('┌'), Some([0, 1, 1, 0]));
        assert_eq!(lines('┘'), Some([1, 0, 0, 1]));
        assert_eq!(lines('╏'), Some([2, 0, 2, 0]));
        assert_eq!(lines('╔'), Some([0, 3, 3, 0]));
        assert_eq!(lines('╬'), Some([3, 3, 3, 3]));
        assert_eq!(lines('╭'), Some([0, 1, 1, 0]));
        assert_eq!(lines('╰'), Some([1, 1, 0, 0]));
        assert_eq!(lines('╱'), None);
        assert!(!is_sprite('╱'), "the font draws it");
        assert_eq!(lines('╿'), Some([2, 0, 1, 0]));
        for c in ('\u{2500}'..='\u{2570}').chain('\u{2574}'..='\u{257F}') {
            assert!(lines(c).is_some(), "{c} has no entry");
        }
        for c in '\u{2580}'..='\u{259F}' {
            assert!(blocks(c).is_some(), "{c} has no entry");
        }
    }

    #[test]
    fn rounded_corners_and_dashes_have_their_own_shapes() {
        for c in ['╭', '╮', '╯', '╰'] {
            assert!(arc(c).is_some() && is_sprite(c), "{c}");
        }
        for c in ['┄', '┅', '┆', '┇', '┈', '┉', '┊', '┋', '╌', '╍', '╎', '╏'] {
            assert!(dashes(c).is_some() && is_sprite(c), "{c}");
        }
        assert_eq!(arc('┌'), None);
        assert_eq!(dashes('─'), None);
    }
}
