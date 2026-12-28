//! The quiet line above the field of a main agent: what the agents it started do, and the to-do it is at.

use rune::{El, Icon, Span, Tx, icon, rich, row, text};
use rune_kit::Kit;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::agent_tree::helpers_at_work;
use vibest_state::agents::session_in;
use vibest_state::identity::RowId;
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::icons;
use vibest_ui::motion::fade;
use vibest_ui::style::{
    BUTTON_XS_HEIGHT, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON_SM, SPACING_3, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::cards::Card;
use crate::conversation::{CHATS, show_step};
use crate::line::single_line;
use crate::rows::worked_key;
use crate::turns::{Item, Message, Sender, StepState, Turn};

/// So much sooner than the to-do what the agents do gives way.
const AGENTS_SHRINK: f32 = 1_000_000.0;

/// The to-do an agent is at: "Run the tests · 2 of 5" follows the name of the step while one is open.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Todo {
    what: String,
    /// "2 of 5".
    place: String,
    /// The key of the step that has the list.
    step: String,
    /// The key of the line that this step is folded into, once its turn is over.
    folded: Option<String>,
}

/// The to-do that the newest list has open. A list goes with the person's second message after it: the agent has left it
/// behind. What helpers report does not count.
pub fn todo(turns: &[Turn]) -> Option<Todo> {
    let items = turns
        .iter()
        .rev()
        .flat_map(|turn| turn.items.iter().rev().map(move |item| (turn, item)));
    let mut asked = 0;
    let newer = items.take_while(|(_, item)| {
        asked += usize::from(matches!(
            item,
            Item::Message(Message {
                from: Sender::Person,
                ..
            })
        ));
        asked < 2
    });
    let mut lists = newer.filter_map(|(turn, item)| match item {
        Item::Step(step) if step.state == StepState::Done => match &step.card {
            Some(card @ Card::Todos(_)) => Some((turn, step, card)),
            _ => None,
        },
        _ => None,
    });
    let (turn, step, card) = lists.next()?;
    let (what, place) = card.todo()?;
    Some(Todo {
        what,
        place,
        step: step.id.clone(),
        folded: turn.ended_at.map(|_| worked_key(&turn.id)),
    })
}

/// None while there is nothing to say, while the agent asks something itself, and for a helper.
pub fn view(app: &App, pane: &RowId, width: f32, k: &Kit) -> Option<El> {
    let store = &app[&STORE];
    let mut groups = store.groups().iter();
    let (group, main) = groups.find_map(|group| Some((group, session_in(&group.tops, pane)?)))?;
    if store.asked(pane).is_some() {
        return None;
    }
    let todo = app[&CHATS].pages.get(pane).and_then(|page| page.todo.as_ref());
    line(pane, helpers_at_work(group, main), todo, width, k)
}

/// The line, no wider than `width`. Where there is no room for all of it, what the agents do is cut first and the name of
/// the to-do next. The icons and the place in the list stay.
pub fn line(
    pane: &RowId,
    agents: Option<(String, Option<String>)>,
    todo: Option<&Todo>,
    width: f32,
    k: &Kit,
) -> Option<El> {
    if agents.is_none() && todo.is_none() {
        return None;
    }
    let p = &k.ext::<Palette>();
    let quiet = |words: El| words.font(TEXT_XS).color(p.muted_foreground).group_color(p.foreground);
    let wide = |words: &str| text::measure(words, &[], TEXT_XS, None).0.ceil();
    let (mark, cut) = (SIZE_ICON_SM + INLINE_GAP, wide("…"));
    let place = todo.map(|todo| format!("· {}", todo.place)).unwrap_or_default();
    let kept = todo.map_or(0.0, |_| mark + wide(&place));
    let gap = if agents.is_some() && todo.is_some() {
        SPACING_3
    } else {
        0.0
    };
    let room = width - 2.0 * CONTROL_INSET_X - gap - kept;
    let least = agents.as_ref().map_or(0.0, |_| mark + cut);
    let agents = agents.map(|(words, need)| {
        let all = need.iter().fold(words.clone(), |all, need| format!("{all} · {need}"));
        let need = need.map(|_| Span::new(words.len(), all.len()).color(p.blocked));
        let said = quiet(rich(all.clone(), need.into_iter().collect()))
            .truncate()
            .help_when_truncated(all.clone());
        let has_words = room >= least;
        let line = part(format!("chat-helpers-{pane}"), &icons::LAYERS, p)
            .label(all.clone())
            .shrink_by(AGENTS_SHRINK)
            .min_w(if has_words { least } else { SIZE_ICON_SM })
            .children(has_words.then_some(said))
            .on_press(|app: &mut App| app[&STORE].show_tab(PanelTab::Agents));
        match has_words {
            true => line,
            false => line.help(all),
        }
    });
    let todo = todo.map(|todo| {
        let has_name = room >= least + cut + INLINE_GAP_TIGHT;
        let name = has_name.then(|| quiet(single_line(&todo.what)));
        let words = row()
            .gap(INLINE_GAP_TIGHT)
            .shrink()
            .min_w(0.0)
            .children(name)
            .child(quiet(text(if has_name { place.clone() } else { todo.place.clone() })));
        let whole = format!("{} {place}", todo.what);
        let (pane, step) = (pane.to_owned(), todo.clone());
        let line = part(format!("chat-todo-{pane}"), &icons::VIEW_LIST, p)
            .label(whole.clone())
            .shrink()
            .min_w(kept)
            .child(words)
            .on_press(move |app: &mut App, tx: &mut Tx| show_step(app, &pane, &step.step, step.folded.as_deref(), tx));
        match has_name {
            true => line,
            false => line.help(whole),
        }
    });
    let line = row()
        .key(format!("chat-progress-{pane}"))
        .transition(fade())
        .w_full()
        .clip_x()
        .px(CONTROL_INSET_X)
        .gap(SPACING_3);
    Some(line.children(agents).children(todo))
}

/// A quiet part of a line over the field, which keeps the keyboard when it is pressed.
pub fn part(key: String, glyph: &'static Icon, p: &Palette) -> El {
    row()
        .key(key)
        .h(BUTTON_XS_HEIGHT)
        .gap(INLINE_GAP)
        .center_y()
        .focusable(true)
        .preserve_focus_on_press(true)
        .hover_group()
        .child(icon(glyph, SIZE_ICON_SM).color(p.muted_foreground))
}

#[cfg(test)]
mod tests {
    use vibest_api::types::SessionStepKind;

    use super::*;
    use crate::cards::{self, TodoState};
    use crate::turns::Step;

    #[test]
    fn the_newest_list_says_the_to_do_that_is_open() {
        let list = |todos: &[(&str, TodoState)]| {
            let todos = todos.iter().map(|(text, state)| cards::Todo {
                text: text.to_string(),
                state: *state,
            });
            Some(Card::Todos(todos.collect()))
        };
        let step = |id: &str, card: Option<Card>, state| {
            Item::Step(Step {
                id: id.into(),
                part: id.into(),
                state,
                kind: SessionStepKind::Other,
                is_own: false,
                title: "To-dos".into(),
                started_at: None,
                ended_at: None,
                exit_code: None,
                lines: (0, 0),
                files: vec![],
                agent: None,
                card,
            })
        };
        let turn = |id: &str, ended_at, items| Turn {
            id: id.into(),
            ended_at,
            items,
            ..Turn::default()
        };
        let (done, running) = (StepState::Done, StepState::Running);
        let read_first = list(&[("Read it", TodoState::Now), ("Run the tests", TodoState::Open)]);
        let first = turn("t1", Some(9), vec![step("a", read_first, done)]);
        let said = Todo {
            what: "Read it".into(),
            place: "1 of 2".into(),
            step: "a".into(),
            folded: Some("t1/worked".into()),
        };
        assert_eq!(todo(std::slice::from_ref(&first)), Some(said.clone()));
        let next = |items| [first.clone(), turn("t2", None, items)];
        let run_next = list(&[("Read it", TodoState::Done), ("Run the tests", TodoState::Open)]);
        let written = step("b", run_next.clone(), running);
        assert_eq!(todo(&next(vec![step("c", None, done), written])), Some(said.clone()));
        let asks = |from| {
            Item::Message(Message {
                id: "m".into(),
                from,
                text: "Go on".into(),
                files: vec![],
                sent_at: None,
                is_on_its_way: false,
            })
        };
        let person = || asks(Sender::Person);
        assert_eq!(
            todo(&next(vec![person(), asks(Sender::System("Vibest".into()))])),
            Some(said)
        );
        assert_eq!(
            todo(&next(vec![person(), person()])),
            None,
            "the agent has left it behind"
        );
        let second = todo(&next(vec![step("b", run_next, done)])).unwrap();
        assert_eq!((second.place.as_str(), second.folded), ("2 of 2", None));
        let all = list(&[("Read it", TodoState::Done), ("Run the tests", TodoState::Cancelled)]);
        assert_eq!(todo(&next(vec![step("b", all, done)])), None, "all of them are done");
    }
}
