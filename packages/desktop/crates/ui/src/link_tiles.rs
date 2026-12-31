//! Inline icon tiles for Markdown links and link stills: composes rounded tiles from `packages/ui/icons/` marks and
//! fetched site favicons, rasterized and cached through Rune's `ImageCache`.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

use rune::{Color, El, Icon, Image, InlineIcon, SurfaceFit, el};
use rune_kit::Kit;
use vibest_kernel::{App, Slot};
use vibest_state::github_links::{FaviconImage, FaviconKind};

use crate::style::SPACING_1;
use crate::theme::Palette;
use crate::tile::{self, CORNER, PictureLoader};
use crate::{apps, icons, things};

const TILE_CAP: usize = 512;
const GLOBE_TILE_HEX: &str = "#64748b";
const GONE_TILE_LIGHT: &str = "#e8e8e8";
const GONE_TILE_DARK: &str = "#2c2c2c";

/// What icon tile draws in front of a link and in the foot of its still.
#[derive(Clone)]
pub enum TileSpec {
    Thing(&'static apps::Row),
    Globe,
    GoneFile,
    Favicon(FaviconImage),
}

impl std::fmt::Debug for TileSpec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Thing(row) => f.debug_tuple("Thing").field(&row.id).finish(),
            Self::Globe => f.write_str("Globe"),
            Self::GoneFile => f.write_str("GoneFile"),
            Self::Favicon(fav) => f.debug_tuple("Favicon").field(&fav.hash).finish(),
        }
    }
}

impl PartialEq for TileSpec {
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Thing(a), Self::Thing(b)) => a.id == b.id,
            (Self::Globe, Self::Globe) | (Self::GoneFile, Self::GoneFile) => true,
            (Self::Favicon(a), Self::Favicon(b)) => a == b,
            _ => false,
        }
    }
}

impl Eq for TileSpec {}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum TileKey {
    Thing(&'static str),
    Globe,
    GoneFile(u32),
    Favicon(u64),
}

type CacheKey = (TileKey, u32, bool);

/// Per-window cache of rasterized link tile images.
pub static LINK_TILES: Slot<LinkTiles> = Slot::new();

#[derive(Default)]
pub struct LinkTiles {
    images: Rc<RefCell<HashMap<CacheKey, Image>>>,
}

/// Cloneable UI-thread renderer captured by `Markdown::link_mark` so settled and streaming links rasterize lazily on
/// demand while sharing the app-wide tile cache.
#[derive(Clone)]
pub struct TileRenderer {
    loader: Option<PictureLoader>,
    images: Rc<RefCell<HashMap<CacheKey, Image>>>,
}

pub fn renderer(app: &App) -> TileRenderer {
    TileRenderer {
        loader: tile::loader(app),
        images: app[&LINK_TILES].images.clone(),
    }
}

impl TileRenderer {
    /// Builds a Rune [`InlineIcon`] for `spec` at `size` points (`SIZE_TILE_SM` in prose, `SIZE_ICON_SM` in captions).
    pub fn inline_icon(&self, spec: &TileSpec, size: f32, dark: bool, muted_fg: Color) -> Option<InlineIcon> {
        let (image, is_raw_ico) = self.resolve_image(spec, size, dark, muted_fg)?;
        let mut icon = InlineIcon::image(image.pixels().clone()).size(size).gap(SPACING_1);
        if is_raw_ico {
            icon = icon.radius(size * CORNER);
        }
        Some(icon)
    }

    fn resolve_image(&self, spec: &TileSpec, size: f32, dark: bool, muted_fg: Color) -> Option<(Image, bool)> {
        let is_raw_ico = matches!(spec, TileSpec::Favicon(fav) if fav.kind == FaviconKind::Ico);
        let image = self.cached_image(spec, size, dark, muted_fg)?;
        if matches!(spec, TileSpec::Favicon(_)) && image.error().is_some() {
            let fallback = self.cached_image(&TileSpec::Globe, size, dark, muted_fg)?;
            return Some((fallback, false));
        }
        Some((image, is_raw_ico))
    }

    fn cached_image(&self, spec: &TileSpec, size: f32, dark: bool, muted_fg: Color) -> Option<Image> {
        let loader = self.loader.as_ref()?;
        let tile_key = match spec {
            TileSpec::Thing(row) => TileKey::Thing(row.id),
            TileSpec::Globe => TileKey::Globe,
            TileSpec::GoneFile => TileKey::GoneFile(color_rgb_u24(muted_fg)),
            TileSpec::Favicon(fav) => TileKey::Favicon(fav.hash),
        };
        let key = (tile_key, size.to_bits(), dark);
        if let Some(image) = self.images.borrow().get(&key) {
            return Some(image.clone());
        }
        let image = match spec {
            TileSpec::Thing(row) => {
                let fill = rune::hex(row.card_hex()).unwrap_or(Color::BLACK);
                let svg = svg_for_glyph_tile(fill, row.ink_hex(), row.glyph(), row.is_full(), size, dark, true);
                loader.svg(Arc::from(svg.into_bytes()), size)
            }
            TileSpec::Globe => {
                let fill = rune::hex(GLOBE_TILE_HEX).unwrap_or(Color::BLACK);
                let svg = svg_for_glyph_tile(fill, "#ffffff", &icons::GLOBE, false, size, dark, true);
                loader.svg(Arc::from(svg.into_bytes()), size)
            }
            TileSpec::GoneFile => {
                let fill_hex = if dark { GONE_TILE_DARK } else { GONE_TILE_LIGHT };
                let fill = rune::hex(fill_hex).unwrap_or(Color::BLACK);
                let ink = color_hex(muted_fg);
                let svg = svg_for_glyph_tile(fill, &ink, things::FILE.glyph(), false, size, dark, false);
                loader.svg(Arc::from(svg.into_bytes()), size)
            }
            TileSpec::Favicon(fav) => match svg_for_favicon(fav, size, dark) {
                Some(svg) => loader.svg(Arc::from(svg.into_bytes()), size),
                None => loader.scaled(fav.bytes.clone(), size),
            },
        };
        let mut cache = self.images.borrow_mut();
        if cache.len() >= TILE_CAP {
            cache.clear();
        }
        cache.insert(key, image.clone());
        Some(image)
    }
}

/// Draws `spec` as a standalone `size × size` element (for the footer of a hover still).
pub fn tile_el(app: &App, spec: &TileSpec, size: f32, k: &Kit) -> El {
    if let TileSpec::Thing(row) = spec {
        return apps::mark(row, size, k);
    }
    let muted_fg = k.ext::<Palette>().muted_foreground;
    let Some((image, is_raw_ico)) = renderer(app).resolve_image(spec, size, k.dark, muted_fg) else {
        return el().size(size, size).shrink_by(0.0).a11y_hidden();
    };
    let tile = el()
        .size(size, size)
        .shrink_by(0.0)
        .a11y_hidden()
        .pixels_fit(image.pixels(), SurfaceFit::Fit);
    if is_raw_ico { tile.radius(size * CORNER) } else { tile }
}

fn svg_for_glyph_tile(
    fill: Color,
    ink_hex: &str,
    glyph: &Icon,
    full: bool,
    size_pt: f32,
    dark: bool,
    gradient: bool,
) -> String {
    let top_hex = if gradient {
        color_hex(fill.mix(Color::WHITE, 0.14))
    } else {
        color_hex(fill)
    };
    let bot_hex = color_hex(fill);
    let glyph_doc = icon_document(glyph);
    let glyph_b64 = encode_base64(glyph_doc.as_bytes());
    let (gx, gy, gw, gh) = if full { (0, 0, 100, 100) } else { (20, 20, 60, 60) };
    let scale = 100.0 / size_pt.max(1.0);
    let stroke_w = 0.5 * scale;
    let half = stroke_w * 0.5;
    let inner = 100.0 - stroke_w;
    let rx = (28.0 - half).max(0.0);
    let border = if gradient {
        if dark {
            "rgba(255,255,255,0.20)"
        } else {
            "rgba(0,0,0,0.15)"
        }
    } else if dark {
        "rgba(255,255,255,0.12)"
    } else {
        "rgba(0,0,0,0.08)"
    };
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="{top_hex}"/><stop offset="100%" stop-color="{bot_hex}"/></linearGradient><clipPath id="c"><rect x="0" y="0" width="100" height="100" rx="28" ry="28"/></clipPath><mask id="m" mask-type="alpha" maskUnits="userSpaceOnUse" x="{gx}" y="{gy}" width="{gw}" height="{gh}"><image x="{gx}" y="{gy}" width="{gw}" height="{gh}" href="data:image/svg+xml;base64,{glyph_b64}"/></mask></defs><g clip-path="url(#c)"><rect x="0" y="0" width="100" height="100" fill="url(#bg)"/><rect x="{gx}" y="{gy}" width="{gw}" height="{gh}" fill="{ink_hex}" mask="url(#m)"/></g><rect x="{half:.2}" y="{half:.2}" width="{inner:.2}" height="{inner:.2}" rx="{rx:.2}" ry="{rx:.2}" fill="none" stroke="{border}" stroke-width="{stroke_w:.2}"/></svg>"##
    )
}

fn svg_for_favicon(fav: &FaviconImage, size_pt: f32, dark: bool) -> Option<String> {
    if fav.kind == FaviconKind::Ico {
        return None;
    }
    let mime = fav.kind.mime();
    let b64 = encode_base64(&fav.bytes);
    let scale = 100.0 / size_pt.max(1.0);
    if fav.opaque {
        let stroke_w = 0.5 * scale;
        let half = stroke_w * 0.5;
        let inner = 100.0 - stroke_w;
        let rx = (28.0 - half).max(0.0);
        let ring = if dark {
            format!(
                r##"<rect x="{half:.2}" y="{half:.2}" width="{inner:.2}" height="{inner:.2}" rx="{rx:.2}" ry="{rx:.2}" fill="none" stroke="rgba(255,255,255,0.20)" stroke-width="{stroke_w:.2}"/>"##
            )
        } else {
            String::new()
        };
        Some(format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><defs><clipPath id="c"><rect x="0" y="0" width="100" height="100" rx="28" ry="28"/></clipPath></defs><g clip-path="url(#c)"><image x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid slice" href="data:{mime};base64,{b64}"/></g>{ring}</svg>"##
        ))
    } else {
        let stroke_w = 1.0 * scale;
        let half = stroke_w * 0.5;
        let inner = 100.0 - stroke_w;
        let rx = (28.0 - half).max(0.0);
        Some(format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><defs><clipPath id="c"><rect x="0" y="0" width="100" height="100" rx="28" ry="28"/></clipPath></defs><g clip-path="url(#c)"><rect x="0" y="0" width="100" height="100" fill="#ffffff"/><image x="11" y="11" width="78" height="78" preserveAspectRatio="xMidYMid meet" href="data:{mime};base64,{b64}"/></g><rect x="{half:.2}" y="{half:.2}" width="{inner:.2}" height="{inner:.2}" rx="{rx:.2}" ry="{rx:.2}" fill="none" stroke="rgba(0,0,0,0.12)" stroke-width="{stroke_w:.2}"/></svg>"##
        ))
    }
}

fn icon_document(glyph: &Icon) -> String {
    if glyph.view > 0.0 {
        format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {v} {v}">{}</svg>"#,
            glyph.body,
            v = glyph.view
        )
    } else {
        glyph.body.to_owned()
    }
}

fn linear_to_srgb_u8(c: f32) -> u8 {
    let c = c.clamp(0.0, 1.0);
    let s = if c <= 0.003_130_8 {
        12.92 * c
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    };
    (s * 255.0).round().clamp(0.0, 255.0) as u8
}

fn color_rgb_u24(c: Color) -> u32 {
    let r = u32::from(linear_to_srgb_u8(c.r));
    let g = u32::from(linear_to_srgb_u8(c.g));
    let b = u32::from(linear_to_srgb_u8(c.b));
    (r << 16) | (g << 8) | b
}

fn color_hex(c: Color) -> String {
    let r = linear_to_srgb_u8(c.r);
    let g = linear_to_srgb_u8(c.g);
    let b = linear_to_srgb_u8(c.b);
    format!("#{r:02x}{g:02x}{b:02x}")
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(chunk.get(1).copied().unwrap_or(0));
        let b2 = u32::from(chunk.get(2).copied().unwrap_or(0));
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn composes_tile_svgs_for_things_globe_gone_file_and_favicons() {
        let claude = svg_for_glyph_tile(
            rune::hex(things::CLAUDE.card_hex()).unwrap(),
            things::CLAUDE.ink_hex(),
            things::CLAUDE.glyph(),
            things::CLAUDE.is_full(),
            18.0,
            false,
            true,
        );
        assert!(claude.contains(r##"mask-type="alpha""##));
        assert!(claude.contains(r##"width="60" height="60""##));
        assert!(claude.contains(r##"fill="#ffffff""##));

        let ts = svg_for_glyph_tile(
            rune::hex(things::TYPESCRIPT.card_hex()).unwrap(),
            things::TYPESCRIPT.ink_hex(),
            things::TYPESCRIPT.glyph(),
            things::TYPESCRIPT.is_full(),
            18.0,
            true,
            true,
        );
        assert!(ts.contains(r##"width="100" height="100" fill="#3178c6""##));

        let transparent_fav = FaviconImage {
            kind: FaviconKind::Svg,
            bytes: Arc::from(b"<svg viewBox=\"0 0 16 16\"/>".as_slice()),
            opaque: false,
            hash: 1,
        };
        let fav_svg = svg_for_favicon(&transparent_fav, 18.0, false).expect("svg favicon");
        assert!(fav_svg.contains(r##"fill="#ffffff""##));
        assert!(fav_svg.contains(r##"x="11" y="11" width="78" height="78""##));

        let opaque_fav = FaviconImage {
            kind: FaviconKind::Png,
            bytes: Arc::from(b"png".as_slice()),
            opaque: true,
            hash: 2,
        };
        let opaque_svg = svg_for_favicon(&opaque_fav, 18.0, true).expect("opaque favicon");
        assert!(!opaque_svg.contains(r##"fill="#ffffff""##));
        assert!(opaque_svg.contains("xMidYMid slice"));

        let ico_fav = FaviconImage {
            kind: FaviconKind::Ico,
            bytes: Arc::from(b"ico".as_slice()),
            opaque: false,
            hash: 3,
        };
        assert!(svg_for_favicon(&ico_fav, 18.0, false).is_none());
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }
}
