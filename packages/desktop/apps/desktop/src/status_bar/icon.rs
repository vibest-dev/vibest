//! Menu bar V mark template bitmap (18 pt, 1x and 2x), matching `favicon.svg`.

pub const POINT_SIZE: f32 = 18.0;

const CORNER_RADIUS: f32 = 2.1;
const SUPERSAMPLE: u32 = 4;

fn in_rounded_square(u: f32, v: f32) -> bool {
    if !(0.0..=8.0).contains(&u) || !(0.0..=8.0).contains(&v) {
        return false;
    }
    let dx = if u < CORNER_RADIUS {
        CORNER_RADIUS - u
    } else if u > 8.0 - CORNER_RADIUS {
        u - (8.0 - CORNER_RADIUS)
    } else {
        0.0
    };
    let dy = if v < CORNER_RADIUS {
        CORNER_RADIUS - v
    } else if v > 8.0 - CORNER_RADIUS {
        v - (8.0 - CORNER_RADIUS)
    } else {
        0.0
    };
    dx * dx + dy * dy <= CORNER_RADIUS * CORNER_RADIUS
}

fn in_v_cutout(u: f32, v: f32) -> bool {
    if (1.5..3.5).contains(&v) {
        (1.0..3.0).contains(&u) || (5.0..7.0).contains(&u)
    } else if (3.5..5.5).contains(&v) {
        (2.0..6.0).contains(&u)
    } else if (5.5..6.5).contains(&v) {
        (3.0..5.0).contains(&u)
    } else {
        false
    }
}

/// Renders the V mark as straight-alpha black RGBA pixels (`size` x `size`) suitable for a macOS
/// template image (`isTemplate = true`). `size` is a multiple of 18 (18 for 1x, 36 for 2x) so the
/// 16/32 px mark aligns to whole pixels with a 1 pt margin on each side.
pub fn rgba(size: u32) -> Vec<u8> {
    let margin = (size / 18) as f32;
    let inner = (size as f32) - 2.0 * margin;
    let samples = SUPERSAMPLE * SUPERSAMPLE;
    let mut out = vec![0u8; (size * size * 4) as usize];
    for y in 0..size {
        for x in 0..size {
            let mut covered = 0u32;
            for sy in 0..SUPERSAMPLE {
                let py = y as f32 + (sy as f32 + 0.5) / SUPERSAMPLE as f32;
                let v = (py - margin) * 8.0 / inner;
                for sx in 0..SUPERSAMPLE {
                    let px = x as f32 + (sx as f32 + 0.5) / SUPERSAMPLE as f32;
                    let u = (px - margin) * 8.0 / inner;
                    if in_rounded_square(u, v) && !in_v_cutout(u, v) {
                        covered += 1;
                    }
                }
            }
            let alpha = ((covered * 255 + samples / 2) / samples) as u8;
            let at = ((y * size + x) * 4) as usize;
            out[at + 3] = alpha;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alpha(pixels: &[u8], size: u32, x: u32, y: u32) -> u8 {
        pixels[((y * size + x) * 4 + 3) as usize]
    }

    #[test]
    fn template_icon_has_clear_margin_solid_square_and_transparent_v_cutout() {
        assert_eq!(POINT_SIZE, 18.0);
        for size in [18, 36] {
            let px = rgba(size);
            assert_eq!(px.len(), (size * size * 4) as usize);
            // Outer margin and rounded corner are transparent.
            assert_eq!(alpha(&px, size, 0, 0), 0);
            assert_eq!(alpha(&px, size, size - 1, size - 1), 0);
            // Center of the V body (u=4, v=4.5) is knocked out.
            assert_eq!(alpha(&px, size, size / 2, size / 2), 0);
            // Top center between the two V arms (u=4, v=2.0) is solid.
            assert_eq!(alpha(&px, size, size / 2, size / 4), 255);
            // Bottom edge below the V tip (u=4, v=7.25) is solid.
            assert_eq!(alpha(&px, size, size / 2, size - 2 * (size / 18)), 255);
        }
    }
}
