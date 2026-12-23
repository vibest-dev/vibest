//! App icons: a table of glyphs and colours, and the card each is drawn on.
//!
//! A finished picture is one SVG text, drawn once at the screen's scale by GPUI's own SVG renderer and kept. `img` on
//! SVG bytes would not do: it always draws at twice the SVG's size, which a 1x screen then shows blurred.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use gpui_kit::component::{Theme, h_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Animation, AnimationExt as _, App, DevicePixels, Div, Global, Hsla, IntoElement, ParentElement, RenderImage,
    RenderOnce, Rgba, Styled, SvgSize, Window, div, img, px, size,
};

use crate::style::{color, palette};

/// A colour or gradient, its colours in SVG's notation.
pub enum Paint {
    Flat(&'static str),
    /// Degrees clockwise from top to bottom, and stops from 0 to 1.
    Linear(f32, &'static [(f32, &'static str)]),
    /// Stops from the centre (0) to the middle of each edge (1).
    Radial(&'static [(f32, &'static str)]),
}

impl Paint {
    /// The definition the paint needs under `id`, and the value for `fill`.
    fn svg(&self, id: &str) -> (String, String) {
        let stops = |stops: &[(f32, &str)]| -> String {
            stops
                .iter()
                .map(|(at, color)| format!(r#"<stop offset="{at}" stop-color="{color}"/>"#))
                .collect()
        };
        let gradient = match self {
            Paint::Flat(color) => return (String::new(), color.to_string()),
            Paint::Linear(angle, list) => format!(
                r#"<linearGradient id="{id}" x1=".5" y1="0" x2=".5" y2="1" gradientTransform="rotate({angle} .5 .5)">{}</linearGradient>"#,
                stops(list)
            ),
            Paint::Radial(list) => format!(r#"<radialGradient id="{id}">{}</radialGradient>"#, stops(list)),
        };
        (gradient, format!("url(#{id})"))
    }
}

/// An app: its glyph (an SVG of one shape, whose own colours do not count) and how its card is painted.
pub struct Row {
    pub id: &'static str,
    pub name: &'static str,
    /// The commands that mean this app, besides its id.
    pub commands: &'static [&'static str],
    pub glyph: &'static [u8],
    pub card: Paint,
    pub ink: Paint,
    /// A patch behind the glyph, for one that needs its own ground.
    pub backing: Option<&'static str>,
}

const fn row(
    id: &'static str,
    name: &'static str,
    commands: &'static [&'static str],
    glyph: &'static [u8],
    card: &'static str,
    ink: &'static str,
) -> Row {
    Row {
        id,
        name,
        commands,
        glyph,
        card: Paint::Flat(card),
        ink: Paint::Flat(ink),
        backing: None,
    }
}

macro_rules! glyph {
    ($file:literal) => {
        include_bytes!(concat!("../assets/harness/", $file, ".svg"))
    };
}

/// The harnesses and the shell, in the colours of the herdr-app layout (tool-tile.ts FILLS and GLYPHS).
#[rustfmt::skip]
pub static ROWS: [Row; 16] = [
    row("claude", "Claude Code", &[], glyph!("claude"), "#d97757", "#ffffff"),
    row("codex", "Codex", &[], glyph!("codex"), "#000000", "#ffffff"),
    row("grok", "Grok Build", &[], glyph!("grok"), "#000000", "#ffffff"),
    row("pi", "Pi", &[], glyph!("pi"), "#000000", "#ffffff"),
    row("opencode", "OpenCode", &[], glyph!("opencode"), "#000000", "#ffffff"),
    row("antigravity", "Antigravity", &["agy"], glyph!("antigravity"), "#3186ff", "#ffffff"),
    row("gemini", "Gemini CLI", &[], glyph!("gemini"), "#4893fc", "#ffffff"),
    row("amp", "Amp", &[], glyph!("amp"), "#f34e3f", "#ffffff"),
    row("goose", "Goose", &[], glyph!("goose"), "#000000", "#ffffff"),
    row("kimi", "Kimi", &[], glyph!("kimi"), "#1783ff", "#ffffff"),
    row("copilot", "Copilot", &[], glyph!("copilot"), "#000000", "#ffffff"),
    row("cursor", "Cursor", &[], glyph!("cursor"), "#000000", "#ffffff"),
    row("kiro", "Kiro", &[], glyph!("kiro"), "#9046ff", "#ffffff"),
    row("qoder", "Qoder", &[], glyph!("qoder"), "#000000", "#ffffff"),
    row("crush", "Crush", &[], glyph!("crush"), "#ff388b", "#ffffff"),
    row("shell", "Shell", &[], glyph!("shell"), "#1f1f1f", "#4ade80"),
];

/// What an app without a row draws.
pub static PLACEHOLDER: Row = row("agent", "Agent", &[], glyph!("agent"), "#64748b", "#ffffff");

pub fn row_of(app: &str) -> &'static Row {
    ROWS.iter()
        .find(|row| row.id == app || row.commands.contains(&app))
        .unwrap_or(&PLACEHOLDER)
}

/// How cards look in one appearance. Lengths are in points where they say so, else in sizes of the card; strengths go
/// from 0 to 1.
struct Look {
    /// The light from above, centred on the card's top edge: width, height, strength.
    light: (f32, f32, f32),
    /// A white disc in soft light, centred on the card's top edge: diameter, strength.
    highlight: (f32, f32),
    /// The white line along the inside of the edge, 1 point wide.
    border: f32,
    /// The shadow inside the edge: colour, strength, and blur in points.
    inner: (&'static str, f32, f32),
    /// The black shadow below the card: strength, and radius and drop in points.
    shadow: (f32, f32, f32),
    /// The radius of a second, tighter shadow, in radii of the first.
    contact: f32,
    /// The black line around the outside: strength, and width in points.
    rim: (f32, f32),
}

const LIGHT: Look = Look {
    light: (3.0, 2.5, 0.30),
    highlight: (2.0, 0.5),
    border: 0.05,
    inner: ("#000000", 0.10, 1.0),
    shadow: (0.05, 2.0, 1.0),
    contact: 0.75,
    rim: (0.15, 0.75),
};
const DARK: Look = Look {
    light: (2.8, 2.2, 0.22),
    highlight: (2.0, 0.0),
    border: 0.10,
    inner: ("#ffffff", 0.10, 1.0),
    shadow: (0.16, 2.0, 1.0),
    contact: 0.35,
    rim: (0.40, 0.5),
};

/// A card's corner radius, in sizes of the card.
pub const RADIUS: f32 = 0.30;
/// A glyph's size, in sizes of the card.
const GLYPH: f32 = 0.6;
/// Points a picture has around its card, for the shadow and the rim.
pub const ROOM: f32 = 4.;

/// What a card shows: an app, or a plain colour under content of the caller's.
#[derive(Clone, Copy)]
pub enum Face {
    App(&'static Row),
    Plain(Hsla),
}

/// The card as SVG, in points, with ROOM around it.
fn svg(face: Face, size: f32, scale: f32, dark: bool) -> String {
    let look = if dark { &DARK } else { &LIGHT };
    let (card_def, card) = match face {
        Face::App(row) => row.card.svg("card"),
        Face::Plain(color) => (String::new(), format!("#{:08x}", u32::from(Rgba::from(color)))),
    };
    let all = size + 2. * ROOM;
    let middle = all / 2.;
    let radius = size * RADIUS;
    let edge = format!(r#"x="{ROOM}" y="{ROOM}" width="{size}" height="{size}" rx="{radius}""#);
    let blur = |id: &str, radius: f32| {
        format!(
            r#"<filter id="{id}" filterUnits="userSpaceOnUse" x="0" y="0" width="{all}" height="{all}"><feGaussianBlur stdDeviation="{}"/></filter>"#,
            radius / 2.
        )
    };
    let (light_width, light_height, light) = look.light;
    let (highlight_size, highlight) = look.highlight;
    let (inner_color, inner, inner_blur) = look.inner;
    let (shadow, shadow_blur, drop) = look.shadow;
    let (rim, rim_width) = look.rim;
    let glyph = match face {
        Face::App(row) => glyph(row, size, scale),
        Face::Plain(_) => String::new(),
    };
    format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" width="{all}" height="{all}"><defs>{card_def}{outer_blur}{contact_blur}{inner_blur}<radialGradient id="light"><stop offset="0" stop-color="#ffffff" stop-opacity="{light}"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient><radialGradient id="highlight"><stop offset="0" stop-color="#ffffff" stop-opacity="{highlight}"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient><clipPath id="inside"><rect {edge}/></clipPath></defs>
<g transform="translate(0 {drop})" fill="#000000" fill-opacity="{shadow}"><rect {edge} filter="url(#outer)"/><rect {edge} filter="url(#contact)"/></g>
<rect {edge} fill="none" stroke="#000000" stroke-opacity="{rim}" stroke-width="{rim_line}"/>
<g clip-path="url(#inside)"><rect {edge} fill="{card}"/>
<ellipse cx="{middle}" cy="{ROOM}" rx="{light_x}" ry="{light_y}" fill="url(#light)"/>
<circle cx="{middle}" cy="{ROOM}" r="{highlight_radius}" fill="url(#highlight)" style="mix-blend-mode:soft-light"/>
<rect {edge} fill="none" stroke="{inner_color}" stroke-opacity="{inner}" stroke-width="2" filter="url(#inner)"/>
<rect {edge} fill="none" stroke="#ffffff" stroke-opacity="{border}" stroke-width="2"/></g>
{glyph}</svg>"##,
        outer_blur = blur("outer", shadow_blur),
        contact_blur = blur("contact", shadow_blur * look.contact),
        inner_blur = blur("inner", inner_blur),
        light_x = light_width * size / 2.,
        light_y = light_height * size / 2.,
        highlight_radius = highlight_size * size / 2.,
        rim_line = rim_width * 2.,
        border = look.border,
    )
}

/// The glyph in its paint, in the middle of the card. The glyph file is only a mask, so its own colours do not count.
fn glyph(row: &Row, size: f32, scale: f32) -> String {
    // On whole device pixels, for the edges of straight glyphs.
    let inset = (size * (1. - GLYPH) / 2. * scale).round() / scale;
    let at = ROOM + inset;
    let size = size - 2. * inset;
    let place = format!(r#"x="{at}" y="{at}" width="{size}" height="{size}""#);
    let (def, ink) = row.ink.svg("ink");
    let file: String = row.glyph.iter().map(|byte| format!("%{byte:02x}")).collect();
    let backing = row
        .backing
        .map(|fill| format!(r#"<rect {place} rx="{}" fill="{fill}"/>"#, size * RADIUS))
        .unwrap_or_default();
    format!(
        r#"<defs>{def}<mask id="glyph" mask-type="alpha"><image {place} href="data:image/svg+xml,{file}"/></mask></defs>{backing}<rect {place} fill="{ink}" mask="url(#glyph)"/>"#
    )
}

/// The pictures drawn so far. Nothing is dropped: they are as many as the apps and project colours on screen.
#[derive(Default)]
struct Pictures(HashMap<Key, Arc<RenderImage>>);
/// Id, colour of a plain card, size, scale, dark.
type Key = (&'static str, Hsla, u32, u32, bool);

impl Global for Pictures {}

/// A card of `size` points as a picture with ROOM around it, drawn the first time it is asked for.
pub fn picture(face: Face, points: f32, scale: f32, dark: bool, cx: &mut App) -> Arc<RenderImage> {
    let (id, fill) = match face {
        Face::App(row) => (row.id, Hsla::default()),
        Face::Plain(fill) => ("", fill),
    };
    let key = (id, fill, points.to_bits(), scale.to_bits(), dark);
    if let Some(done) = cx.try_global::<Pictures>().and_then(|pictures| pictures.0.get(&key)) {
        return done.clone();
    }
    let renderer = cx.svg_renderer();
    let side = DevicePixels(((points + 2. * ROOM) * scale).round() as i32);
    let picture = renderer
        .parse_svg(svg(face, points, scale, dark).as_bytes())
        .and_then(|svg| renderer.render_parsed(&svg, SvgSize::ExactSize(size(side, side))))
        .expect("a card is valid SVG");
    cx.default_global::<Pictures>().0.insert(key, picture.clone());
    picture
}

/// A card in the appearance and at the scale of its window, under the children it gets. `grow` stretches its picture.
pub fn card(face: Face, size: f32, grow: f32) -> Div {
    let side = (size + 2. * ROOM) * grow;
    let inset = (size - side) / 2.;
    let picture = move |window: &mut Window, cx: &mut App| {
        let dark = Theme::global(cx).is_dark();
        Some(Ok(picture(face, size, window.scale_factor(), dark, cx)))
    };
    h_flex()
        .relative()
        .flex_none()
        .size(px(size))
        .items_center()
        .justify_center()
        .child(img(picture).absolute().top(px(inset)).left(px(inset)).size(px(side)))
}

/// A state's dot on the corner of a card, in a ring of the colour around the card.
pub fn badge(state: Hsla, ring: Hsla) -> Div {
    div()
        .absolute()
        .right(px(-3.))
        .bottom(px(-3.))
        .size(px(10.))
        .rounded_full()
        .bg(state)
        .border_2()
        .border_color(ring)
}

const BOUNCE: Duration = Duration::from_millis(700);
/// How high a bounce goes and how much the card grows in it, in sizes of the card.
const JUMP: f32 = 0.5;
const GROW: f32 = 0.05;

/// How high a bounce is at `at` of its time: one hop, and a quarter of it again.
pub fn hop(at: f32) -> f32 {
    let arc = |at: f32| 4. * at * (1. - at);
    match at < 2. / 3. {
        true => arc(at * 1.5),
        false => arc(at * 3. - 2.) / 4.,
    }
}

/// An app's card with the badge of its state. It bounces once when the badge turns to the colour of what waits for the
/// person; with reduced motion GPUI goes straight to the end, where the card stands still.
#[derive(IntoElement)]
pub struct Tile {
    pub app: &'static Row,
    pub size: f32,
    pub badge: Option<Hsla>,
    pub ring: Hsla,
}

impl RenderOnce for Tile {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let Tile {
            app,
            size,
            badge: state,
            ring,
        } = self;
        let waits = state == Some(color(palette(cx).blocked));
        let bounces =
            window
                .use_keyed_state("bounces", cx, |_, _| (waits, 0_usize))
                .update(cx, |(waited, bounces), _| {
                    *bounces += usize::from(waits && !*waited);
                    *waited = waits;
                    *bounces
                });
        let draw = move |tile: Div, at: f32| {
            tile.top(px(-JUMP * size * hop(at)))
                .child(card(Face::App(app), size, 1. + GROW * hop(at)))
                .when_some(state, |tile, state| tile.child(badge(state, ring)))
        };
        let tile = div().relative().flex_none().size(px(size));
        match bounces {
            0 => draw(tile, 1.).into_any_element(),
            _ => tile
                .with_animation(("bounce", bounces), Animation::new(BOUNCE), draw)
                .into_any_element(),
        }
    }
}
