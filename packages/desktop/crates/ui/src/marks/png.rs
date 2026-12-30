//! Headless CPU rendering of one part's active outline and corner number badge onto a PNG snapshot at a given pixel
//! scale.

use rune::render::cpu_boot::{self, Scene, Target};
use rune::text::TextSystem;
use rune::{
    Cx, El, Env, ImageLimits, Pixels, RendererKind, Runtime, el, encode_png_rgba8, probe_raster, raster_rgba_contain,
};

use super::paint::{paint_badge, paint_outline, paint_shape};
use super::{Mark, MarkShape, Placement};
use crate::theme::Palette;

pub(super) const GEIST_MEDIUM: &[u8] = include_bytes!("../../../../apps/desktop/assets/fonts/Geist-Medium.ttf");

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
    let mut overlay = el().absolute(0.0, 0.0).size(w, h).clip_rounded(0.0);
    let shape_el = match state.mark.shape {
        MarkShape::Point => paint_outline(
            state.mark.rect,
            state.placement,
            true,
            false,
            &state.palette,
            state.dark,
        ),
        _ => paint_shape(
            &state.mark.shape,
            state.placement,
            true,
            false,
            &state.palette,
            state.dark,
        ),
    };
    if let Some(shape_el) = shape_el {
        overlay = overlay.child(shape_el);
    }
    let mut occupied = Vec::new();
    if let Some((badge, _)) = paint_badge(
        &state.mark,
        state.placement,
        &mut occupied,
        &state.palette,
        state.dark,
        false,
        "export",
        None,
        None,
    ) {
        overlay = overlay.child(badge);
    }
    el().size(w, h)
        .child(el().absolute(0.0, 0.0).size(w, h).pixels(&state.bg))
        .child(overlay)
}

/// Draws `mark`'s active outline and corner number badge (already in viewport points for a surface of `size_points`)
/// onto `png`, inferring the pixel scale from `png`'s pixel width and `size_points[0]`.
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

/// Draws `mark`'s active outline and corner number badge onto `png` at pixel scale `scale` (pixels per logical point)
/// and returns the composited PNG bytes.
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

    let mut rt = Runtime::with_text(
        state,
        export_view,
        (logical_w, logical_h),
        Env::new(dark, scale),
        TextSystem::new(&[GEIST_MEDIUM], ("Geist", "Geist")),
    );
    rt.core_mut().reduced_motion = true;
    rt.core_mut().set_renderer_kind(RendererKind::Cpu);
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
