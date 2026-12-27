//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/line.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's elements and the parts of its kit, and the mark of what works in place of a light over the words.
//!
//! One line of the conversation: a message, the agent's words, what the agent does, or what a turn came to.

use std::rc::Rc;

use rune::{Color, El, Icon, ScrollSpec, Tx, col, el, icon, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, Markdown, ScrollBarStyle};
use vibest_client::live::now;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::chat::Doing;
use vibest_state::model::relative_time;
use vibest_ui::apps::{harness_label, row_of, tile};
use vibest_ui::changed::line_counts;
use vibest_ui::feedback::{copies, copy_button, last_copied};
use vibest_ui::parts::{chevron, pill, raised, working_mark};
use vibest_ui::style::{
    BORDER_LINE, BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, CARD_ROUNDED, CONTROL_INSET_X, EDGE, INLINE_GAP,
    INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, LIST_ROW_ROUNDED, RADIUS_MD, SIZE_ICON, SIZE_TILE_SM, SPACING_2, SPACING_3,
    TEXT_SM, TEXT_SM_MEDIUM, TEXT_SM_MONO, TEXT_SM_PROSE, TEXT_XS, markdown_look,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages};

use crate::commands::REFUSED;
use crate::conversation::{Page, head_key, toggle};
use crate::rows::{Line, Row, count, notice_title};
use crate::turns::{Item, Message, Sender, TurnResult};

/// How far what belongs to a line stands under it.
pub const INSIDE: f32 = SIZE_ICON + INLINE_GAP;
/// The most room that takes before it scrolls, so that it fits under its line in a window.
const OPENED_MAX: f32 = 320.0;
/// The person's message takes at most this part of the column.
const OWN_WIDTH: f32 = 0.8;
/// The lines a long message folds to: the person's, and another agent's.
const OWN_LINES: usize = 12;
const OTHER_LINES: usize = 6;
/// How much there is to see of a message that the agent has not taken yet.
const ON_ITS_WAY: f32 = 0.6;
/// About as many letters as a line of a message has.
const LETTERS: usize = 80;
/// The seconds in which a word comes in.
const REVEAL: f32 = 0.18;

/// What the lines of a page are drawn with.
pub struct Drawing<'a> {
    pub app: &'a App,
    pub pane: &'a str,
    pub page: &'a Page,
    /// The width of the column. A line has its inset more on each side, where that of a line that opens shows under the
    /// pointer: its icon begins where the words of the others do.
    pub width: f32,
    pub k: &'a Rc<Kit>,
    pub p: &'a Palette,
}

/// A line that says what was done, and may open.
pub struct Strip<'a> {
    pub key: &'a str,
    pub glyph: &'static Icon,
    /// What it tells still goes on.
    pub is_running: bool,
    pub name: String,
    pub words: El,
    /// What came of it, at the right end.
    pub end: Option<El>,
    pub opens: bool,
}

impl Drawing<'_> {
    pub fn is_open(&self, key: &str) -> bool {
        self.page.open.contains(key)
    }

    /// A line of the page; whether it is the last one of an agent that works.
    pub fn line(&self, line: &Row, is_last: bool) -> El {
        let (p, key) = (self.p, line.key.as_str());
        let drawn = match &line.line {
            Line::Item(item) => self.item(key, item, is_last),
            Line::Writes(text) => self.words(key, key, text, true),
            Line::Thinks => self.thought(key, is_last),
            Line::Group { title, is_running } => self.fold(key, &icons::SEARCH, title, *is_running),
            Line::Worked(title) => self.fold(key, &icons::LAYERS, title, false),
            Line::Pictures { fold, groups, files } => self.small_pictures(fold, groups, files),
            Line::Failed(id, why) => {
                let recovery = self.app[&STORE].session_at(self.pane).and_then(|session| {
                    session.limit.filter(|limit| limit.execution_id == *id as u64)?;
                    vibest_ui::recovery::recovery(session, self.app[&STORE].at_reset(session), self.k)
                });
                let why = text(why.as_str())
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .wrap_anywhere()
                    .selectable(true);
                let failed = framed(col(), p).w_full().border(BORDER_LINE, p.destructive_foreground);
                let failed = failed.child(text("The turn failed").font(TEXT_SM_MEDIUM).color(p.foreground));
                col()
                    .w_full()
                    .px(CONTROL_INSET_X)
                    .py(INLINE_GAP_TIGHT)
                    .child(failed.child(why).children(recovery))
            }
            Line::Ended { took, result, answer } => self.ended(key, took.as_deref(), result, answer.as_ref()),
            Line::Now(now) => self.now(*now),
        };
        match line.is_inside {
            true => col().w_full().pl(INSIDE).child(drawn),
            false => drawn,
        }
    }

    fn item(&self, key: &str, item: &Item, is_last: bool) -> El {
        let p = self.p;
        match item {
            Item::Message(message) => match &message.from {
                Sender::Person => self.own_message(key, message),
                Sender::Session {
                    environment_id,
                    session_id,
                    title,
                } => self.agents_message(key, message, (environment_id, session_id), title),
                Sender::System(name) => self.system_message(key, message, name),
            },
            Item::Text { id, text } => self.words(key, id, text, false).hover_group_shared(self.over(id)),
            Item::Reasoning { .. } => self.thought(key, is_last),
            Item::Files { files, .. } => {
                let page = col().w_full().px(CONTROL_INSET_X).py(INLINE_GAP);
                page.children(self.files(files))
            }
            Item::Step(step) => self.step(key, step),
            Item::Note { text: note, .. } => {
                let rule = || el().grow(1.0).h(BORDER_LINE).fill(p.border);
                let note = text(note.as_str()).font(TEXT_XS).color(p.muted_foreground);
                let note = row().w_full().gap(SPACING_3).center_y().child(rule()).child(note);
                note.px(CONTROL_INSET_X).py(SPACING_3).child(rule())
            }
        }
    }

    /// The agent's words with this id, which it may be writing just now.
    fn words(&self, key: &str, id: &str, words: &str, is_live: bool) -> El {
        let drawn = markdown(self.app, self.pane, key, words, self.p.foreground, is_live, self.k);
        let drawn = self.with_named(drawn, id, words).build(self.k);
        col().w_full().px(CONTROL_INSET_X).py(EDGE).child(drawn)
    }

    /// What an answer and the line under it share: the pointer over one is over both.
    fn over(&self, answer: &str) -> String {
        format!("chat-over-{}-{answer}", self.pane)
    }

    /// That the agent thought, or still does.
    fn thought(&self, key: &str, is_running: bool) -> El {
        let words = if is_running { "Thinking…" } else { "Thought" };
        self.strip(Strip {
            key,
            glyph: &icons::LIGHTBULB,
            is_running,
            name: words.into(),
            words: text(words).font(TEXT_SM).color(self.p.muted_foreground),
            end: None,
            opens: false,
        })
    }

    /// The line that others fold into.
    fn fold(&self, key: &str, glyph: &'static Icon, title: &str, is_running: bool) -> El {
        self.strip(Strip {
            key,
            glyph,
            is_running,
            name: title.into(),
            words: text(title).font(TEXT_SM).color(self.p.muted_foreground).truncate(),
            end: None,
            opens: true,
        })
    }

    fn strip(&self, strip: Strip) -> El {
        let p = self.p;
        let glyph = match strip.is_running {
            true => working_mark(p),
            false => icon(strip.glyph, SIZE_ICON).color(p.muted_foreground),
        };
        let line = row()
            .key(head_key(strip.key))
            .label(strip.name)
            .w_full()
            .h(LIST_ROW_HEIGHT)
            .px(CONTROL_INSET_X)
            .gap(INLINE_GAP)
            .center_y()
            .radius(LIST_ROW_ROUNDED)
            .child(row().w(SIZE_ICON).center().child(glyph))
            .child(strip.words.shrink().min_w(0.0));
        let line = match strip.opens {
            true => {
                let is_open = self.is_open(strip.key);
                let (pane, key) = (self.pane.to_owned(), strip.key.to_owned());
                line.child(chevron(is_open, p))
                    .focusable(true)
                    .expanded(is_open)
                    .hover_fill(p.accent)
                    .on_press(move |app: &mut App, tx: &mut Tx| toggle(app, &pane, &key, tx))
            }
            false => line,
        };
        line.child(spacer()).children(strip.end)
    }

    /// A line, and below it what it opened to; None while that is read.
    pub fn opening(&self, strip: Strip, detail: impl FnOnce() -> Option<El>) -> El {
        let is_open = strip.opens && self.is_open(strip.key);
        let detail = is_open.then(detail).flatten().map(|detail| {
            let detail = col()
                .key(format!("chat-opened-{}", strip.key))
                .w_full()
                .max_h(OPENED_MAX)
                .scroll(ScrollSpec::default())
                .child(self.below(detail));
            self.k.scroll_bar(detail)
        });
        col().w_full().child(self.strip(strip)).children(detail)
    }

    fn own_message(&self, key: &str, message: &Message) -> El {
        let p = self.p;
        let below = row()
            .h(BUTTON_XS_HEIGHT)
            .gap(INLINE_GAP_TIGHT)
            .center_y()
            .group_opacity(0.0, 1.0)
            .children(self.time(message))
            .children((!message.text.is_empty()).then(|| {
                let name = format!("chat-copy-{key}");
                copy_button(self.app, &name, "Copy message", message.text.clone(), self.k)
            }));
        let is_seen = if message.is_on_its_way { ON_ITS_WAY } else { 1.0 };
        let card = (!message.text.is_empty()).then(|| {
            framed(col(), p)
                .opacity(is_seen)
                .max_w(self.width * OWN_WIDTH)
                .children(self.folded_text(key, &message.text, OWN_LINES))
        });
        let files = self.files(&message.files);
        let files = files.map(|files| files.justify_end().pb(INLINE_GAP_TIGHT).opacity(is_seen));
        col()
            .key(format!("chat-message-{key}"))
            .hover_group()
            .w_full()
            .items_end()
            .px(CONTROL_INSET_X)
            .pt(SPACING_3)
            .children(files)
            .children(card)
            .child(below)
    }

    /// When a message came: "2 minutes ago".
    fn time(&self, message: &Message) -> Option<El> {
        let time = relative_time(Some(message.sent_at?), now());
        Some(text(time).font(TEXT_XS).color(self.p.muted_foreground))
    }

    /// A message of another agent: who sent it leads to that session.
    fn agents_message(&self, key: &str, message: &Message, (machine, id): (&str, &str), title: &str) -> El {
        let p = self.p;
        let mut sessions = self.app[&STORE].snapshot().state.sessions.iter();
        let session = sessions.find(|session| session.is(machine, id));
        let harness = session.map_or("", |session| session.session.harness.as_str());
        let name = text(title).font(TEXT_SM_MEDIUM).color(p.foreground).truncate();
        let name = match session {
            Some(session) => {
                let (machine, id) = (session.environment_id().to_owned(), session.id().to_owned());
                row()
                    .key(format!("chat-sender-{key}"))
                    .label(format!("Open {title}"))
                    .focusable(true)
                    .radius(RADIUS_MD)
                    .hover_fill(p.accent)
                    .on_press(move |app: &mut App| app[&STORE].open_session(&machine, &id))
                    .child(name)
            }
            None => name,
        };
        let head = row()
            .w_full()
            .gap(INLINE_GAP)
            .center_y()
            .child(tile(row_of(harness), SIZE_TILE_SM, None, self.k))
            .child(name.shrink().min_w(0.0))
            .child(text("to this agent").font(TEXT_SM).color(p.muted_foreground))
            .child(spacer())
            .children(self.time(message));
        let card = framed(col(), p)
            .w_full()
            .gap(INLINE_GAP_TIGHT)
            .child(head)
            .children(self.folded_text(key, &message.text, OTHER_LINES))
            .children(self.files(&message.files));
        col()
            .key(format!("chat-message-{key}"))
            .w_full()
            .px(CONTROL_INSET_X)
            .py(INLINE_GAP)
            .child(card)
    }

    /// A message of Vibest or a plugin: one quiet line that opens.
    fn system_message(&self, key: &str, message: &Message, name: &str) -> El {
        let title = format!("{name} · {}", notice_title(&message.text));
        let strip = Strip {
            key,
            glyph: &icons::LAYERS,
            is_running: false,
            words: text(title.as_str())
                .font(TEXT_SM)
                .color(self.p.muted_foreground)
                .truncate(),
            name: title,
            end: None,
            opens: true,
        };
        self.opening(strip, || Some(words(&message.text).color(self.p.muted_foreground)))
    }

    /// Words that belong to a line, under it.
    pub fn below(&self, words: El) -> El {
        let words = col()
            .w_full()
            .pl(CONTROL_INSET_X + INSIDE)
            .pr(CONTROL_INSET_X)
            .pb(INLINE_GAP)
            .child(words);
        words.key("chat-below")
    }

    /// A message's text, folded to so many lines until it is opened.
    fn folded_text(&self, key: &str, message: &str, lines: usize) -> Vec<El> {
        let (is_open, is_long) = (self.is_open(key), is_long(message, lines));
        let words = words(message).color(self.p.foreground);
        let more = is_long.then(|| {
            let (pane, of) = (self.pane.to_owned(), key.to_owned());
            Button::new(if is_open { "Show less" } else { "Show all" })
                .variant(ButtonVariant::GhostMuted)
                .control_size(ControlSize::Small)
                .on_press(move |app: &mut App, tx: &mut Tx| toggle(app, &pane, &of, tx))
                .build(self.k)
                .key(head_key(key))
                .ml(-BUTTON_XS_PADDING)
                .self_start()
        });
        let words = match is_long && !is_open {
            true => words.max_lines(lines),
            false => words,
        };
        [words].into_iter().chain(more).collect()
    }

    /// What a turn came to: "1 file +1 −1 · 1 command failed". What copies its answer shows while the pointer is over
    /// them, and takes no room of its own.
    fn ended(&self, key: &str, took: Option<&str>, result: &TurnResult, answer: Option<&(String, String)>) -> El {
        let p = self.p;
        let say = |words: String| text(words).font(TEXT_XS).color(p.muted_foreground);
        let files = (result.files > 0).then(|| {
            row()
                .gap(INLINE_GAP_TIGHT)
                .child(say(count(result.files, "file", "files")))
                .children(line_counts(result.added, result.removed, p))
        });
        let failed = (result.failed > 0).then(|| {
            let failed = count(result.failed, "command", "commands");
            say(format!("{failed} failed"))
        });
        let parts = took.map(|took| say(took.into())).into_iter().chain(files).chain(failed);
        let parts = parts.enumerate().flat_map(|(at, part)| {
            let dot = (at > 0).then(|| say("·".into()));
            dot.into_iter().chain([part])
        });
        let copy = answer.map(|(_, answer)| {
            let name = format!("chat-copy-{key}");
            let copy = copy_button(self.app, &name, "Copy answer", answer.clone(), self.k);
            row().group_opacity(0.0, 1.0).child(copy)
        });
        let has_words = took.is_some() || result.files > 0 || result.failed > 0;
        let line = row()
            .w_full()
            .h(if has_words { BUTTON_XS_HEIGHT } else { SPACING_3 })
            .gap(INLINE_GAP_TIGHT)
            .center_y()
            .children(parts)
            .children(copy);
        // The next turn stands clear of this one.
        let line = col()
            .w_full()
            .px(CONTROL_INSET_X)
            .pb(if has_words { INLINE_GAP } else { 0.0 })
            .child(line);
        match answer {
            Some((id, _)) => line.hover_group_shared(self.over(id)),
            None => line,
        }
    }

    /// What the agent does now. Where only its terminal can answer, a button leads there.
    fn now(&self, does: Doing) -> El {
        let p = self.p;
        let session = self.app[&STORE].session_at(self.pane);
        let agent = session.map_or("", |session| session.session.harness.as_str());
        let words = does.words(harness_label(agent), now());
        let (mark, tone) = match does {
            Doing::Works { .. } => (working_mark(p), p.muted_foreground),
            Doing::Asks | Doing::WaitsInTerminal => (icon(&icons::LOCK, SIZE_ICON).color(p.blocked), p.blocked),
        };
        let to_terminal = (does == Doing::WaitsInTerminal).then(|| to_terminal(self.pane, self.k));
        let words = text(words).font(TEXT_SM).color(tone).wrap().shrink().min_w(0.0);
        let says = row().shrink().min_w(0.0).gap(INLINE_GAP).center_y();
        let says = says.child(row().w(SIZE_ICON).center().child(mark)).child(words);
        // In a narrow pane the button goes below the words.
        row()
            .key(format!("chat-now-{}", self.pane))
            .w_full()
            .min_h(LIST_ROW_HEIGHT)
            .px(CONTROL_INSET_X)
            .flex_wrap()
            .gap(INLINE_GAP)
            .center_y()
            .child(says)
            .children(to_terminal)
    }
}

/// A card of the conversation or its dock. What is read in it stands as far from its line in all of them.
pub fn framed(el: El, p: &Palette) -> El {
    raised(el, p).radius(CARD_ROUNDED).px(SPACING_3).py(SPACING_2)
}

/// Leads from the chat of an agent to its terminal, and takes away what said that a command works only there.
pub fn to_terminal(pane: &str, k: &Kit) -> El {
    let of = pane.to_owned();
    let button = pill("Open terminal", false).on_press(move |app: &mut App, tx: &mut Tx| {
        app[&STORE].switch_chat(&of, false);
        messages::close(app, REFUSED, tx);
    });
    button.build(k).key(format!("chat-to-terminal-{pane}"))
}

/// The agent's words. A link leads to its page or its file, and code has a button that copies it. Words that are being
/// written (`is_live`) come in softly, and what is still open in them, such as a list or a block of code, is drawn as
/// what it becomes.
pub fn markdown(app: &App, pane: &str, key: &str, words: &str, tone: Color, is_live: bool, k: &Rc<Kit>) -> Markdown {
    let (kit, pane, name) = (k.clone(), pane.to_owned(), format!("chat-code-{key}"));
    let copied = last_copied(app).filter(|copied| copied.starts_with(&name));
    // Always there under code that is wider than the page: nothing else says that its lines go on.
    let bar = ScrollBarStyle::from_kit(k).thumb_only().always_visible();
    let style = markdown_look(k)
        .text(tone)
        .body_font(TEXT_SM_PROSE)
        .code_block_font(TEXT_SM_MONO)
        .inline_code_font(TEXT_SM_MONO.size / TEXT_SM_PROSE.size, TEXT_SM_MONO.weight);
    let style = style.code_scroll_bar(bar);
    Markdown::new(words)
        .key(format!("chat-text-{key}"))
        .style(style)
        .selectable(true)
        .streaming(is_live)
        .reveal(if is_live { REVEAL } else { 0.0 })
        .stable_block_paths(true)
        .scroll_wide(true)
        .wrap_anywhere(true)
        .on_link_tx(move |app: &mut App, link: &str, tx: &mut Tx| open_link(app, &pane, link, tx))
        .code_frame_key((copied.clone(), k.dark))
        .code_frame(move |code, frame| {
            let name = format!("{name}-{}", frame.index);
            let copy = copies(copied.as_deref(), &name, "Copy code", frame.source.to_owned(), &kit);
            let corner = row().pin(None, Some(INLINE_GAP_TIGHT), Some(INLINE_GAP_TIGHT), None);
            col()
                .key(format!("{name}-frame"))
                .w_full()
                .hover_group()
                .child(code)
                .child(corner.group_opacity(0.0, 1.0).child(copy))
        })
}

/// A text as it was written. A path that is longer than a line breaks.
pub fn words(message: &str) -> El {
    text(message).font(TEXT_SM_PROSE).wrap_anywhere().selectable(true)
}

/// Whether a text takes more lines than these in a message.
fn is_long(message: &str, lines: usize) -> bool {
    let taken = message.lines().map(|line| 1 + line.chars().count() / LETTERS);
    taken.sum::<usize>() > lines
}

/// A page opens in the browser, and a path is a file of the session's folder.
fn open_link(app: &mut App, pane: &str, link: &str, tx: &mut Tx) {
    if link.contains("://") || link.starts_with("mailto:") {
        return drop(tx.open_url(link));
    }
    let store = &app[&STORE];
    let (folder, machine) = store.folder_of(pane).unzip();
    store.open_link(machine.flatten(), folder, link.to_owned());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_message_is_long_by_its_lines_and_by_their_length() {
        assert!(!is_long("one\ntwo\nthree", 3));
        assert!(is_long("one\ntwo\nthree\nfour", 3));
        assert!(is_long(&"word ".repeat(80), 3));
    }
}
