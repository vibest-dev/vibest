//! Native Rune icon tiles drawn ahead of Markdown links and in the footer of hover stills, using marks from
//! `packages/ui/icons/` (`apps::mark`, `tile::card`, `icons::GLOBE`, `icons::FILE`) and decoded site favicons.

use rune::{Color, El, Icon, Image, SurfaceFit, el, icon, row};
use rune_kit::Kit;

use crate::style::BORDER_LINE;
use crate::theme::Palette;
use crate::tile::{self, CORNER};
use crate::{apps, icons, things};

const NEUTRAL_TILE_HEX: &str = "#64748b";
const GONE_TILE_LIGHT: &str = "#e8e8e8";
const GONE_TILE_DARK: &str = "#2c2c2c";

/// What icon tile draws in front of a link and in the footer of its hover still.
#[derive(Clone)]
pub enum TileSpec {
    Thing(&'static apps::Row),
    Globe,
    PullUnknown,
    GitHubIssueUnknown,
    GoneFile,
    Favicon { image: Image, opaque: bool },
}

impl TileSpec {
    /// Stable identifier for tests and debug inspection.
    pub fn kind_id(&self) -> &'static str {
        match self {
            Self::Thing(row) => row.id,
            Self::Globe => "globe",
            Self::PullUnknown => "pull-request-unknown",
            Self::GitHubIssueUnknown => "github-issue-unknown",
            Self::GoneFile => "gone-file",
            Self::Favicon { .. } => "favicon",
        }
    }
}

fn neutral_tile(glyph: &'static Icon, size: f32, k: &Kit) -> El {
    let base = tile::card(rune::hex(NEUTRAL_TILE_HEX).unwrap_or(Color::BLACK), size)
        .a11y_hidden()
        .child(icon(glyph, size * 0.6).icon_one_color().color(Color::WHITE));
    if k.dark {
        base.border(0.5, Color::WHITE.alpha(0.2))
    } else {
        base
    }
}

/// Draws `spec` as a fixed `size × size` rounded tile element (shared by inline Markdown links and hover stills).
pub fn tile_el(spec: &TileSpec, size: f32, k: &Kit) -> El {
    match spec {
        TileSpec::Thing(row) => apps::mark(row, size, k),
        TileSpec::Globe => neutral_tile(&icons::GLOBE, size, k),
        TileSpec::PullUnknown => neutral_tile(things::PULL_REQUEST_OPEN.glyph(), size, k),
        TileSpec::GitHubIssueUnknown => neutral_tile(things::GITHUB_ISSUE_OPEN.glyph(), size, k),
        TileSpec::GoneFile => {
            let p = k.ext::<Palette>();
            let fill = rune::hex(if k.dark { GONE_TILE_DARK } else { GONE_TILE_LIGHT }).unwrap_or(Color::BLACK);
            let border = if k.dark {
                Color::WHITE.alpha(0.12)
            } else {
                Color::BLACK.alpha(0.08)
            };
            row()
                .size(size, size)
                .shrink_by(0.0)
                .center()
                .radius(size * CORNER)
                .fill(fill)
                .border(0.5, border)
                .a11y_hidden()
                .child(icon(&icons::FILE, size * 0.6).color(p.muted_foreground))
        }
        TileSpec::Favicon { image, opaque } => {
            if !image.is_ready() || image.error().is_some() {
                return tile_el(&TileSpec::Globe, size, k);
            }
            if *opaque {
                let base = el()
                    .size(size, size)
                    .shrink_by(0.0)
                    .radius(size * CORNER)
                    .a11y_hidden()
                    .pixels_fit(image.pixels(), SurfaceFit::Fit);
                if k.dark {
                    base.border(0.5, Color::WHITE.alpha(0.2))
                } else {
                    base
                }
            } else {
                let room = (size * 0.78).round();
                row()
                    .size(size, size)
                    .shrink_by(0.0)
                    .center()
                    .radius(size * CORNER)
                    .fill(Color::WHITE)
                    .border(BORDER_LINE, Color::BLACK.alpha(0.12))
                    .a11y_hidden()
                    .child(el().size(room, room).pixels_fit(image.pixels(), SurfaceFit::Fit))
            }
        }
    }
}
