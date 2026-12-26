//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/step.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's elements, and the log of its kit; a step is its line, and only what is for the person opens.
//!
//! A step of the agent: one line with what it did, how long it took and what came of it. A question, a plan and a list of
//! to-dos open to what they say.

use std::sync::Arc;

use rune::{El, Icon, col, row, text};
use rune_kit::diff::{DiffState, parse};
use rune_kit::{AnsiLog, AnsiLogView, Kit};
use serde_json::Value;
use vibest_api::types::{SessionStepKind as Kind, SessionTranscriptPart as Part};
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::chat::duration;
use vibest_state::model::{ThemeColor, shown_status, status_label_of};
use vibest_ui::apps::{Badge, row_of, tile};
use vibest_ui::changed::line_counts;
use vibest_ui::icons;
use vibest_ui::parts::{status_word, themed, tone};
use vibest_ui::style::{BODY, BODY_MEDIUM, CARD_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS};
use vibest_ui::theme::Palette;

use crate::conversation::head_key;
use crate::line::{self, Drawing, SOURCE, Strip, markdown};
use crate::turns::{PLAN, Step, StepState};

/// The most room a text and a diff take before they scroll.
const OUTPUT_MAX: f32 = 320.0;
pub const DIFF_MAX: f32 = 360.0;
const AGENT_TILE: f32 = 22.0;
/// A step that took less does not say so.
const WORTH_SAYING: i64 = 1000;

/// What an opened line shows.
#[derive(Default)]
pub struct Shown {
    /// The part it was made of.
    from: Option<Arc<Part>>,
    /// None while that is read for the first time.
    said: Option<Said>,
    /// What the person chose, where it asked them.
    pub answer: Option<String>,
}

#[derive(Debug, PartialEq)]
enum Said {
    /// Each question, and below it what the person chose. Its choices, where the harness does not say what that was.
    Asked(Vec<(String, String)>),
    Plan(String),
    Words(String),
}

impl Shown {
    /// Takes the part as it was read; false when it is the one that is shown.
    pub fn take(&mut self, part: &Arc<Part>) -> bool {
        let is_new = self.from.as_ref().is_none_or(|from| !Arc::ptr_eq(from, part));
        if is_new {
            self.read(&serde_json::to_value(&**part).unwrap_or_default());
            self.from = Some(part.clone());
        }
        is_new
    }

    fn read(&mut self, part: &Value) {
        let questions = questions(part);
        let answers: Vec<&str> = questions.iter().filter_map(|asked| asked.answer.as_deref()).collect();
        self.answer = (!answers.is_empty()).then(|| answers.join(", "));
        self.said = Some(said(part, questions));
    }

    pub fn is_read(&self) -> bool {
        self.said.is_some()
    }
}

struct Question {
    words: String,
    choices: String,
    answer: Option<String>,
}

/// What a step says to the person, and not what its harness wrote for the model about it.
fn said(part: &Value, questions: Vec<Question>) -> Said {
    let output = match &part["errorText"] {
        Value::Null => words_of(&part["output"]),
        why => words_of(why),
    };
    let title = part["callProviderMetadata"]["vibest"]["title"].as_str();
    if !questions.is_empty() {
        let asked = questions.into_iter().map(|asked| {
            let below = match asked.answer {
                Some(answer) => answer,
                None if output.is_empty() => asked.choices,
                None => "Not answered".into(),
            };
            (asked.words, below)
        });
        return Said::Asked(asked.collect());
    }
    match part["input"]["plan"].as_str() {
        Some(plan) => Said::Plan(plan.into()),
        None if title.is_some_and(|title| title.starts_with(PLAN)) => Said::Plan(output),
        None => Said::Words(output),
    }
}

/// The questions a harness was given to ask, each with its choices and what the person chose.
fn questions(part: &Value) -> Vec<Question> {
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let said = |value: &Value| {
        let words = ["question", "prompt", "label"]
            .iter()
            .find_map(|key| value[*key].as_str());
        words.or(value.as_str()).unwrap_or_default().to_owned()
    };
    let output = part["output"].as_str().unwrap_or_default();
    let questions = list(&part["input"]["questions"]).into_iter().enumerate();
    let questions = questions.map(|(at, question)| {
        let words = said(&question);
        let choices = list(&question["options"]);
        let choices: Vec<String> = choices.iter().map(|choice| format!("• {}", said(choice))).collect();
        Question {
            answer: answer_of(output, at, &words),
            choices: choices.join("\n"),
            words,
        }
    });
    questions.collect()
}

/// What the person chose, where the output has it as `"Where?"="Here"` (Claude Code, OpenCode, Grok Build) or in a line
/// `A1: Here` (Antigravity).
fn answer_of(output: &str, at: usize, question: &str) -> Option<String> {
    let line = format!("A{}: ", at + 1);
    let answer = match output.split_once(&format!("\"{question}\"=\"")) {
        Some((_, rest)) => rest.split('"').next(),
        None => output.lines().find_map(|text| text.trim_start().strip_prefix(&line)),
    };
    let answer = answer?.split_whitespace().collect::<Vec<_>>().join(" ");
    (!matches!(answer.as_str(), "" | "Unanswered" | "User Skipped")).then_some(answer)
}

/// A text as it is, and anything else as its JSON.
fn words_of(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        value => serde_json::to_string_pretty(value).unwrap_or_default(),
    }
}

/// A patch as a diff; None when the text is no patch.
pub fn patch(text: &str) -> Option<DiffState> {
    let files = parse(text);
    let mut diff = DiffState::default();
    diff.set_files(files);
    (diff.row_count() > diff.files().len()).then_some(diff)
}

/// What a step's line says: a verb, what it did it to, and where.
struct Words<'a> {
    glyph: &'static Icon,
    verb: &'static str,
    object: &'a str,
    is_code: bool,
    folder: &'a str,
}

fn words(step: &Step) -> Words<'_> {
    let title = step.title.as_str();
    let (folder, name) = title.rsplit_once('/').unwrap_or(("", title));
    let (glyph, verb, object, is_code, folder) = match step.kind {
        Kind::Command => (&icons::TERMINAL, "", title, true, ""),
        Kind::Edit => (&icons::SQUARE_PEN, "", name, true, folder),
        Kind::Read => (&icons::FILE_TEXT, "Read", name, true, folder),
        Kind::Search => (&icons::SEARCH, "Searched", title, true, ""),
        Kind::Web => (&icons::GLOBE, "Looked up", title, false, ""),
        Kind::Agent | Kind::Other => (&icons::WRENCH, "", title, false, ""),
    };
    let verb = if title.is_empty() && verb.is_empty() {
        "Used a tool"
    } else {
        verb
    };
    Words {
        glyph,
        verb,
        object,
        is_code,
        folder,
    }
}

impl Drawing<'_> {
    pub fn step(&self, key: &str, step: &Step) -> El {
        if let Some((machine, id)) = &step.agent {
            return self.agent(key, machine, id, &step.title);
        }
        let p = self.p;
        let words = words(step);
        let part = |words: &str, tone| text(words).font(BODY).color(tone).truncate();
        let object = part(words.object, p.foreground).font(if words.is_code { SOURCE } else { BODY });
        // Where there is no room for all of it, the folder goes before the name is cut.
        let verb = (!words.verb.is_empty()).then(|| part(words.verb, p.muted).shrink_by(0.0));
        let folder = (!words.folder.is_empty()).then(|| part(words.folder, p.dim).shrink_by(1000.0));
        let strip = Strip {
            key,
            glyph: words.glyph,
            is_running: step.state == StepState::Running,
            name: [words.verb, words.object].join(" ").trim().into(),
            words: row()
                .gap(INLINE_GAP)
                .center_y()
                .children(verb)
                .child(object.shrink().min_w(0.0))
                .children(folder),
            end: self.end(step),
            opens: step.opens(),
        };
        let files = self.files(&step.files);
        let files = files.map(|files| self.below(files.pt(INLINE_GAP_TIGHT)));
        self.opening(strip, || self.shown(&step.part)).children(files)
    }

    /// What came of a step and how long it took, at the right end of its line.
    fn end(&self, step: &Step) -> Option<El> {
        let p = self.p;
        let say = |words: String, tone| text(words).font(META).color(tone);
        let came = match (step.state, step.exit_code) {
            (StepState::Failed, Some(code)) => Some(say(format!("exit {code}"), themed(ThemeColor::Ansi1, p))),
            (StepState::Failed, None) => Some(say("failed".into(), themed(ThemeColor::Ansi1, p))),
            (StepState::Stopped, _) => Some(say("stopped".into(), p.muted)),
            _ => None,
        };
        let came: Vec<El> = came
            .into_iter()
            .chain(line_counts(step.lines.0, step.lines.1, p))
            .collect();
        let ended_at = match step.state {
            StepState::Running => Some(now()),
            _ => step.ended_at,
        };
        let took = step.started_at.zip(ended_at).map(|(from, to)| to - from);
        let took = took.filter(|took| *took >= WORTH_SAYING).map(|took| {
            let dot = if came.is_empty() { "" } else { "· " };
            say(format!("{dot}{}", duration(took)), p.muted)
        });
        let has_words = !came.is_empty() || took.is_some();
        has_words.then(|| row().gap(INLINE_GAP_TIGHT).center_y().children(came).children(took))
    }

    /// What an opened line shows, once it is read.
    fn shown(&self, part: &str) -> Option<El> {
        let p = self.p;
        let said = self.page.shown.get(part)?.said.as_ref()?;
        Some(match said {
            Said::Asked(questions) => {
                let questions = questions.iter().map(|(question, below)| {
                    let below = (!below.is_empty()).then(|| line::words(below).color(p.foreground));
                    let question = line::words(question).color(p.muted);
                    col().w_full().child(question).children(below)
                });
                col().w_full().gap(INLINE_GAP).children(questions)
            }
            Said::Plan(plan) => {
                let key = format!("opened-{part}");
                markdown(self.app, self.pane, &key, plan, p.foreground, false, self.k)
            }
            Said::Words(words) if words.is_empty() => text("No output").font(META).color(p.muted),
            Said::Words(words) => line::words(words).color(p.foreground),
        })
    }

    /// An agent it started: a card that is as alive as the agent.
    fn agent(&self, key: &str, machine: &str, id: &str, title: &str) -> El {
        let p = self.p;
        let mut sessions = self.app[&STORE].snapshot().state.sessions.iter();
        let session = sessions.find(|session| session.is(machine, id) || (machine.is_empty() && session.id() == id));
        let status = session.map(shown_status);
        let harness = session.map_or("", |session| session.session.harness.as_str());
        let badge = status.filter(|status| status_label_of(*status).is_some());
        let badge = badge.map(|status| Badge {
            state: tone(status, p),
            ring: p.background,
            waits: false,
        });
        let title = text(title).font(BODY_MEDIUM).color(p.foreground).truncate();
        let card = row()
            .key(head_key(key))
            .w_full()
            .px(CARD_INSET_X)
            .py(INLINE_GAP)
            .gap(INLINE_GAP)
            .center_y()
            .radius(RADIUS)
            .border(1.0, p.border)
            .child(tile(row_of(harness), AGENT_TILE, badge, self.k))
            .child(title.grow(1.0).shrink().min_w(0.0))
            .children(status.and_then(|status| status_word(status, p)));
        let card = match session {
            Some(session) => {
                let (machine, id) = (session.environment_id().to_owned(), session.id().to_owned());
                card.label(format!("Open {}", session.session.title))
                    .focusable(true)
                    .hover_fill(p.hover)
                    .on_press(move |app: &mut App| app[&STORE].open_session(&machine, &id))
            }
            None => card,
        };
        col().w_full().py(INLINE_GAP_TIGHT).child(card)
    }
}

/// What a request is about, in a frame.
pub fn output(name: &str, said: &AnsiLog, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let said = AnsiLogView::new(said)
        .style(SOURCE)
        .wrap_anywhere(true)
        .plain()
        .pad_x(0.0)
        .pad_y(0.0)
        .max_height(OUTPUT_MAX)
        .stick_bottom(true)
        .scroll_bar()
        .label("Output");
    let frame = col()
        .w_full()
        .px(CARD_INSET_X)
        .py(INLINE_GAP)
        .radius(RADIUS)
        .border(1.0, p.border)
        .fill(p.canvas)
        .clip_rounded(RADIUS)
        .child(said.build(k).key(format!("chat-output-{name}")));
    col().w_full().pt(INLINE_GAP_TIGHT).pb(INLINE_GAP).child(frame)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn shown(part: &Value) -> Shown {
        let mut shown = Shown::default();
        shown.read(part);
        shown
    }

    #[test]
    fn a_question_without_an_answer_shows_what_is_asked() {
        let asked = |options: Value, output: &str| {
            let asked = json!({ "question": "Where should it show?", "options": options });
            shown(&json!({ "input": { "questions": [asked] }, "output": output })).said
        };
        let below = |words: &str| Some(Said::Asked(vec![("Where should it show?".into(), words.into())]));
        let choices = below("• In the cart\n• At the checkout");
        assert_eq!(asked(json!(["In the cart", "At the checkout"]), ""), choices);
        let labels = json!([{ "label": "In the cart" }, { "label": "At the checkout" }]);
        assert_eq!(asked(labels, ""), choices);
        assert_eq!(asked(json!(["In the cart"]), "A1: User Skipped"), below("Not answered"));
    }

    #[test]
    fn a_plan_shows_itself_and_other_words_stay_as_they_are() {
        let plan = |title: &str, input: Value| {
            let facts = json!({ "vibest": { "title": title } });
            shown(&json!({ "input": input, "output": "1. Wait", "callProviderMetadata": facts })).said
        };
        assert_eq!(
            plan("Plan", json!({ "plan": "# Wait" })),
            Some(Said::Plan("# Wait".into()))
        );
        assert_eq!(plan("Plan", json!({})), Some(Said::Plan("1. Wait".into())));
        assert_eq!(plan("To-dos · 2 of 3", json!({})), Some(Said::Words("1. Wait".into())));
    }

    #[test]
    fn an_answer_is_what_the_person_chose() {
        let answer = |output: &str| {
            let questions = [json!({ "question": "Where?" }), json!({ "question": "Which day?" })];
            shown(&json!({ "input": { "questions": questions }, "output": output })).answer
        };
        let said = |answers: &str| format!("User has answered your questions: {answers}. You can now continue.");
        let both = Some("At the checkout, Friday, Monday".to_owned());
        assert_eq!(
            answer(&said(r#""Where?"="At the checkout", "Which day?"="Friday, Monday""#)),
            both
        );
        assert_eq!(
            answer("Q1: Where?\nA1: At the checkout\nQ2: Which day?\nA2: Friday, Monday"),
            both
        );
        let one = Some("At the checkout".to_owned());
        assert_eq!(
            answer(&said(r#""Where?"="At the checkout", "Which day?"="Unanswered""#)),
            one
        );
        assert_eq!(answer(""), None, "a harness that does not say it");
        assert_eq!(
            shown(&json!({ "input": { "command": "ls" }, "output": "A1: no" })).answer,
            None
        );
    }
}
