//! How long the window's parts move, and along which curve. GPUI Kit shows the end at once when the system asks for
//! reduced motion.

use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;
use std::time::{Duration, Instant};

use gpui_kit::base::ElementExt as _;
use gpui_kit::base::motion::{Easing, MotionReveal, Spring, Transition, TransitionId, spring};
use gpui_kit::{
    AnyElement, App, Div, InteractiveElement, IntoElement, ParentElement, Pixels, SharedString, Styled, Window, div,
};

use crate::style::scaled;

/// Colours, and text that takes another's place.
pub const FAST: Duration = Duration::from_millis(120);
/// A row, a menu or a dialog that comes or goes.
pub const BASE: Duration = Duration::from_millis(200);
/// What travels some way, such as the mark behind a tab.
pub const MEDIUM: Duration = Duration::from_millis(240);
/// A fold that opens to its full height.
pub const SLOW: Duration = Duration::from_millis(320);

pub const SPINNER_TURN: Duration = Duration::from_millis(1200);
pub const SHIMMER_SWEEP: Duration = Duration::from_millis(1600);

const fn curve(x1: f32, y1: f32, x2: f32, y2: f32) -> Easing {
    Easing::CubicBezier { x1, y1, x2, y2 }
}

/// Moves to a new place and settles there.
pub const GLIDE: Easing = curve(0.22, 1., 0.36, 1.);
/// Comes in.
pub const ENTER: Easing = curve(0.16, 1., 0.3, 1.);
/// Goes away.
pub const EXIT: Easing = curve(0.4, 0., 1., 1.);
/// Passes its size and comes back, such as the tick of a copy button.
pub const POP: Easing = curve(0.2, 1.4, 0.4, 1.);

/// The window's panes: one turned round on its way goes on from where it is.
const PANEL: Spring = Spring::new(Duration::from_millis(180));

/// How far a pane is open in this frame: 1 when it stands open, 0 when it is gone.
pub fn opened(pane: impl Into<TransitionId>, open: bool, window: &mut Window, cx: &mut App) -> f32 {
    spring(pane, if open { 1. } else { 0. }, PANEL, window, cx)
}

/// A way to a new place that takes this long.
pub fn glide(time: Duration) -> Transition {
    Transition::new(time).easing(GLIDE)
}

#[derive(Clone, Copy)]
enum Way {
    In,
    Out,
}

/// The rows of a list. One that comes or goes while the list is looked at opens or closes in its place.
pub struct Rows<T, L = String> {
    list: Option<L>,
    rows: Vec<Row<T>>,
}

pub struct Row<T> {
    key: String,
    pub item: T,
    /// Its height when it last stood.
    height: Rc<Cell<Pixels>>,
    /// Which way it is on, and when it gets there.
    moving: Option<(Way, Instant)>,
}

impl<T, L> Default for Rows<T, L> {
    fn default() -> Self {
        Self {
            list: None,
            rows: vec![],
        }
    }
}

impl<T, L: PartialEq> Rows<T, L> {
    /// Takes the items there are now, each with its key. `list` names what they belong to: the rows of another list, and
    /// those after a None, which is a list that is not known just now, are there at once.
    pub fn follow(&mut self, list: Option<L>, items: impl IntoIterator<Item = (String, T)>, cx: &App) -> &[Row<T>] {
        let now = cx.background_executor().now();
        let moves = list.is_some() && self.list == list && !cx.reduce_motion();
        self.list = list;
        self.settle(cx);
        let before = std::mem::take(&mut self.rows).into_iter().enumerate();
        let mut before: HashMap<String, (usize, Row<T>)> =
            before.map(|(at, row)| (row.key.clone(), (at, row))).collect();
        for (key, item) in items {
            let (height, moving) = match before.remove(&key) {
                Some((_, row)) => match row.moving {
                    Some((Way::Out, _)) => (row.height, Some((Way::In, now + BASE))),
                    moving => (row.height, moving),
                },
                None => (Rc::default(), Some((Way::In, now + BASE))),
            };
            self.rows.push(Row {
                key,
                item,
                height,
                moving: moving.filter(|_| moves),
            });
        }
        let mut gone: Vec<(usize, Row<T>)> = before.into_values().filter(|_| moves).collect();
        gone.sort_by_key(|(at, _)| *at);
        for (at, row) in gone {
            let end = match row.moving {
                Some((Way::Out, end)) => end,
                _ => now + BASE,
            };
            let moving = Some((Way::Out, end));
            self.rows.insert(at.min(self.rows.len()), Row { moving, ..row });
        }
        &self.rows
    }

    /// Lets go of the rows that have gone, for a list that follows its items less often than it is drawn.
    pub fn settle(&mut self, cx: &App) {
        let now = cx.background_executor().now();
        self.rows.retain_mut(|row| {
            let over = row.moving.take_if(|(_, end)| *end <= now);
            !matches!(over, Some((Way::Out, _)))
        });
    }

    /// What is on its way out.
    pub fn going(&self) -> impl Iterator<Item = &T> {
        let gone = |row: &&Row<T>| matches!(row.moving, Some((Way::Out, _)));
        self.rows.iter().filter(gone).map(|row| &row.item)
    }

    /// The rows as `follow` left them.
    pub fn rows(&self) -> &[Row<T>] {
        &self.rows
    }

    pub fn by_key(&self) -> HashMap<&str, &Row<T>> {
        self.rows.iter().map(|row| (row.key.as_str(), row)).collect()
    }
}

impl<T> Row<T> {
    /// Draws the row in a list that leaves `gap` between its rows.
    pub fn draw(&self, gap: f32, row: AnyElement, window: &Window, cx: &App) -> Div {
        let place = div().flex_none().w_full();
        let Some((way, end)) = self.moving else {
            let height = self.height.clone();
            return place
                .on_prepaint(move |bounds, _, _| height.set(bounds.size.height))
                .child(row);
        };
        window.request_animation_frame();
        let left = end.saturating_duration_since(cx.background_executor().now());
        let gone = left.as_secs_f32() / BASE.as_secs_f32();
        let open = match way {
            Way::In => ENTER.sample(1. - gone),
            Way::Out => 1. - EXIT.sample(1. - gone),
        };
        let place = place.opacity(open).mb(scaled(-gap * (1. - open)));
        match way {
            Way::In => {
                let name = SharedString::from(format!("comes-{}", self.key));
                let row = div().w_full().child(row).into_any_element();
                place.child(MotionReveal::new(name, open, row))
            }
            // What is on its way out takes no press.
            Way::Out => place
                .relative()
                .h(self.height.get() * open)
                .overflow_hidden()
                .child(row)
                .child(div().absolute().inset_0().occlude()),
        }
    }
}
