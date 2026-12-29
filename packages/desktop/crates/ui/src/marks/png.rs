//! Headless CPU rendering of one mark onto a PNG snapshot at a given pixel scale.

use rune::render::cpu_boot::{self, Scene, Target};
use rune::{Cx, El, Env, ImageLimits, Pixels, Runtime, el, encode_png_rgba8, probe_raster, raster_rgba_contain};

use super::paint::{paint_badge, paint_shape, state_colors};
use super::{Mark, Placement};
use crate::look;
use crate::theme::Palette;

struct ExportState {
    bg: Pixels,
    logical: (f32, f32),
    mark: Mark,
    placement: Placement,
    palette: Palette,
    dark: bool,
}

fn export_view(state: &ExportState, _: &mut Cx<ExportState>) -> El {
    let (w, h) = state.logical;
    let k = look::kit(&state.palette);
    let (tone, _) = state_colors(state.mark.state, &state.palette, state.dark);
    let mut overlay = el().absolute(0.0, 0.0).size(w, h).clip_rounded(0.0);
    if let Some(shape) = paint_shape(&state.mark.shape, state.placement, tone, state.dark) {
        overlay = overlay.child(shape);
    }
    if let Some(badge) = paint_badge(
        &state.mark,
        state.placement,
        false,
        &k,
        &state.palette,
        state.dark,
        false,
        true,
        "export",
        None,
    ) {
        overlay = overlay.child(badge);
    }
    el().size(w, h)
        .child(el().absolute(0.0, 0.0).size(w, h).pixels(&state.bg))
        .child(overlay)
}

/// Draws `mark` (already in viewport points for a surface of `size_points`) onto `png`, inferring the pixel scale
/// from `png`'s pixel width and `size_points[0]`.
pub fn draw_into_viewport_png(
    png: &[u8],
    size_points: [f32; 2],
    mark: &Mark,
    palette: &Palette,
    dark: bool,
) -> Result<Vec<u8>, String> {
    if !size_points[0].is_finite() || size_points[0] <= 0.0 || !size_points[1].is_finite() || size_points[1] <= 0.0 {
        return Err(format!("invalid viewport size: {size_points:?}"));
    }
    let info = probe_raster(png, ImageLimits::new()).map_err(|err| format!("probe PNG: {err}"))?;
    let [src_w, src_h] = info.upright_size.unwrap_or(info.encoded_size);
    if src_w == 0 || src_h == 0 {
        return Err("empty PNG".into());
    }
    let scale = src_w as f32 / size_points[0];
    draw_into_png(png, mark, Placement::viewport(size_points), scale, palette, dark)
}

/// Draws `mark` onto `png` at pixel scale `scale` (pixels per logical point, e.g. `1.0` or `2.0`) and returns the
/// composited PNG bytes.
///
/// `placement` maps `mark`'s page coordinates onto the logical coordinate space `(width / scale, height / scale)` of
/// `png`, using DESIGN.md's tokens from `palette`.
pub fn draw_into_png(
    png: &[u8],
    mark: &Mark,
    placement: Placement,
    scale: f32,
    palette: &Palette,
    dark: bool,
) -> Result<Vec<u8>, String> {
    if !scale.is_finite() || scale <= 0.0 {
        return Err(format!("invalid PNG scale: {scale}"));
    }
    if !placement.scale.is_finite() || placement.scale <= 0.0 {
        return Err(format!("invalid placement scale: {}", placement.scale));
    }

    let limits = ImageLimits::new();
    let info = probe_raster(png, limits).map_err(|err| format!("probe PNG: {err}"))?;
    let [src_w, src_h] = info.upright_size.unwrap_or(info.encoded_size);
    let (pw, ph, rgba) = raster_rgba_contain(png, src_w, src_h, limits).map_err(|err| format!("decode PNG: {err}"))?;
    if pw == 0 || ph == 0 {
        return Err("empty PNG".into());
    }

    let logical_w = pw as f32 / scale;
    let logical_h = ph as f32 / scale;
    let state = ExportState {
        bg: Pixels::from_rgba(pw, ph, rgba),
        logical: (logical_w, logical_h),
        mark: mark.clone(),
        placement: Placement {
            offset: placement.offset,
            scale: placement.scale,
            viewport: [logical_w, logical_h],
        },
        palette: palette.clone(),
        dark,
    };

    let mut rt = Runtime::new(state, export_view, (logical_w, logical_h), Env::new(dark, scale));
    rt.core_mut().reduced_motion = true;
    cpu_boot::attach_text(&mut rt.core_mut().text.atlas);
    rt.frame(0.0);
    cpu_boot::fill_masks(&mut rt.core_mut().text.atlas, 1);

    let mut bgra = vec![0u8; (pw as usize) * (ph as usize) * 4];
    {
        let core = rt.core();
        let mut scene = Scene::new(&core.instances, &core.text.atlas, &core.images, (pw, ph), [0.0; 4])
            .srgb_blend(core.srgb_blend())
            .fade_stops(core.fade_stops());
        let spatial = core.spatial_nodes();
        if !spatial.is_empty() {
            scene = scene.spatial_nodes(spatial);
        }
        cpu_boot::paint(&scene, &mut Target::new(&mut bgra, pw, ph), 1)
            .map_err(|why| format!("CPU paint failed: {why:?}"))?;
    }

    let rgba_out = bgra_premul_to_rgba_straight(&bgra);
    encode_png_rgba8(pw, ph, &rgba_out).map_err(|err| format!("encode PNG: {err}"))
}

fn bgra_premul_to_rgba_straight(bgra: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; bgra.len()];
    for (&[b, g, r, a], dst) in bgra
        .as_chunks::<4>()
        .0
        .iter()
        .zip(out.as_chunks_mut::<4>().0.iter_mut())
    {
        *dst = match a {
            0 => [0, 0, 0, 0],
            255 => [r, g, b, 255],
            alpha => {
                let unpremul = |c: u8| -> u8 {
                    let num = u32::from(c) * 255 + u32::from(alpha) / 2;
                    (num / u32::from(alpha)).min(255) as u8
                };
                [unpremul(r), unpremul(g), unpremul(b), alpha]
            }
        };
    }
    out
}
