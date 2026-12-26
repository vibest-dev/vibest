//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/step.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's elements, and the log and the diff of its kit; what a step did is read when it is opened.
//!
//! A step of the agent: one line with what it did and what came of it, which opens to the whole of it.

use std::iter::once;
use std::sync::Arc;

use rune::{El, Icon, col, row, text};
use rune_kit::diff::{DiffRowKind, DiffState, DiffView, parse};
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

use crate::conversation::{CHATS, Chats, head_key};
use crate::line::{Drawing, SOURCE, Strip, markdown};
use crate::rows::count;
use crate::turns::{Step, StepState};

/// The most room an output and a diff take before they scroll.
const OUTPUT_MAX: f32 = 320.0;
pub const DIFF_MAX: f32 = 360.0;
/// The kit's rows for the lines left out, and for a file without lines.
const DIFF_GAP: f32 = 32.0;
const DIFF_NOTE: f32 = 40.0;
/// The lines of an output that are shown: its last ones.
const OUTPUT_LINES: usize = 200;
const AGENT_TILE: f32 = 22.0;
/// A command that took less does not say so.
const WORTH_SAYING: i64 = 1000;

/// What an opened line shows.
#[derive(Default)]
pub struct Shown {
    /// The part it was made of; None while that is read for the first time.
    from: Option<Arc<Part>>,
    body: Body,
    /// What the person chose, where it asked them.
    pub answer: Option<String>,
}

#[derive(Default)]
enum Body {
    #[default]
    Nothing,
    /// What the agent thought, as Markdown.
    Words(String),
    Output {
        command: Option<String>,
        log: AnsiLog,
        /// How many lines came before.
        earlier: usize,
    },
    Diff(Box<DiffState>),
}

impl Shown {
    /// Takes the part as it was read; false when it is the one that is shown.
    pub fn take(&mut self, part: &Arc<Part>) -> bool {
        let is_new = self.from.as_ref().is_none_or(|from| !Arc::ptr_eq(from, part));
        if is_new {
            let whole = serde_json::to_value(&**part).unwrap_or_default();
            (self.body, self.answer) = (body_of(&whole), answer_of(&whole));
            self.from = Some(part.clone());
        }
        is_new
    }
}

/// What to show of a part, as vibestd sent it.
fn body_of(part: &Value) -> Body {
    if part["type"] == "reasoning" {
        return Body::Words(words_of(&part["text"]));
    }
    let output = match &part["errorText"] {
        Value::Null => words_of(&part["output"]),
        why => without_code(&words_of(why), &part["callProviderMetadata"]["vibest"]["exitCode"]).into(),
    };
    if part["callProviderMetadata"]["vibest"]["kind"] == "edit"
        && let Some(diff) = patch(&output)
    {
        return Body::Diff(Box::new(diff));
    }
    // A question without its answer: what is asked.
    let output = if output.is_empty() {
        questions(&part["input"])
    } else {
        output
    };
    let (output, earlier) = last_lines(&output, OUTPUT_LINES);
    Body::Output {
        command: part["input"]["command"].as_str().map(String::from),
        log: AnsiLog::parse(output),
        earlier,
    }
}

/// What a failed command said, without the exit code before it: the line of the step says that.
fn without_code<'a>(why: &'a str, exit_code: &Value) -> &'a str {
    let said = why.strip_prefix(&format!("Exit code {exit_code}"));
    said.map_or(why, |said| said.trim_start_matches('\n'))
}

/// The questions a harness was given to ask, each with its choices under it.
fn questions(input: &Value) -> String {
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let said = |value: &Value| {
        let words = ["question", "prompt", "label"]
            .iter()
            .find_map(|key| value[*key].as_str());
        words.or(value.as_str()).unwrap_or_default().to_owned()
    };
    let lines = list(&input["questions"]).into_iter().flat_map(|question| {
        let choices = list(&question["options"]).into_iter();
        once(said(&question)).chain(choices.map(move |choice| format!("• {}", said(&choice))))
    });
    lines.collect::<Vec<_>>().join("\n")
}

/// What the person chose, where the output has it as `"Where?"="Here"` (Claude Code, OpenCode) or in a line `A1: Here`
/// (Antigravity). The answers to several questions stand after each other.
fn answer_of(part: &Value) -> Option<String> {
    let output = part["output"].as_str()?;
    let questions = part["input"]["questions"].as_array()?;
    let answers = questions.iter().enumerate().filter_map(|(at, question)| {
        let asked = format!("\"{}\"=\"", question["question"].as_str()?);
        let line = format!("A{}: ", at + 1);
        let answer = match output.split_once(&asked) {
            Some((_, rest)) => rest.split('"').next(),
            None => output.lines().find_map(|text| text.trim_start().strip_prefix(&line)),
        };
        let answer = answer?.split_whitespace().collect::<Vec<_>>().join(" ");
        (!matches!(answer.as_str(), "" | "Unanswered" | "User Skipped")).then_some(answer)
    });
    let answers = answers.collect::<Vec<_>>().join(", ");
    (!answers.is_empty()).then_some(answers)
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

/// The end of a text, and how many lines come before it.
fn last_lines(text: &str, lines: usize) -> (&str, usize) {
    let text = text.trim_end();
    let before = text.lines().count().saturating_sub(lines);
    let end = before.checked_sub(1);
    let end = end.and_then(|line| text.match_indices('\n').nth(line));
    let start = end.map_or(0, |(at, _)| at + 1);
    (&text[start..], before)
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
        let verb = (!words.verb.is_empty()).then(|| part(words.verb, p.muted));
        let folder = (!words.folder.is_empty()).then(|| part(words.folder, p.dim).shrink().min_w(0.0));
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
            opens: true,
        };
        self.opening(strip, || {
            // Next to a picture its output says nothing: "Read image file".
            match self.files(&step.files) {
                Some(files) => self.below(files.pt(INLINE_GAP_TIGHT)),
                None => self.shown(&step.part),
            }
        })
    }

    /// What came of a step, at the right end of its line.
    fn end(&self, step: &Step) -> Option<El> {
        let p = self.p;
        let say = |words: String, tone| text(words).font(META).color(tone);
        let took = step
            .started_at
            .map(|started_at| step.ended_at.unwrap_or_else(now) - started_at)
            .filter(|took| *took >= WORTH_SAYING);
        let end = row().gap(INLINE_GAP_TIGHT).center_y();
        match (step.state, step.kind) {
            (StepState::Failed, _) => {
                let failed = match step.exit_code {
                    Some(code) => format!("exit {code}"),
                    None => "failed".into(),
                };
                let took = took.map(|took| say(format!("· {}", duration(took)), p.muted));
                Some(end.child(say(failed, themed(ThemeColor::Ansi1, p))).children(took))
            }
            (StepState::Stopped, _) => Some(end.child(say("stopped".into(), p.muted))),
            (_, Kind::Edit) => Some(end.children(line_counts(step.lines.0, step.lines.1, p))),
            (_, Kind::Command) => took.map(|took| end.child(say(duration(took), p.muted))),
            _ => None,
        }
    }

    /// What an opened line shows, once it is read.
    pub fn shown(&self, part: &str) -> El {
        let Some(shown) = self.page.shown.get(part) else {
            return col();
        };
        match &shown.body {
            Body::Nothing => col(),
            Body::Words(words) => {
                let words = markdown(self.app, self.pane, part, words, self.p.muted, false, self.k);
                self.below(words)
            }
            Body::Output { command: None, log, .. } if log.is_empty() => {
                self.below(text("No output").font(META).color(self.p.muted))
            }
            Body::Output { command, log, earlier } => output(part, command.as_deref(), log, *earlier, self.k),
            Body::Diff(diff) => {
                let [get, get_mut] = std::array::from_fn(|_| (self.pane.to_owned(), part.to_owned()));
                let view = DiffView::new(
                    move |app: &App| diff_of(&app[&CHATS], &get.0, &get.1),
                    move |app: &mut App| diff_mut(&mut app[&CHATS], &get_mut.0, &get_mut.1),
                );
                patched(part, view, diff, self.app, self.k)
            }
        }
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

fn diff_of<'a>(chats: &'a Chats, pane: &str, part: &str) -> &'a DiffState {
    let shown = chats.pages.get(pane).and_then(|page| page.shown.get(part));
    match shown {
        Some(Shown {
            body: Body::Diff(diff), ..
        }) => diff,
        _ => &chats.none,
    }
}

fn diff_mut<'a>(chats: &'a mut Chats, pane: &str, part: &str) -> &'a mut DiffState {
    let shown = chats.pages.get_mut(pane).and_then(|page| page.shown.get_mut(part));
    match shown {
        Some(Shown {
            body: Body::Diff(diff), ..
        }) => diff,
        _ => &mut chats.none,
    }
}

/// How high a diff is with all its rows.
fn height(diff: &DiffState) -> f32 {
    let rows = (0..diff.row_count()).filter_map(|at| diff.row_meta(at));
    rows.map(|row| match row.kind {
        // The row of the file is not shown.
        DiffRowKind::FileHeader => 0.0,
        DiffRowKind::Gap(_) => DIFF_GAP,
        DiffRowKind::FileNote => DIFF_NOTE,
        DiffRowKind::Line => SOURCE.line_height,
    })
    .sum()
}

/// A diff, as high as its lines up to a limit.
fn patched(name: &str, view: DiffView<App>, diff: &DiffState, app: &App, k: &Kit) -> El {
    let view = view
        .key(format!("chat-diff-{name}"))
        .header_height(0.0)
        .focusable(true)
        .scroll_bar(true)
        .code_font(SOURCE)
        .build(app, k);
    framed(col().w_full().h(height(diff).min(DIFF_MAX)).child(view), k)
}

/// A command and its output, or text of another kind.
pub fn output(name: &str, command: Option<&str>, log: &AnsiLog, earlier: usize, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let command = command.map(|command| {
        text(command)
            .font(SOURCE)
            .color(p.foreground)
            .wrap_anywhere()
            .selectable(true)
    });
    let before = (earlier > 0).then(|| {
        let earlier = count(earlier, "earlier line", "earlier lines");
        text(format!("… {earlier}")).font(META).color(p.dim)
    });
    let log = (!log.is_empty()).then(|| {
        let log = AnsiLogView::new(log)
            .style(SOURCE)
            .wrap_anywhere(true)
            .plain()
            .pad_x(0.0)
            .pad_y(0.0)
            .max_height(OUTPUT_MAX)
            .stick_bottom(true)
            .scroll_bar()
            .label("Output");
        log.build(k).key(format!("chat-output-{name}"))
    });
    let lines = col()
        .w_full()
        .px(CARD_INSET_X)
        .py(INLINE_GAP)
        .gap(INLINE_GAP_TIGHT)
        .children(command)
        .children(before)
        .children(log);
    framed(lines, k)
}

/// The frame of code and output.
fn framed(code: El, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let frame = col()
        .w_full()
        .radius(RADIUS)
        .border(1.0, p.border)
        .fill(p.canvas)
        .clip_rounded(RADIUS)
        .child(code);
    col().w_full().pt(INLINE_GAP_TIGHT).pb(INLINE_GAP).child(frame)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_long_output_shows_its_end() {
        assert_eq!(last_lines("a\nb\nc\nd\n", 2), ("c\nd", 2));
        assert_eq!(last_lines("a\nb", 2), ("a\nb", 0));
    }

    #[test]
    fn a_failed_command_does_not_say_its_exit_code_again() {
        assert_eq!(without_code("Exit code 2\n1 failed", &json!(2)), "1 failed");
        assert_eq!(without_code("Exit code 2", &json!(2)), "");
        assert_eq!(without_code("No such tool", &Value::Null), "No such tool");
    }

    #[test]
    fn a_question_without_an_answer_shows_what_is_asked() {
        let asked = |options: Value| {
            let asked = json!({ "question": "Where should it show?", "options": options });
            questions(&json!({ "questions": [asked] }))
        };
        let shown = "Where should it show?\n• In the cart\n• At the checkout";
        assert_eq!(asked(json!(["In the cart", "At the checkout"])), shown);
        assert_eq!(
            asked(json!([{ "label": "In the cart" }, { "label": "At the checkout" }])),
            shown
        );
        assert_eq!(questions(&Value::Null), "");
    }

    #[test]
    fn an_answer_is_what_the_person_chose() {
        let answer = |output: &str| {
            let questions = [json!({ "question": "Where?" }), json!({ "question": "Which day?" })];
            answer_of(&json!({ "input": { "questions": questions }, "output": output }))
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
            answer_of(&json!({ "input": { "command": "ls" }, "output": "A1: no" })),
            None
        );
    }

    #[test]
    fn an_edit_shows_its_lines_and_a_text_that_is_no_patch_stays_a_text() {
        let edit = |output: &str| {
            body_of(&json!({ "output": output, "callProviderMetadata": { "vibest": { "kind": "edit" } } }))
        };
        let Body::Diff(diff) = edit("--- a.rs\n+++ a.rs\n@@ -7,3 +7,3 @@\n a\n-b\n+c\n d") else {
            panic!("no diff")
        };
        assert_eq!(height(&diff), DIFF_GAP + 4.0 * SOURCE.line_height);
        let Body::Output { log, .. } = edit("The file was written.") else {
            panic!("a diff")
        };
        assert_eq!(log.plain_text(), "The file was written.");
    }
}
