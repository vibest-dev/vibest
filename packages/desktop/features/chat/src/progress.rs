//! The quiet line above the field of a main agent: what its helpers do, and the to-do it is at.

use rune::{El, Icon, Tx, icon, row, text};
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
use crate::rows::worked_key;
use crate::turns::{Item, Message, Sender, StepState, Turn};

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
pub fn view(app: &App, pane: &RowId, k: &Kit) -> Option<El> {
    let (p, store) = (&k.ext::<Palette>(), &app[&STORE]);
    let mut groups = store.groups().iter();
    let (group, main) = groups.find_map(|group| Some((group, session_in(&group.tops, pane)?)))?;
    if store.chat(pane).is_some_and(|chat| !chat.asks.is_empty()) {
        return None;
    }
    let say = |words: String| {
        text(words)
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .group_color(p.foreground)
    };
    let helpers = helpers_at_work(group, main).map(|(words, need)| {
        let need = need.map(|need| text(format!("· {need}")).font(TEXT_XS).color(p.blocked));
        part(format!("chat-helpers-{pane}"), &icons::LAYERS, p)
            .child(row().gap(INLINE_GAP_TIGHT).child(say(words)).children(need))
            .on_press(|app: &mut App| app[&STORE].show_tab(PanelTab::Agents))
    });
    let todo = app[&CHATS].pages.get(pane).and_then(|page| page.todo.as_ref());
    let todo = todo.map(|todo| {
        let words = row()
            .gap(INLINE_GAP_TIGHT)
            .shrink()
            .min_w(0.0)
            .child(say(todo.what.clone()).truncate().shrink().min_w(0.0))
            .child(say(format!("· {}", todo.place)));
        let (pane, step) = (pane.to_owned(), todo.clone());
        part(format!("chat-todo-{pane}"), &icons::VIEW_LIST, p)
            .shrink()
            .min_w(0.0)
            .child(words)
            .on_press(move |app: &mut App, tx: &mut Tx| show_step(app, &pane, &step.step, step.folded.as_deref(), tx))
    });
    (helpers.is_some() || todo.is_some()).then(|| {
        row()
            .key(format!("chat-progress-{pane}"))
            .transition(fade())
            .w_full()
            .px(CONTROL_INSET_X)
            .gap(SPACING_3)
            .children(helpers)
            .children(todo)
    })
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
