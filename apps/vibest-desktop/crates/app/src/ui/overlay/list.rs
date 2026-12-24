//! The lists to choose from by typing: the command palette and Go to…; and the keys of everything that floats with a
//! field to type in.

use std::rc::Rc;

use gpui_kit::component::command::{Command, CommandGroup, CommandItem, CommandState};
use gpui_kit::component::dialog::DialogEntrance;
use gpui_kit::component::{IndexPath, WindowExt as _, h_flex, v_flex};
use gpui_kit::{
    Action, AnyElement, App, AppContext as _, Div, InteractiveElement, KeyDownEvent, ParentElement, SharedString,
    Styled, Window, div, px, transparent_black,
};

use crate::glass;
use crate::keys::{CloseTab, OpenGoTo, OpenPalette, OpenShortcuts};

const WIDTH: f32 = 560.;
/// More than the letters of any words are worth, so that a name goes before them.
const NAME: f32 = 1000.;

type Does = Rc<dyn Fn(&mut Window, &mut App)>;

#[derive(Clone)]
pub struct Row {
    name: String,
    words: String,
    item: CommandItem,
    pick: Does,
    close: Option<Does>,
    here: bool,
}

impl Row {
    /// A row with its name between what stands before it and what stands at its end. `pick` is done once the list is
    /// gone and the keyboard is back where it was.
    pub fn new(
        name: &str,
        before: impl Fn(&mut Window, &mut App) -> Option<AnyElement> + 'static,
        end: impl Fn(&mut Window, &mut App) -> Option<AnyElement> + 'static,
        pick: impl Fn(&mut Window, &mut App) + 'static,
    ) -> Self {
        let label = SharedString::from(name.to_string());
        let item = CommandItem::new().label(label.clone()).child(move |window, cx| {
            h_flex()
                .w_full()
                .gap_2()
                .children(before(window, cx))
                .child(div().flex_1().min_w_0().truncate().child(label.clone()))
                .children(end(window, cx))
        });
        Self {
            name: name.into(),
            words: String::new(),
            item,
            pick: Rc::new(pick),
            close: None,
            here: false,
        }
    }

    /// What else it is found by, after the rows with a name that fits.
    pub fn words(mut self, words: impl Into<String>) -> Self {
        self.words = words.into();
        self
    }

    /// What Ctrl-D does with it.
    pub fn on_close(mut self, close: impl Fn(&mut Window, &mut App) + 'static) -> Self {
        self.close = Some(Rc::new(close));
        self
    }

    /// It stands for what is on screen: the list opens on it.
    pub fn here(mut self, here: bool) -> Self {
        self.here = here;
        self
    }

    fn fit(&self, typed: &str) -> Option<f32> {
        let name = fit(typed, &self.name).map(|score| score + NAME);
        name.or_else(|| fit(typed, &format!("{} {}", self.name, self.words)))
    }
}

/// How well a text fits what is typed, None when it does not: it has the letters of each typed word in their order. It
/// fits better the more of them stand together or start a word, and the shorter it is.
fn fit(typed: &str, text: &str) -> Option<f32> {
    let text: Vec<char> = text.to_lowercase().chars().collect();
    let score = typed.split_whitespace().map(|word| {
        let (mut from, mut together, mut score) = (0, 0., 0.);
        for letter in word.to_lowercase().chars() {
            let skipped = text[from..].iter().position(|other| *other == letter)?;
            let at = from + skipped;
            let starts = at == 0 || !text[at - 1].is_alphanumeric();
            together = if skipped == 0 && at > 0 { together + 3. } else { 0. };
            score += together + if starts { 6. } else { 0. } - skipped.min(6) as f32;
            from = at + 1;
        }
        Some(score)
    });
    Some(score.sum::<Option<f32>>()? - text.len() as f32 / 50.)
}

/// Rows under a heading.
pub type Section = (SharedString, Vec<Row>);

/// The rows as they are listed, by group: all of them under their headings, or those that fit what is typed, the best
/// ones first.
fn listed(sections: &[Section], typed: &str) -> Vec<(Option<SharedString>, Vec<Row>)> {
    if typed.trim().is_empty() {
        let sections = sections.iter().filter(|(_, rows)| !rows.is_empty());
        return sections
            .map(|(title, rows)| (Some(title.clone()), rows.clone()))
            .collect();
    }
    let rows = sections.iter().flat_map(|(_, rows)| rows);
    let mut rows: Vec<(f32, &Row)> = rows.filter_map(|row| Some((row.fit(typed)?, row))).collect();
    rows.sort_by(|(a, _), (b, _)| b.total_cmp(a));
    vec![(None, rows.into_iter().map(|(_, row)| row.clone()).collect())]
}

/// Opens a list to choose from by typing. `own` is the action that opened it.
pub fn choose(own: impl Action, placeholder: &'static str, sections: Vec<Section>, window: &mut Window, cx: &mut App) {
    let state = cx.new(|cx| CommandState::new(window, cx));
    let field = state.clone();
    let at = |(section, (_, rows)): (usize, &Section)| {
        let row = rows.iter().position(|row| row.here)?;
        Some(IndexPath::new(row).section(section))
    };
    let mut shown = sections.iter().filter(|(_, rows)| !rows.is_empty()).enumerate();
    let here = std::cell::Cell::new(shown.find_map(at));
    window.open_dialog(cx, move |dialog, window, cx| {
        let rows = listed(&sections, &state.read(cx).query(cx));
        let groups = rows.iter().map(|(title, rows)| {
            let group = CommandGroup::new().items(rows.iter().map(|row| row.item.clone()));
            match title {
                Some(title) => group.label(title.clone()),
                None => group,
            }
        });
        let list = groups.fold(Command::new(&state), Command::group);
        // The list has its rows once it is drawn.
        if let Some(here) = here.take() {
            let state = state.clone();
            window.defer(cx, move |window, cx| {
                state.update(cx, |state, cx| state.set_selected_index(Some(here), window, cx));
            });
        }
        let (rows, chosen) = (Rc::new(rows), state.clone());
        let of = move |at: IndexPath| rows[at.section].1[at.row].clone();
        let list = list
            .placeholder(placeholder)
            .filterable(false)
            // The rows are chosen here, so all of it is made again.
            .on_query(|_, window, _| window.refresh())
            .bordered(false)
            // The dialog has the glass.
            .bg(transparent_black())
            .on_confirm({
                let of = of.clone();
                move |at, window, cx| {
                    window.close_dialog(cx);
                    (of(at).pick)(window, cx);
                }
            });
        let close = move |pressed: &KeyDownEvent, window: &mut Window, cx: &mut App| {
            let key = &pressed.keystroke;
            if !key.modifiers.control || key.key != "d" {
                return;
            }
            let chosen = chosen.read(cx).selected_index();
            if let Some(close) = chosen.and_then(|at| of(at).close) {
                cx.stop_propagation();
                window.close_dialog(cx);
                close(window, cx);
            }
        };
        glass::surface(dialog, cx)
            .entrance(DialogEntrance::FadeSlide)
            .w(px(WIDTH))
            .close_button(false)
            .p_0()
            .child(keyed(&own).capture_key_down(close).child(list))
    });
    // Kit gives the dialog the keyboard when it opens, so the field asks for it after that.
    field.update(cx, |field, cx| field.focus(window, cx));
}

/// The room of something that floats and has a field: the key that closes a tab closes it, so does the one that opened
/// it, and the key of another list opens that one in its place.
pub fn keyed(own: &dyn Action) -> Div {
    let room = v_flex().on_action(|_: &CloseTab, window, cx| window.close_dialog(cx));
    let room = gives_way::<OpenPalette>(room, own);
    let room = gives_way::<OpenGoTo>(room, own);
    gives_way::<OpenShortcuts>(room, own)
}

fn gives_way<A: Action + Default>(room: Div, own: &dyn Action) -> Div {
    let is_own = own.partial_eq(&A::default());
    room.on_action(move |other: &A, window, cx| {
        window.close_dialog(cx);
        if !is_own {
            window.dispatch_action(other.boxed_clone(), cx);
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(typed: &str, names: &[(&str, &str)]) -> Vec<String> {
        let rows = names.iter().map(|(name, words)| {
            let row = Row::new(name, |_, _| None, |_, _| None, |_, _| {});
            row.words(*words)
        });
        let listed = listed(&[("".into(), rows.collect())], typed);
        listed
            .into_iter()
            .flat_map(|(_, rows)| rows)
            .map(|row| row.name)
            .collect()
    }

    #[test]
    fn a_row_is_found_by_its_letters_and_by_other_words() {
        let commands = [
            ("Zoom pane", "fullscreen"),
            ("Close pane", ""),
            ("Close tab", ""),
            ("Fullscreen notes", ""),
        ];
        assert_eq!(found("cltb", &commands), ["Close tab"]);
        assert_eq!(found("pane close", &commands), ["Close pane"]);
        assert_eq!(found("fullscreen", &commands), ["Fullscreen notes", "Zoom pane"]);
        assert_eq!(found("", &commands).len(), 4);
        assert!(found("xyz", &commands).is_empty());
    }
}
