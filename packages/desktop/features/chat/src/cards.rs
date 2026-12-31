//! What an agent's question, plan and list of to-dos say, read from what each program itself records of them.

use serde::de::DeserializeOwned;
use serde_json::Value;
use vibest_api::types::{
    AgyAskQuestionInput, AgyAskQuestionOutput, AgyUpdateStepsInput, ClaudeAskUserQuestionInput,
    ClaudeAskUserQuestionOutput, ClaudeExitPlanModeInput, ClaudeExitPlanModeOutput, ClaudeTodoWriteInput,
    GrokAskQuestionInput, GrokAskQuestionOutput, GrokCreatePlanInput, GrokTodosOutput, OpenCodeQuestionInput,
    OpenCodeQuestionOutput, OpenCodeTodoWriteInput, PiTodoOutput, SessionMessagePart as Part,
};

/// The most letters of a to-do that a line says.
const TODO_LETTERS: usize = 60;

/// A step that is for the person.
#[derive(Clone, Debug, PartialEq)]
pub enum Card {
    Questions {
        asked: Vec<Question>,
        /// What the person wrote in place of answering them.
        response: Option<String>,
    },
    /// Its text, as Markdown; None where only the whole message has it.
    Plan(Option<String>),
    Todos(Vec<Todo>),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Question {
    pub words: String,
    pub choices: Vec<String>,
    /// What the person chose, and last their own words; empty where they did not answer, None where nothing says it.
    pub chosen: Option<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Todo {
    pub text: String,
    pub state: TodoState,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TodoState {
    Open,
    Now,
    Done,
    Cancelled,
}

/// The card of a tool of this harness; None for any other tool, and for data that is not of its type.
pub fn card(harness: &str, tool: &str, input: &Value, output: &Value) -> Option<Card> {
    match (harness, tool) {
        ("claude", "AskUserQuestion") => claude_questions(input, output),
        ("opencode", "question") => opencode_questions(input, output),
        ("grok", "AskQuestion") => grok_questions(input, output),
        ("agy", "ask_question") => agy_questions(input, output),
        ("claude", "ExitPlanMode") | ("grok", "CreatePlan") => Some(Card::Plan(plan(tool, input, output))),
        _ => todos(harness, tool, input, output).map(Card::Todos),
    }
}

/// What only the whole message has of a card: the text of a plan, or an answer that is there in the program's own words
/// alone.
pub fn text_of(part: &Part) -> Option<String> {
    match part {
        Part::DynamicTool(step) => plan(&step.tool_name, &step.input, &Value::Null),
        Part::DynamicTool3(step) => {
            let words = || step.output.as_str().map(String::from);
            plan(&step.tool_name, &step.input, &step.output).or_else(words)
        }
        Part::DynamicTool4(step) => plan(&step.tool_name, &step.input, &Value::Null),
        Part::DynamicTool5(step) => plan(&step.tool_name, &step.input, &Value::Null),
        _ => None,
    }
}

fn read<T: DeserializeOwned>(value: &Value) -> Option<T> {
    T::deserialize(value).ok()
}

/// What a program recorded, where it did; None for data that is not of its type.
fn recorded<T: DeserializeOwned>(output: &Value) -> Option<Option<T>> {
    match output {
        Value::Null => Some(None),
        output => read(output).map(Some),
    }
}

/// The person may have changed the plan before they agreed: then the output has theirs.
fn plan(tool: &str, input: &Value, output: &Value) -> Option<String> {
    match tool {
        "ExitPlanMode" => {
            let agreed = read::<ClaudeExitPlanModeOutput>(output).and_then(|output| output.plan);
            agreed.or_else(|| read::<ClaudeExitPlanModeInput>(input)?.plan)
        }
        "CreatePlan" => read::<GrokCreatePlanInput>(input)?.plan,
        _ => None,
    }
}

fn question(words: String, choices: impl Iterator<Item = String>, chosen: Option<Vec<String>>) -> Question {
    Question {
        words,
        choices: choices.collect(),
        chosen: chosen.map(|chosen| chosen.into_iter().filter(|words| !words.is_empty()).collect()),
    }
}

fn claude_questions(input: &Value, output: &Value) -> Option<Card> {
    let input: ClaudeAskUserQuestionInput = read(input)?;
    let output: Option<ClaudeAskUserQuestionOutput> = recorded(output)?;
    let asked = input.questions.into_iter().map(|asked| {
        let chosen = output.as_ref().map(|output| {
            let notes = output.annotations.get(&asked.question);
            let notes = notes.and_then(|about| about.notes.clone());
            output
                .answers
                .get(&asked.question)
                .cloned()
                .into_iter()
                .chain(notes)
                .collect()
        });
        question(
            asked.question,
            asked.options.into_iter().map(|option| option.label),
            chosen,
        )
    });
    Some(Card::Questions {
        asked: asked.collect(),
        response: output.and_then(|output| output.response),
    })
}

fn opencode_questions(input: &Value, output: &Value) -> Option<Card> {
    let input: OpenCodeQuestionInput = read(input)?;
    let output: Option<OpenCodeQuestionOutput> = recorded(output)?;
    let asked = input.questions.into_iter().enumerate().map(|(at, asked)| {
        let chosen = output
            .as_ref()
            .map(|output| output.answers.get(at).cloned().unwrap_or_default());
        question(
            asked.question,
            asked.options.into_iter().map(|option| option.label),
            chosen,
        )
    });
    Some(Card::Questions {
        asked: asked.collect(),
        response: None,
    })
}

fn grok_questions(input: &Value, output: &Value) -> Option<Card> {
    let input: GrokAskQuestionInput = read(input)?;
    let output: Option<GrokAskQuestionOutput> = recorded(output)?;
    let asked = input.questions.into_iter().map(|asked| {
        let chosen = output.as_ref().map(|output| {
            let answer = output.answers.iter().find(|answer| answer.question == asked.prompt);
            let words = answer.into_iter();
            words
                .flat_map(|answer| answer.chosen.iter().chain(&answer.freeform_text))
                .cloned()
                .collect()
        });
        question(
            asked.prompt,
            asked.options.into_iter().map(|option| option.label),
            chosen,
        )
    });
    Some(Card::Questions {
        asked: asked.collect(),
        response: None,
    })
}

fn agy_questions(input: &Value, output: &Value) -> Option<Card> {
    let input: AgyAskQuestionInput = read(input)?;
    let output: Option<AgyAskQuestionOutput> = recorded(output)?;
    let asked = input.questions.into_iter().enumerate().map(|(at, asked)| {
        let chosen = output
            .as_ref()
            .map(|output| output.answers.get(at).cloned().flatten().into_iter().collect());
        question(asked.question, asked.options.into_iter(), chosen)
    });
    Some(Card::Questions {
        asked: asked.collect(),
        response: None,
    })
}

/// `status` is the word of any of the programs.
fn to_do(text: String, status: &str) -> Todo {
    let state = match status {
        "in_progress" => TodoState::Now,
        "completed" | "done" => TodoState::Done,
        "cancelled" => TodoState::Cancelled,
        _ => TodoState::Open,
    };
    Todo { text, state }
}

fn todos(harness: &str, tool: &str, input: &Value, output: &Value) -> Option<Vec<Todo>> {
    let todos: Vec<Todo> = match (harness, tool) {
        ("claude", "TodoWrite") => {
            let list = read::<ClaudeTodoWriteInput>(input)?.todos.into_iter();
            list.map(|each| to_do(each.content, &each.status.to_string())).collect()
        }
        ("opencode", "todowrite") => {
            let list = read::<OpenCodeTodoWriteInput>(input)?.todos.into_iter();
            list.map(|each| to_do(each.content, &each.status.to_string())).collect()
        }
        ("grok", "UpdateTodos" | "ReadTodos") => {
            let list = read::<GrokTodosOutput>(output)?.todos.into_iter();
            list.map(|each| to_do(each.content, &each.status.to_string())).collect()
        }
        ("agy", "update_steps") => {
            let list = read::<AgyUpdateStepsInput>(input)?.steps.into_iter();
            list.map(|each| to_do(each.title, &each.status.to_string())).collect()
        }
        ("pi", "todo") => {
            let list = read::<PiTodoOutput>(output)?.todos.into_iter();
            list.map(|each| to_do(each.text, if each.done { "done" } else { "pending" }))
                .collect()
        }
        _ => return None,
    };
    Some(todos)
}

impl Card {
    /// What the line of the step says.
    pub fn title(&self) -> String {
        match self {
            Self::Questions { .. } => "Question".into(),
            Self::Plan(_) => "Plan".into(),
            Self::Todos(_) => self.todo().map_or_else(
                || "To-dos".into(),
                |(what, place)| {
                    let line = what.lines().next().unwrap_or_default();
                    let short: String = match line.chars().count() > TODO_LETTERS {
                        true => line.chars().take(TODO_LETTERS - 1).chain(['…']).collect(),
                        false => line.into(),
                    };
                    format!("To-dos · {short} · {place}")
                },
            ),
        }
    }

    /// What the person answered, in one line; None where they did not.
    pub fn answer(&self) -> Option<String> {
        let Self::Questions { asked, response } = self else {
            return None;
        };
        let chosen = asked.iter().filter_map(|asked| asked.chosen.as_ref()).flatten();
        let words: Vec<&str> = chosen.chain(response).map(String::as_str).collect();
        let line = words.join(", ").split_whitespace().collect::<Vec<_>>().join(" ");
        (!line.is_empty()).then_some(line)
    }

    /// The to-do the agent is at, or comes to next, and its place, as "2 of 5"; None where none is open.
    pub fn todo(&self) -> Option<(String, String)> {
        let Self::Todos(todos) = self else { return None };
        let first = |state| todos.iter().position(|todo| todo.state == state);
        let at = first(TodoState::Now).or_else(|| first(TodoState::Open))?;
        Some((todos[at].text.clone(), format!("{} of {}", at + 1, todos.len())))
    }
}

impl Todo {
    pub fn line(&self) -> String {
        let mark = match self.state {
            TodoState::Open => "○",
            TodoState::Now => "→",
            TodoState::Done => "✓",
            TodoState::Cancelled => "✕",
        };
        format!("{mark} {}", self.text)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// The cards of the examples that the readers of vibestd are held to.
    fn examples(harness: &str, tool: &str) -> Vec<Card> {
        let examples = include_str!("../../../../plugin-harnesses/test/fixtures/harness-tools.json");
        let examples: Vec<Value> = serde_json::from_str(examples).unwrap();
        let of_tool = examples
            .iter()
            .filter(|each| each["harness"] == harness && each["toolName"] == tool);
        let cards = of_tool.map(|each| card(harness, tool, &each["input"], &each["output"]).unwrap());
        cards.collect()
    }

    #[test]
    fn a_question_of_every_program_has_its_options_and_what_was_chosen() {
        let own = "In the cart, as \"about Friday\"";
        let asks = |words: &str, choices: [&str; 2], chosen: &[&str]| Question {
            words: words.into(),
            choices: choices.map(String::from).to_vec(),
            chosen: Some(chosen.iter().map(|words| words.to_string()).collect()),
        };
        let where_ = asks(
            "Where should the delivery day show?",
            ["On the invoice", "At the checkout"],
            &[own],
        );
        let skipped = asks("Whom do we tell?", ["The shop", "The warehouse"], &[]);
        let asked = vec![where_, skipped];
        for (harness, tool, answer) in [
            (
                "claude",
                "AskUserQuestion",
                "At the checkout, Say \"about\" before the day, The shop, The warehouse",
            ),
            ("opencode", "question", "Blue, Small, A bath"),
            ("grok", "AskQuestion", "Blue"),
            ("agy", "ask_question", "At the checkout, The shop, The warehouse"),
        ] {
            let cards = examples(harness, tool);
            let [chosen, in_own_words] = cards.as_slice() else {
                panic!("{harness}")
            };
            assert_eq!(chosen.title(), "Question");
            assert_eq!(chosen.answer().as_deref(), Some(answer), "{harness}");
            assert_eq!(in_own_words.answer().as_deref(), Some(own), "{harness}");
            let (asked, response) = (asked.clone(), None);
            assert_eq!(in_own_words, &Card::Questions { asked, response }, "{harness}");
        }
    }

    #[test]
    fn a_plan_of_every_program_has_its_text_once_the_whole_message_is_there() {
        for (harness, tool) in [("claude", "ExitPlanMode"), ("grok", "CreatePlan")] {
            let cards = examples(harness, tool);
            let [Card::Plan(Some(plan))] = cards.as_slice() else {
                panic!("{harness}")
            };
            assert!(plan.starts_with("# Show the delivery day"), "{harness}");
            let listed = card(harness, tool, &Value::Null, &Value::Null);
            assert_eq!(listed, Some(Card::Plan(None)), "{harness}");
        }
        let (input, output) = (json!({ "plan": "# Wait" }), json!({ "plan": "# Wait less" }));
        assert_eq!(plan("ExitPlanMode", &input, &output).as_deref(), Some("# Wait less"));
        assert_eq!(plan("ExitPlanMode", &input, &Value::Null).as_deref(), Some("# Wait"));
    }

    #[test]
    fn the_to_dos_of_every_program_say_which_one_is_open() {
        for (harness, tool, mark) in [
            ("claude", "TodoWrite", "→"),
            ("opencode", "todowrite", "→"),
            ("grok", "UpdateTodos", "→"),
            ("grok", "ReadTodos", "→"),
            ("agy", "update_steps", "→"),
            ("pi", "todo", "○"),
        ] {
            let cards = examples(harness, tool);
            let [card] = cards.as_slice() else { panic!("{harness}") };
            assert_eq!(card.title(), "To-dos · Measure the checkout · 2 of 3", "{harness}");
            let Card::Todos(todos) = card else { panic!("{harness}") };
            let lines: Vec<String> = todos.iter().map(Todo::line).collect();
            let now = format!("{mark} Measure the checkout");
            assert_eq!(
                lines,
                ["✓ Ask for all stock at once", &now, "○ Tell the shop"],
                "{harness}"
            );
        }
    }

    #[test]
    fn what_the_person_wrote_in_place_of_answering_is_the_answer() {
        let asked = json!({ "questions": [{ "question": "Where?", "options": [{ "label": "Here" }] }] });
        let of_claude = |output: Value| card("claude", "AskUserQuestion", &asked, &output).unwrap();
        let chosen = |card: &Card| match card {
            Card::Questions { asked, .. } => asked[0].chosen.clone(),
            _ => panic!("{card:?}"),
        };
        assert_eq!(chosen(&of_claude(Value::Null)), None, "it still asks");
        let wrote = of_claude(json!({ "questions": [], "answers": {}, "response": "Neither.\nAsk the shop." }));
        assert_eq!(chosen(&wrote), Some(vec![]));
        assert_eq!(wrote.answer().as_deref(), Some("Neither. Ask the shop."));
    }

    #[test]
    fn an_answer_that_is_there_in_words_alone_is_read_with_the_whole_message() {
        let part = |tool: &str, input: Value| -> Part {
            let facts = json!({ "vibest": { "ref": "r", "size": 1, "title": "" } });
            let part = json!({ "type": "dynamic-tool", "toolName": tool, "toolCallId": "c", "input": input,
                "state": "output-available", "output": "They said: here.", "callProviderMetadata": facts });
            serde_json::from_value(part).unwrap()
        };
        let asked = part(
            "ask_question",
            json!({ "questions": [{ "question": "Where?", "options": ["Here"] }] }),
        );
        assert_eq!(text_of(&asked).as_deref(), Some("They said: here."));
        let planned = part("ExitPlanMode", json!({ "plan": "# Wait" }));
        assert_eq!(text_of(&planned).as_deref(), Some("# Wait"));
    }

    #[test]
    fn a_long_or_multiline_todo_stays_whole_for_the_pill_and_shortens_only_in_the_title() {
        let long = "Check every single picture in light and dark mode across all panes\nand verify spacing";
        let card = Card::Todos(vec![Todo {
            text: long.into(),
            state: TodoState::Now,
        }]);
        assert_eq!(card.todo(), Some((long.into(), "1 of 1".into())));
        let title = card.title();
        assert!(title.starts_with("To-dos · Check every single picture"));
        assert!(title.ends_with("… · 1 of 1"));
        assert!(!title.contains('\n'));
    }

    #[test]
    fn a_tool_of_another_program_and_data_of_another_type_have_no_card() {
        let asked = json!({ "questions": [{ "question": "Where?", "options": ["Here"] }] });
        assert_eq!(card("pi", "question", &asked, &Value::Null), None);
        assert_eq!(card("claude", "AskUserQuestion", &asked, &Value::Null), None);
        assert_eq!(card("claude", "TodoWrite", &Value::Null, &Value::Null), None);
        assert_eq!(card("agy", "ask_question", &asked, &json!({ "answers": "Here" })), None);
    }
}
