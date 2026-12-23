//! The tile of a tab: a card for each program in it, the badge of its state, and how they move.

use std::f32::consts::TAU;
use std::time::Duration;

use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Animation, AnimationExt as _, AnyElement, App, Div, ElementId, Hsla, IntoElement, ParentElement, RenderOnce,
    SharedString, Styled, Window, div,
};

use super::{Face, Row, badge, turned_card};
use crate::style::{color, palette, scaled};

/// Each further card of a stack is this much of the one before it, is turned by this many degrees more, and looks out
/// this much further on the right, in sizes of the front one.
const BEHIND: f32 = 0.85;
const TURN: f32 = 5.;
const SHIFT: f32 = 0.2;
/// The cards a stack shows. What is behind them would be a line.
const DEEPEST: usize = 3;

/// How long a card takes to come or go, and to change its place.
const CHANGE: Duration = Duration::from_millis(150);
const MOVE: Duration = Duration::from_millis(320);
/// How high a card jumps that comes forward, and how much it grows in it, in sizes of the front card.
const FORWARD: (f32, f32) = (0.29, 0.18);

const BOUNCE: Duration = Duration::from_millis(700);
/// The same for a bounce.
const UP: (f32, f32) = (0.5, 0.05);

/// How high a throw is at `at` of its time.
fn arc(at: f32) -> f32 {
    4. * at * (1. - at)
}

/// How high a bounce is at `at` of its time: one hop, and a quarter of it again.
pub fn hop(at: f32) -> f32 {
    match at < 2. / 3. {
        true => arc(at * 1.5),
        false => arc(at * 3. - 2.) / 4.,
    }
}

/// How far a spring is on its way from 0 to 1: a little too far first, and there at 1.
fn spring(at: f32) -> f32 {
    const DAMPING: f32 = 0.72;
    if at >= 1. {
        return 1.;
    }
    let turn = TAU * (1. - DAMPING * DAMPING).sqrt();
    let (sin, cos) = (turn * at).sin_cos();
    1. - (-DAMPING * TAU * at).exp() * (cos + DAMPING * TAU / turn * sin)
}

/// What a card does, by its places in the stack: 0 is the front.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Way {
    Comes(usize),
    Goes(usize),
    Moves(usize, usize),
}

/// A card at a moment: its size and its middle in sizes of the front card, and how much of it shows.
#[derive(Debug, PartialEq)]
struct Pose {
    size: f32,
    middle: (f32, f32),
    shows: f32,
}

fn pose(place: usize) -> Pose {
    let size = BEHIND.powi(place as i32);
    Pose {
        size,
        middle: (1. + SHIFT * place as f32 - size / 2., 0.5),
        shows: 1.,
    }
}

impl Way {
    /// The place whose picture the card has.
    fn place(self) -> usize {
        match self {
            Way::Comes(place) | Way::Goes(place) | Way::Moves(_, place) => place,
        }
    }

    fn at(self, at: f32) -> Pose {
        let end = pose(self.place());
        match self {
            Way::Comes(_) => Pose {
                size: end.size * (0.8 + 0.2 * spring(at)),
                shows: at,
                ..end
            },
            Way::Goes(_) => Pose { shows: 1. - at, ..end },
            Way::Moves(from, to) => {
                let (start, way) = (pose(from), spring(at));
                let between = |start: f32, end: f32| start + (end - start) * way;
                let jump = if to < from { arc(at) } else { 0. };
                Pose {
                    size: between(start.size, end.size) + FORWARD.1 * jump,
                    middle: (between(start.middle.0, end.middle.0), 0.5 - FORWARD.0 * jump),
                    shows: 1.,
                }
            }
        }
    }
}

/// A program in a tab: what tells it from the others while the cards move, such as its pane, and its app.
pub type Card = (SharedString, &'static Row);

/// The cards to draw after a change, the front one last.
fn ways(before: &[Card], now: &[Card]) -> Vec<(Card, Way)> {
    let place_in = |cards: &[Card], card: &Card| cards.iter().position(|other| other == card);
    let gone = before.iter().enumerate().filter(|(_, card)| !now.contains(card));
    let gone = gone.map(|(place, card)| (card.clone(), Way::Goes(place)));
    let there = now.iter().enumerate().map(|(place, card)| {
        let way = match place_in(before, card) {
            Some(from) => Way::Moves(from, place),
            None => Way::Comes(place),
        };
        (card.clone(), way)
    });
    let mut all: Vec<(Card, Way)> = gone.chain(there).collect();
    all.sort_by_key(|(_, way)| std::cmp::Reverse(way.place()));
    all
}

/// What a tile showed and shows, kept while it is on screen.
struct Shown {
    before: Vec<Card>,
    now: Vec<Card>,
    changes: usize,
    waits: bool,
    bounces: usize,
}

/// The programs of a tab as a stack of cards, the one used last in front, with the badge of the tab's state on it. A
/// card that comes, goes or changes its place does it in a moment. The tile bounces once when the badge turns to the
/// colour of what waits for the person. With reduced motion GPUI goes straight to the end of both.
#[derive(IntoElement)]
pub struct Stack {
    /// The front one first.
    pub cards: Vec<Card>,
    pub size: f32,
    pub badge: Option<Hsla>,
    pub ring: Hsla,
}

impl RenderOnce for Stack {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let Stack {
            mut cards,
            size,
            badge: state,
            ring,
        } = self;
        cards.truncate(DEEPEST);
        let width = 1. + SHIFT * cards.len().saturating_sub(1) as f32;
        let waits = state == Some(color(palette(cx).blocked));
        let shown = window.use_keyed_state("stack", cx, |_, _| Shown {
            before: cards.clone(),
            now: cards.clone(),
            changes: 0,
            waits,
            bounces: 0,
        });
        let (cards, changes, bounces) = shown.update(cx, |shown, _| {
            if shown.now != cards {
                shown.before = std::mem::replace(&mut shown.now, cards);
                shown.changes += 1;
            }
            if waits && !shown.waits {
                shown.bounces += 1;
                // The bounce is an element of its own, in which the last change would play again.
                shown.before = shown.now.clone();
            }
            shown.waits = waits;
            (ways(&shown.before, &shown.now), shown.changes, shown.bounces)
        });
        let draw = move |tile: Div, at: f32| {
            let hop = hop(at);
            tile.top(scaled(-UP.0 * size * hop))
                .children(
                    cards
                        .iter()
                        .map(|(card, way)| moving(card, *way, changes, size, 1. + UP.1 * hop)),
                )
                .when_some(state, |tile, state| tile.child(badge(state, ring)))
        };
        // The cards behind look out of the front one's place.
        let tile = div().relative().size(scaled(size));
        let tile = match bounces {
            0 => draw(tile, 1.).into_any_element(),
            _ => tile
                .with_animation(("bounce", bounces), Animation::new(BOUNCE), draw)
                .into_any_element(),
        };
        div().flex_none().w(scaled(size * width)).child(tile)
    }
}

/// A card on its way, drawn `grow` times as large.
fn moving((key, app): &Card, way: Way, changes: usize, size: f32, grow: f32) -> AnyElement {
    let app = *app;
    let own = size * pose(way.place()).size;
    let turn = TURN * way.place() as f32;
    let draw = move |el: Div, at: f32| {
        let pose = way.at(at);
        el.left(scaled(size * pose.middle.0 - own / 2.))
            .top(scaled(size * pose.middle.1 - own / 2.))
            .opacity(pose.shows)
            .child(turned_card(Face::App(app), own, turn, size * pose.size / own * grow))
    };
    let takes = match way {
        Way::Moves(from, to) if from == to => None,
        Way::Moves(..) => Some(MOVE),
        _ => Some(CHANGE),
    };
    let el = div().absolute();
    match takes {
        Some(takes) => {
            // A program that takes the place of another in its pane has the same key.
            let id = ElementId::from((SharedString::from(format!("{key}-{}", app.id)), changes));
            el.with_animation(id, Animation::new(takes), draw).into_any_element()
        }
        None => draw(el, 1.).into_any_element(),
    }
}

/// An app's card with the badge of its state.
#[derive(IntoElement)]
pub struct Tile {
    pub app: &'static Row,
    pub size: f32,
    pub badge: Option<Hsla>,
    pub ring: Hsla,
}

impl RenderOnce for Tile {
    fn render(self, _: &mut Window, _: &mut App) -> impl IntoElement {
        Stack {
            cards: vec![(SharedString::default(), self.app)],
            size: self.size,
            badge: self.badge,
            ring: self.ring,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::row_of;
    use super::*;

    fn cards(of: &[(&'static str, &str)]) -> Vec<Card> {
        of.iter().map(|(key, app)| ((*key).into(), row_of(app))).collect()
    }

    #[test]
    fn cards_come_go_and_change_places() {
        let before = cards(&[("1", "claude"), ("2", "vim"), ("3", "shell")]);
        // Vim was used last, a server took the shell's place in its pane, and the front one is drawn last.
        let now = cards(&[("2", "vim"), ("1", "claude"), ("3", "vite")]);
        let drawn: Vec<(&str, Way)> = ways(&before, &now)
            .iter()
            .map(|((_, app), way)| (app.id, *way))
            .collect();
        let expected = [
            ("shell", Way::Goes(2)),
            ("vite", Way::Comes(2)),
            ("claude", Way::Moves(0, 1)),
            ("vim", Way::Moves(1, 0)),
        ];
        assert_eq!(drawn, expected);
        assert!(
            ways(&now, &now)
                .iter()
                .all(|(_, way)| *way == Way::Moves(way.place(), way.place()))
        );
    }

    #[test]
    fn a_card_moves_from_its_place_to_the_next() {
        let near = |a: Pose, b: Pose| (a.size - b.size).abs() < 1e-5 && (a.middle.0 - b.middle.0).abs() < 1e-5;
        let way = Way::Moves(2, 0);
        assert!(near(way.at(0.), pose(2)) && near(way.at(1.), pose(0)));
        assert!(way.at(0.5).middle.1 < 0.5, "it jumps over the others");
        assert_eq!(Way::Moves(0, 2).at(0.5).middle.1, 0.5);
        assert!(near(Way::Comes(1).at(1.), pose(1)));
        let shows = [Way::Comes(1).at(0.), Way::Comes(1).at(1.), Way::Goes(1).at(1.)].map(|pose| pose.shows);
        assert_eq!(shows, [0., 1., 0.]);
    }
}
