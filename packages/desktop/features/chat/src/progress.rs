//! The row of pills over the field: what the agents started by a main agent do, the to-do it is at, and messages from
//! others waiting for it.

use rune::{Color, El, Icon, Span, TextStyle, Tx, icon, rich, row, text};
use rune_kit::{Button, ControlSize, Kit};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::agent_tree::{Helpers, helpers_at_work};
use vibest_state::agents::session_in;
use vibest_state::attention::one_line;
use vibest_state::identity::RowId;
use vibest_state::panel_tabs::PanelTab;
use vibest_ui::icons;
use vibest_ui::motion::fade;
use vibest_ui::parts::pill;
use vibest_ui::style::{BUTTON_HEIGHT, CHAT_BUBBLE_PADDING_X, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON_SM, SPACING_1_5};
use vibest_ui::theme::Palette;

use crate::cards::Card;
use crate::conversation::{CHATS, show_step};
use crate::rows::{count, worked_key};
use crate::turns::{Item, Message, Sender, StepState, Turn};
use crate::waiting;

/// Horizontal padding, icon, and icon-to-label gap inside one pill.
const PILL_CHROME: f32 = CHAT_BUBBLE_PADDING_X * 2.0 + SIZE_ICON_SM + SPACING_1_5;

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

/// The waiting-messages pill's count and whether its floating list is open.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Waiting {
    pub count: usize,
    pub is_open: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum TodoFit {
    Full,
    Cut(f32),
    Bare,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Fit {
    agents_short: bool,
    todo: TodoFit,
    messages_short: bool,
    tight: bool,
}

/// Picks what to shorten so all pills stay on one row: first the to-do's name, then agents to their count, then
/// messages to their count, and finally tighter padding and gaps when even the short pills exceed the width.
fn fit(width: f32, agents: Option<(f32, f32)>, todo: Option<(f32, f32, f32)>, messages: Option<(f32, f32)>) -> Fit {
    let present = usize::from(agents.is_some()) + usize::from(todo.is_some()) + usize::from(messages.is_some());
    let gaps = present.saturating_sub(1) as f32 * INLINE_GAP;
    let budget = (width - gaps).max(0.0);
    let (a_full, a_short) = agents.unwrap_or((0.0, 0.0));
    let (t_full, t_min_name, t_bare) = todo.unwrap_or((0.0, 0.0, 0.0));
    let (m_full, m_short) = messages.unwrap_or((0.0, 0.0));

    if a_full + t_full + m_full <= budget {
        return Fit {
            agents_short: false,
            todo: TodoFit::Full,
            messages_short: false,
            tight: false,
        };
    }
    if todo.is_some() && a_full + t_bare + m_full <= budget {
        let room = budget - a_full - m_full;
        let todo_fit = if room >= t_min_name {
            TodoFit::Cut(room)
        } else {
            TodoFit::Bare
        };
        return Fit {
            agents_short: false,
            todo: todo_fit,
            messages_short: false,
            tight: false,
        };
    }
    if agents.is_some() && a_short + t_bare + m_full <= budget {
        return Fit {
            agents_short: true,
            todo: TodoFit::Bare,
            messages_short: false,
            tight: false,
        };
    }
    Fit {
        agents_short: agents.is_some(),
        todo: TodoFit::Bare,
        messages_short: messages.is_some(),
        tight: a_short + t_bare + m_short > budget,
    }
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

/// None while there is nothing to say. Agents and the to-do show only for a main agent while it asks nothing itself;
/// waiting messages from others show for any conversation that has them.
pub fn view(app: &App, pane: &RowId, others: usize, width: f32, k: &Kit) -> Option<El> {
    let store = &app[&STORE];
    let is_asked = store.asked(pane).is_some();
    let main = (!is_asked)
        .then(|| {
            store
                .groups()
                .iter()
                .find_map(|group| Some((group, session_in(&group.tops, pane)?)))
        })
        .flatten();
    let agents = main.and_then(|(group, main)| helpers_at_work(group, main));
    let todo = main.and_then(|_| app[&CHATS].pages.get(pane)?.todo.as_ref());
    let waiting = (others > 0).then(|| Waiting {
        count: others,
        is_open: waiting::is_open(app, pane),
    });
    line(pane, agents, todo, waiting, width, k)
}

/// The single row of pills, no wider than `width`: agents, then the to-do, then waiting messages.
pub fn line(
    pane: &RowId,
    agents: Option<Helpers>,
    todo: Option<&Todo>,
    waiting: Option<Waiting>,
    width: f32,
    k: &Kit,
) -> Option<El> {
    if agents.is_none() && todo.is_none() && waiting.is_none() {
        return None;
    }
    let p = k.ext::<Palette>();
    let font = k.ty.ui_medium;
    let wide = |words: &str| text::measure(words, &[], font, None).0.ceil();
    let cut = wide("…");

    let agents_data = agents.map(|helpers| {
        let full = match &helpers.need {
            Some(need) => format!("{} · {need}", helpers.words),
            None => helpers.words.clone(),
        };
        let short = helpers.total.to_string();
        let widths = (PILL_CHROME + wide(&full), PILL_CHROME + wide(&short));
        (helpers, full, short, widths)
    });
    let todo_data = todo.map(|todo| {
        let dot_place = format!("· {}", todo.place);
        let shown_what = one_line(&todo.what);
        let full = format!("{} {dot_place}", todo.what);
        let label = format!("{shown_what} {dot_place}");
        let name_w = wide(&shown_what);
        let dot_w = wide(&dot_place);
        let t_full = PILL_CHROME + name_w + INLINE_GAP_TIGHT + dot_w;
        let t_min_name = PILL_CHROME + cut.min(name_w) + INLINE_GAP_TIGHT + dot_w;
        let t_bare = PILL_CHROME + wide(&todo.place);
        (todo, shown_what, full, label, dot_place, (t_full, t_min_name, t_bare))
    });
    let messages_data = waiting.map(|waiting| {
        let full = format!("{} waiting", count(waiting.count, "message", "messages"));
        let short = waiting.count.to_string();
        let widths = (PILL_CHROME + wide(&full), PILL_CHROME + wide(&short));
        (waiting, full, short, widths)
    });

    let fitted = fit(
        width,
        agents_data.as_ref().map(|(_, _, _, w)| *w),
        todo_data.as_ref().map(|(_, _, _, _, _, w)| *w),
        messages_data.as_ref().map(|(_, _, _, w)| *w),
    );
    let padding_x = if fitted.tight {
        INLINE_GAP
    } else {
        CHAT_BUBBLE_PADDING_X
    };
    let row_gap = if fitted.tight { INLINE_GAP_TIGHT } else { INLINE_GAP };

    let agents_pill = agents_data.map(|(helpers, full, short, _)| {
        let hint = fitted.agents_short.then(|| full.clone());
        let blocked = p.blocked;
        let has_need = helpers.need.is_some();
        let need_len = helpers.need.as_ref().map_or(0, String::len);
        let shown = full.clone();
        chip(
            format!("chat-helpers-{pane}"),
            &icons::LAYERS,
            full,
            hint,
            padding_x,
            move |font, ink| match fitted.agents_short {
                true => text(short).font(font).color(if has_need { blocked } else { ink }),
                false => {
                    let span = (need_len > 0).then(|| {
                        let start = shown.len() - need_len;
                        Span::new(start, shown.len()).color(blocked)
                    });
                    rich(shown, span.into_iter().collect()).font(font).color(ink)
                }
            },
            |button| button.on_press(|app: &mut App| app[&STORE].show_tab(PanelTab::Agents)),
            k,
        )
    });

    let todo_pill = todo_data.map(|(todo, shown_what, full, label, dot_place, _)| {
        let is_cut = fitted.todo != TodoFit::Full || shown_what != todo.what;
        let hint = is_cut.then_some(full);
        let place = todo.place.clone();
        let (pane, step) = (pane.to_owned(), todo.clone());
        let mut el = chip(
            format!("chat-todo-{pane}"),
            &icons::VIEW_LIST,
            label,
            hint,
            padding_x,
            move |font, ink| match fitted.todo {
                TodoFit::Full => row()
                    .gap(INLINE_GAP_TIGHT)
                    .center_y()
                    .child(text(shown_what).font(font).color(ink))
                    .child(text(dot_place).font(font).color(ink)),
                TodoFit::Cut(_) => row()
                    .gap(INLINE_GAP_TIGHT)
                    .center_y()
                    .shrink()
                    .min_w(0.0)
                    .child(text(shown_what).font(font).color(ink).truncate().shrink().min_w(0.0))
                    .child(text(dot_place).font(font).color(ink)),
                TodoFit::Bare => text(place).font(font).color(ink),
            },
            move |button| {
                button.on_press(move |app: &mut App, tx: &mut Tx| {
                    show_step(app, &pane, &step.step, step.folded.as_deref(), tx)
                })
            },
            k,
        );
        if let TodoFit::Cut(room) = fitted.todo {
            el = el.max_w(room);
        }
        el
    });

    let messages_pill = messages_data.map(|(waiting, full, short, _)| {
        let hint = fitted.messages_short.then(|| full.clone());
        let shown = if fitted.messages_short { short } else { full.clone() };
        let pane_toggle = pane.to_owned();
        chip(
            waiting::trigger_key(pane),
            &icons::MESSAGE_SQUARE,
            full,
            hint,
            padding_x,
            move |font, ink| text(shown).font(font).color(ink),
            move |button| {
                button
                    .expanded(waiting.is_open)
                    .on_press(move |app: &mut App| waiting::toggle(app, &pane_toggle))
            },
            k,
        )
    });

    let line = row()
        .key(format!("chat-progress-{pane}"))
        .transition(fade())
        .w_full()
        .center_y()
        .clip_x()
        .gap(row_gap);
    Some(line.children(agents_pill).children(todo_pill).children(messages_pill))
}

#[allow(clippy::too_many_arguments)]
fn chip(
    key: String,
    glyph: &'static Icon,
    label: String,
    hint: Option<String>,
    padding_x: f32,
    content: impl FnOnce(TextStyle, Color) -> El + 'static,
    configure: impl FnOnce(Button) -> Button,
    k: &Kit,
) -> El {
    let mut button = pill(label, false)
        .control_size(ControlSize::ExtraLarge)
        .leading_with(move |ink| icon(glyph, SIZE_ICON_SM).color(ink))
        .label_with(content);
    if let Some(hint) = hint {
        button = button.help(hint);
    }
    configure(button)
        .build(k)
        .key(key)
        .px(padding_x)
        .radius(BUTTON_HEIGHT / 2.0)
        .preserve_focus_on_press(true)
}

#[cfg(test)]
mod tests {
    use vibest_api::types::SessionStepKind;

    use super::*;
    use crate::cards::{self, TodoState};
    use crate::turns::Step;

    #[test]
    fn narrowing_cuts_todo_name_first_then_agents_number_then_messages_number() {
        let agents = Some((200.0, 56.0));
        let todo = Some((220.0, 110.0, 86.0));
        let messages = Some((190.0, 64.0));
        let gaps = 2.0 * INLINE_GAP;

        assert_eq!(
            fit(200.0 + 220.0 + 190.0 + gaps, agents, todo, messages),
            Fit {
                agents_short: false,
                todo: TodoFit::Full,
                messages_short: false,
                tight: false,
            }
        );

        assert_eq!(
            fit(200.0 + 150.0 + 190.0 + gaps, agents, todo, messages),
            Fit {
                agents_short: false,
                todo: TodoFit::Cut(150.0),
                messages_short: false,
                tight: false,
            }
        );

        assert_eq!(
            fit(200.0 + 95.0 + 190.0 + gaps, agents, todo, messages),
            Fit {
                agents_short: false,
                todo: TodoFit::Bare,
                messages_short: false,
                tight: false,
            }
        );

        assert_eq!(
            fit(200.0 + 85.0 + 190.0 + gaps, agents, todo, messages),
            Fit {
                agents_short: true,
                todo: TodoFit::Bare,
                messages_short: false,
                tight: false,
            }
        );

        assert_eq!(
            fit(56.0 + 86.0 + 190.0 + gaps, agents, todo, messages),
            Fit {
                agents_short: true,
                todo: TodoFit::Bare,
                messages_short: false,
                tight: false,
            }
        );

        assert_eq!(
            fit(56.0 + 86.0 + 189.0 + gaps, agents, todo, messages),
            Fit {
                agents_short: true,
                todo: TodoFit::Bare,
                messages_short: true,
                tight: false,
            }
        );

        assert_eq!(
            fit(56.0 + 86.0 + 64.0 + gaps, agents, todo, messages),
            Fit {
                agents_short: true,
                todo: TodoFit::Bare,
                messages_short: true,
                tight: false,
            }
        );

        assert_eq!(
            fit(183.0, agents, todo, messages),
            Fit {
                agents_short: true,
                todo: TodoFit::Bare,
                messages_short: true,
                tight: true,
            }
        );
    }

    #[test]
    fn narrowing_handles_partial_pill_sets_in_the_same_order() {
        let agents = Some((200.0, 56.0));
        let todo = Some((220.0, 110.0, 86.0));
        let messages = Some((190.0, 64.0));

        assert_eq!(
            fit(200.0 + 120.0 + INLINE_GAP, agents, todo, None),
            Fit {
                agents_short: false,
                todo: TodoFit::Cut(120.0),
                messages_short: false,
                tight: false,
            }
        );
        assert_eq!(
            fit(200.0 + 80.0 + INLINE_GAP, agents, todo, None),
            Fit {
                agents_short: true,
                todo: TodoFit::Bare,
                messages_short: false,
                tight: false,
            }
        );

        assert_eq!(
            fit(250.0 + INLINE_GAP, agents, None, messages),
            Fit {
                agents_short: true,
                todo: TodoFit::Bare,
                messages_short: false,
                tight: false,
            }
        );
        assert_eq!(
            fit(200.0 + INLINE_GAP, agents, None, messages),
            Fit {
                agents_short: true,
                todo: TodoFit::Bare,
                messages_short: true,
                tight: false,
            }
        );

        assert_eq!(
            fit(100.0 + 190.0 + INLINE_GAP, None, todo, messages),
            Fit {
                agents_short: false,
                todo: TodoFit::Bare,
                messages_short: false,
                tight: false,
            }
        );
        assert_eq!(
            fit(80.0 + 190.0 + INLINE_GAP, None, todo, messages),
            Fit {
                agents_short: false,
                todo: TodoFit::Bare,
                messages_short: true,
                tight: false,
            }
        );

        assert_eq!(
            fit(100.0, None, None, messages),
            Fit {
                agents_short: false,
                todo: TodoFit::Bare,
                messages_short: true,
                tight: false,
            }
        );
    }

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
                reason: None,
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
