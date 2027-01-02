//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/step.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's elements, and the log of its kit; a step is its line, and only what is for the person opens.
//!
//! A step of the agent: one line with what it did, how long it took and what came of it. A question, a plan and a list of
//! to-dos open to what they say.

use std::sync::Arc;

use rune::{El, Icon, ScrollSpec, col, row, text};
use rune_kit::{AnsiLog, AnsiLogView, Kit};
use vibest_api::types::{SessionMessagePart as Part, SessionStepKind as Kind};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::chat::duration;
use vibest_state::model::{shown_status, status_label_of};
use vibest_ui::apps::{Badge, row_of, tile};
use vibest_ui::changed::line_counts;
use vibest_ui::icons;
use vibest_ui::parts::{status_mark_tone, status_word};
use vibest_ui::prose::selectable;
use vibest_ui::style::{
    CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, PANEL_CARD_ROUNDED, SIZE_TILE, TEXT_SM, TEXT_SM_MEDIUM,
    TEXT_SM_MONO, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::cards::{Card, Question, Todo, text_of};
use crate::conversation::head_key;
use crate::line::{self, Drawing, INSIDE, Strip, framed, markdown_in, single_line};
use crate::turns::{Step, StepState};

/// The most room a text and a diff take before they scroll.
const OUTPUT_MAX: f32 = 320.0;
pub const DIFF_MAX: f32 = 360.0;
/// A step that took less does not say so.
const WORTH_SAYING: i64 = 1000;

/// What an opened step says that only the whole message has.
#[derive(Default)]
pub struct Shown {
    /// The part it was made of; None while that is read for the first time.
    from: Option<Arc<Part>>,
    text: Option<String>,
}

impl Shown {
    /// Takes the part as it was read; false when it is the one that is shown.
    pub fn take(&mut self, part: &Arc<Part>) -> bool {
        let is_new = self.from.as_ref().is_none_or(|from| !Arc::ptr_eq(from, part));
        if is_new {
            self.text = text_of(part);
            self.from = Some(part.clone());
        }
        is_new
    }

    pub fn is_read(&self) -> bool {
        self.from.is_some()
    }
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
    if let Some(Card::Questions { asked, .. }) = &step.card
        && let Some(first) = asked.first().filter(|asked| !asked.words.is_empty())
    {
        return Words {
            glyph: &icons::WRENCH,
            verb: "Question",
            object: first.words.as_str(),
            is_code: false,
            folder: "",
        };
    }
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
        let part = |words: &str, tone| text(words).font(TEXT_SM).color(tone).truncate();
        let whole = if words.folder.is_empty() {
            words.object
        } else {
            step.title.as_str()
        };
        let object = part(words.object, p.foreground)
            .font(if words.is_code { TEXT_SM_MONO } else { TEXT_SM })
            .help_when_truncated(whole);
        // Where there is no room for all of it, the folder goes before the name is cut.
        let verb = (!words.verb.is_empty()).then(|| part(words.verb, p.muted_foreground).shrink_by(0.0));
        let folder = (!words.folder.is_empty()).then(|| {
            part(words.folder, p.muted_foreground)
                .help_when_truncated(whole)
                .shrink_by(1000.0)
        });
        let strip = Strip {
            key,
            lead: self.glyph(words.glyph),
            name: [words.verb, words.object].join(" ").trim().into(),
            // In the narrowest pane the time leaves less than the verb and the gaps take.
            words: row()
                .clip_x()
                .gap(INLINE_GAP)
                .center_y()
                .children(verb)
                .child(object.shrink().min_w(0.0))
                .children(folder),
            end: self.end(step),
            opens: step.card.is_some(),
        };
        let files = self.files(&step.files);
        let files = files.map(|files| self.below(files.pt(INLINE_GAP_TIGHT)));
        self.opening(strip, || self.shown(step)).children(files)
    }

    /// What came of a step and how long it took, at the right end of its line.
    fn end(&self, step: &Step) -> Option<El> {
        let p = self.p;
        let say = |words: String, tone| text(words).font(TEXT_XS).color(tone);
        let came = match (step.state, step.exit_code) {
            (StepState::Failed, Some(code)) => Some(say(format!("exit {code}"), p.destructive_foreground)),
            (StepState::Failed, None) => Some(say("failed".into(), p.destructive_foreground)),
            (StepState::Stopped, _) => Some(say("stopped".into(), p.muted_foreground)),
            (StepState::Denied, _) => Some(say("not run".into(), p.muted_foreground)),
            _ => None,
        };
        let came: Vec<El> = came
            .into_iter()
            .chain(line_counts(step.lines.0, step.lines.1, p))
            .collect();
        let took = step_took(step).map(|took| {
            let dot = if came.is_empty() { "" } else { "· " };
            say(format!("{dot}{}", duration(took)), p.muted_foreground)
        });
        let has_words = !came.is_empty() || took.is_some();
        has_words.then(|| row().gap(INLINE_GAP_TIGHT).center_y().children(came).children(took))
    }

    /// What an opened line shows; None while that is read.
    fn shown(&self, step: &Step) -> Option<El> {
        let p = self.p;
        let nothing = || text("No output").font(TEXT_SM).color(p.muted_foreground);
        let read = self.page.shown.get(&step.part).filter(|shown| shown.is_read());
        Some(match step.card.as_ref()? {
            Card::Questions { asked, response } => {
                let is_over = matches!(step.state, StepState::Failed | StepState::Stopped | StepState::Denied);
                let asked = asked.iter().map(|asked| {
                    let below = below(asked, is_over);
                    let below = (!below.is_empty()).then(|| line::words(&below).color(p.foreground));
                    let question = line::words(&asked.words).color(p.muted_foreground);
                    col().w_full().child(question).children(below)
                });
                let response = response
                    .as_ref()
                    .or(step.reason.as_ref())
                    .or(read.and_then(|read| read.text.as_ref()));
                let response = response.map(|words| line::words(words).color(p.foreground));
                col().w_full().gap(INLINE_GAP).children(asked).children(response)
            }
            Card::Plan(text) => {
                let plan = match text {
                    Some(plan) => Some(plan),
                    None => read?.text.as_ref(),
                };
                let Some(plan) = plan else { return Some(nothing()) };
                let key = format!("opened-{}", step.part);
                let drawn = markdown_in(
                    self.app,
                    self.pane,
                    &key,
                    &format!("chat-plan-{}", step.part),
                    plan,
                    ((self.width - INSIDE).max(160.0), self.height),
                    false,
                    self.k,
                );
                selectable(drawn.build(self.k))
            }
            Card::Todos(todos) if todos.is_empty() => nothing(),
            Card::Todos(todos) => {
                let lines: Vec<String> = todos.iter().map(Todo::line).collect();
                line::words(&lines.join("\n")).color(p.foreground)
            }
        })
    }

    /// An agent it started: a card that is as alive as the agent.
    fn agent(&self, key: &str, machine: &str, id: &str, title: &str) -> El {
        let p = self.p;
        let store = &self.app[&STORE];
        let mut sessions = store.snapshot().state.sessions.iter();
        let session = sessions.find(|session| session.is(machine, id) || (machine.is_empty() && session.id() == id));
        let status = session.map(shown_status);
        let harness = session
            .map(|session| session.session.harness.as_str())
            .or_else(|| {
                let env = if machine.is_empty() {
                    self.pane.environment_id()
                } else {
                    machine
                };
                store.past_harness(env, id)
            })
            .unwrap_or("");
        let badge = status.filter(|status| status_label_of(*status).is_some());
        let badge = badge.map(|status| Badge {
            state: status_mark_tone(status, p),
            ring: p.background,
            waits: false,
        });
        let title = single_line(title).font(TEXT_SM_MEDIUM).color(p.foreground);
        let card = framed(row(), p)
            .key(head_key(key))
            .w_full()
            .gap(INLINE_GAP)
            .center_y()
            .child(tile(row_of(harness), SIZE_TILE, badge, self.k))
            .child(title.grow(1.0).shrink().min_w(0.0))
            .children(status.and_then(|status| status_word(status, p)));
        let card = match session {
            Some(session) => {
                let (machine, id) = (session.environment_id().to_owned(), session.id().to_owned());
                card.label(format!("Open {}", session.session.title))
                    .focusable(true)
                    .hover(p.accent)
                    .on_press(move |app: &mut App| app[&STORE].open_session(&machine, &id))
            }
            None => card,
        };
        col().w_full().px(CONTROL_INSET_X).py(INLINE_GAP_TIGHT).child(card)
    }
}

/// How long a finished step took, once it is worth saying.
fn step_took(step: &Step) -> Option<i64> {
    if matches!(step.state, StepState::Running | StepState::Denied) {
        return None;
    }
    step.started_at
        .zip(step.ended_at)
        .map(|(from, to)| to - from)
        .filter(|took| *took >= WORTH_SAYING)
}

/// What stands under a question: the answer, or its choices, and that there is no answer once none can come.
fn below(asked: &Question, is_over: bool) -> String {
    const NOT_ANSWERED: &str = "Not answered";
    match &asked.chosen {
        Some(chosen) if chosen.is_empty() => NOT_ANSWERED.into(),
        Some(chosen) => chosen.join(", "),
        None => {
            let choices = asked.choices.iter().map(|choice| format!("• {choice}"));
            let lines: Vec<String> = choices.chain(is_over.then(|| NOT_ANSWERED.into())).collect();
            lines.join("\n")
        }
    }
}

/// What a request is about, in a frame.
pub fn output(name: &str, said: &AnsiLog, k: &Kit) -> El {
    output_in(name, said, true, k)
}

/// What a permission request runs, whole up to the question pane's limit and then scrolling inside its box.
pub fn output_box(name: &str, said: &AnsiLog, k: &Kit) -> El {
    output_in(name, said, false, k)
}

fn output_in(name: &str, said: &AnsiLog, bounded: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let said = AnsiLogView::new(said)
        .style(TEXT_SM_MONO)
        .wrap_anywhere(true)
        .plain()
        .pad_x(0.0)
        .pad_y(0.0)
        .label("Output");
    let inner = match bounded {
        true => said
            .max_height(OUTPUT_MAX)
            .stick_bottom(true)
            .scroll_bar()
            .build(k)
            .key(format!("chat-output-{name}")),
        false => {
            let log = said.build(k).key(format!("chat-output-{name}"));
            k.scroll_bar(
                col()
                    .key(format!("chat-output-scroll-{name}"))
                    .w_full()
                    .shrink()
                    .min_h(0.0)
                    .scroll(ScrollSpec { stick_bottom: false })
                    .child(log),
            )
        }
    };
    let frame = framed(col(), &p)
        .w_full()
        .shrink()
        .min_h(0.0)
        .fill(p.canvas)
        .clip_rounded(PANEL_CARD_ROUNDED)
        .child(inner);
    col()
        .w_full()
        .shrink()
        .min_h(0.0)
        .pt(INLINE_GAP_TIGHT)
        .pb(INLINE_GAP)
        .child(frame)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_question_without_an_answer_shows_what_is_asked() {
        let asked = |chosen: Option<&[&str]>| Question {
            words: "Where should it show?".into(),
            choices: ["In the cart", "At the checkout"].map(String::from).to_vec(),
            chosen: chosen.map(|chosen| chosen.iter().map(|words| words.to_string()).collect()),
        };
        assert_eq!(below(&asked(None), false), "• In the cart\n• At the checkout");
        assert_eq!(
            below(&asked(None), true),
            "• In the cart\n• At the checkout\nNot answered"
        );
        assert_eq!(below(&asked(Some(&[])), false), "Not answered");
        assert_eq!(
            below(&asked(Some(&["In the cart", "Or nowhere"])), false),
            "In the cart, Or nowhere"
        );
    }

    #[test]
    fn a_step_shows_its_time_only_when_it_is_over() {
        let step = |state, started_at, ended_at| Step {
            id: "s1".into(),
            part: "s1".into(),
            state,
            kind: Kind::Command,
            is_own: false,
            title: "pnpm test".into(),
            started_at,
            ended_at,
            exit_code: None,
            lines: (0, 0),
            files: vec![],
            agent: None,
            reason: None,
            card: None,
        };
        assert_eq!(step_took(&step(StepState::Running, Some(0), None)), None);
        assert_eq!(step_took(&step(StepState::Running, Some(0), Some(5_000))), None);
        assert_eq!(step_took(&step(StepState::Denied, Some(0), Some(3_000))), None);
        assert_eq!(step_took(&step(StepState::Done, Some(0), Some(500))), None);
        assert_eq!(step_took(&step(StepState::Done, Some(0), Some(5_000))), Some(5_000));
        assert_eq!(step_took(&step(StepState::Failed, Some(0), Some(3_000))), Some(3_000));
    }
}
