//! From the present client, apps/vibest-desktop/crates/app/src/icons.rs and icons/stack.rs at 03220b032; changed: Rune
//! draws the card, in one colour that is lighter at its top, and moves the cards of a stack from place to place.
//!
//! App icons: a table of glyphs and colours, and the card each is drawn on. `programs` finds the row of what a terminal
//! runs.

use rune::{Beat, Color, Easing, El, Icon, LoopSpec, Sequence, el, icon};
use rune_kit::Kit;

use crate::motion::{self, SLOW, fade};
use crate::tile::card;

mod programs;

pub use programs::{PROGRAMS, program};

/// An app: its glyph, an SVG of one shape whose own colours do not count, and the colours of its card and its glyph.
pub struct Row {
    pub id: &'static str,
    pub name: &'static str,
    /// The commands that mean this app, besides its id. One with a slash is the end of its script's path.
    pub commands: &'static [&'static str],
    glyph: Icon,
    card: &'static str,
    ink: &'static str,
}

const fn row(
    id: &'static str,
    name: &'static str,
    commands: &'static [&'static str],
    glyph: Icon,
    card: &'static str,
    ink: &'static str,
) -> Row {
    Row {
        id,
        name,
        commands,
        glyph,
        card,
        ink,
    }
}

macro_rules! glyph {
    ($file:literal) => {
        Icon::svg(
            concat!("harness/", $file),
            include_str!(concat!("../assets/apps/harness/", $file, ".svg")),
        )
    };
}

/// The harnesses and the shell.
#[rustfmt::skip]
pub static ROWS: [Row; 16] = [
    row("claude", "Claude Code", &["claude-code", "claude-code/cli.js"], glyph!("claude"), "#d97757", "#ffffff"),
    row("codex", "Codex", &[], glyph!("codex"), "#000000", "#ffffff"),
    row("grok", "Grok Build", &["grok-build"], glyph!("grok"), "#000000", "#ffffff"),
    row("pi", "Pi", &["pi-coding-agent/dist/cli.js"], glyph!("pi"), "#000000", "#ffffff"),
    row("opencode", "OpenCode", &[], glyph!("opencode"), "#000000", "#ffffff"),
    row("antigravity", "Antigravity", &["agy"], glyph!("antigravity"), "#3186ff", "#ffffff"),
    row("gemini", "Gemini CLI", &[], glyph!("gemini"), "#4893fc", "#ffffff"),
    row("amp", "Amp", &[], glyph!("amp"), "#f34e3f", "#ffffff"),
    row("goose", "Goose", &[], glyph!("goose"), "#000000", "#ffffff"),
    row("kimi", "Kimi", &["kimi-code", "kimicodecli"], glyph!("kimi"), "#1783ff", "#ffffff"),
    row("copilot", "Copilot", &["github-copilot"], glyph!("copilot"), "#000000", "#ffffff"),
    row("cursor", "Cursor", &["agent", "cursor-agent"], glyph!("cursor"), "#000000", "#ffffff"),
    row("kiro", "Kiro", &["kiro-cli"], glyph!("kiro"), "#9046ff", "#ffffff"),
    row("qoder", "Qoder", &["qodercli"], glyph!("qoder"), "#000000", "#ffffff"),
    row("crush", "Crush", &[], glyph!("crush"), "#ff388b", "#ffffff"),
    row("shell", "Shell", programs::SHELLS, glyph!("shell"), "#1f1f1f", "#4ade80"),
];

/// What an app without a row draws.
pub static PLACEHOLDER: Row = row("agent", "Agent", &[], glyph!("agent"), "#64748b", "#ffffff");

/// The row with this id or command.
fn find(name: &str) -> Option<&'static Row> {
    let mut rows = ROWS.iter().chain(&PROGRAMS);
    rows.find(|row| {
        let mut names = std::iter::once(&row.id).chain(row.commands);
        names.any(|known| known.eq_ignore_ascii_case(name))
    })
}

pub fn row_of(app: &str) -> &'static Row {
    find(app).unwrap_or(&PLACEHOLDER)
}

/// A harness's name.
pub fn harness_label(harness: &str) -> &str {
    match find(harness) {
        Some(row) => row.name,
        None => harness,
    }
}

/// The longer side of a glyph, in sizes of the card.
const GLYPH: f32 = 0.6;

/// Just the colour can be seen behind the first icon in the sidebar.
pub fn back(app: &Row, size: f32) -> El {
    card(rune::hex(app.card).unwrap_or(Color::BLACK), size)
}

fn app_card(app: &'static Row, size: f32, k: &Kit) -> El {
    let glyph = icon(&app.glyph, size * GLYPH)
        .icon_one_color()
        .color(rune::hex(app.ink).unwrap_or(Color::BLACK));
    let card = back(app, size).child(glyph);
    match k.dark {
        // A black card has an edge there too.
        true => card.border(0.5, Color::WHITE.alpha(0.2)),
        false => card,
    }
}

/// Each further card of a stack is this much of the one before it, is turned by this many degrees more, and looks out
/// this much further on the right, in sizes of the front one.
const BEHIND: f32 = 0.85;
const TURN: f32 = 5.0;
const SHIFT: f32 = 0.2;
/// The cards a stack shows. What is behind them would be a line.
const DEEPEST: usize = 3;

/// One hop, and a quarter of it again.
const HOPS: &[Beat] = &[
    Beat::new(0.0),
    Beat::new(0.23).translate(0.0, -9.0).easing(Easing::EASE_OUT),
    Beat::new(0.47).easing(Easing::EASE_IN),
    Beat::new(0.58).translate(0.0, -2.0).easing(Easing::EASE_OUT),
    Beat::new(0.7).easing(Easing::EASE_IN),
];

/// The dot of a state on the corner of a card.
#[derive(Clone, Copy)]
pub struct Badge {
    pub state: Color,
    /// The colour around the card.
    pub ring: Color,
    /// It waits for the person: the card hops once as the badge turns to this.
    pub waits: bool,
}

/// A program in a tab: what tells it from the others while the cards move, such as its pane, and its app.
pub type Card = (String, &'static Row);

/// The programs of a tab as a stack of cards, the one used last first and in front, with the badge of the tab's state on
/// it. A card that comes, goes or changes its place does it in a moment.
pub fn stack(cards: &[Card], size: f32, badge: Option<Badge>, k: &Kit) -> El {
    let cards = &cards[..cards.len().min(DEEPEST)];
    let placed = cards.iter().enumerate().rev().map(|(place, (key, app))| {
        let part = BEHIND.powi(place as i32);
        let across = 0.5 + SHIFT * place as f32 - part / 2.0;
        app_card(app, size, k)
            // A program that takes the place of another in its pane has the same key.
            .key(format!("{key}-{}", app.id))
            .absolute(0.0, 0.0)
            .offset(across * size, 0.0)
            .offset_motion(motion::glide(SLOW))
            .scale(part)
            .scale_motion(motion::glide(SLOW))
            .rotate((TURN * place as f32).to_radians())
            .rotate_motion(motion::glide(SLOW))
            .transition(fade())
    });
    let tile = el().size(size, size).children(placed);
    let tile = match badge {
        Some(badge) => tile.child(dot(badge)),
        None => tile,
    };
    let tile = match badge {
        Some(Badge { waits: true, .. }) => tile.looping(LoopSpec::sequence(Sequence::new(HOPS))),
        _ => tile,
    };
    // The cards behind look out of the front one's place.
    let width = 1.0 + SHIFT * cards.len().saturating_sub(1) as f32;
    el().w(size * width).h(size).a11y_hidden().child(tile)
}

/// An app's card with the badge of its state.
pub fn tile(app: &'static Row, size: f32, badge: Option<Badge>, k: &Kit) -> El {
    stack(&[(String::new(), app)], size, badge, k)
}

const DOT: f32 = 10.0;

fn dot(badge: Badge) -> El {
    el().key("badge")
        .pin(None, None, Some(0.0), Some(0.0))
        // Out of the corner, where it is no part of the tile's size.
        .offset(3.0, 3.0)
        .size(DOT, DOT)
        .radius(DOT / 2.0)
        .fill(badge.state)
        .border(2.0, badge.ring)
}

#[cfg(test)]
mod tests {
    use super::program;

    #[test]
    fn a_command_line_finds_its_program() {
        let app = |line: &str| program(&line.split(' ').map(String::from).collect::<Vec<_>>()).id;
        assert_eq!(program(&[]).id, "shell");
        assert_eq!(app("-zsh"), "shell");
        assert_eq!(app("/opt/homebrew/bin/nvim main.rs"), "nvim");
        assert_eq!(
            app("node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"),
            "claude"
        );
        assert_eq!(app("node --watch server.js"), "node");
        assert_eq!(app("sudo htop"), "htop");
        assert_eq!(app("my-own-tool"), "program");
    }
}
