//! From the first client's chat, apps/vibest-desktop/crates/app/src/ui/chat/line.rs at 3b9d93d4b (desktop/chat-live);
//! changed: Rune's elements and the parts of its kit, and the mark of what works in place of a light over the words.
//!
//! One line of the conversation: a message, the agent's words, what the agent does, or what a turn came to.

use std::rc::Rc;
use vibest_state::identity::{Field, RowId};

use rune::{Cursor, El, Icon, ScrollSpec, Tx, col, el, icon, row, spacer, text};
use rune_kit::markdown::StreamSourceKey;
use rune_kit::{Kit, Markdown};
use vibest_client::live::now;
use vibest_client::prose_files::scope_session;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::chat::Doing;
use vibest_state::comments::parse_page_comments_message;
use vibest_state::model::relative_time;
use vibest_ui::apps::{harness_label, row_of, tile};
use vibest_ui::changed::line_counts;
use vibest_ui::feedback::copy_button;
use vibest_ui::markdown_files::{self, Layout};
use vibest_ui::parts::{
    AlertTone, alert, chat_bubble, chevron, inline_icon_button, pill, raised, ringed, working_mark,
};
use vibest_ui::prose::{self, readable, selectable};
use vibest_ui::style::{
    BORDER_LINE, BUTTON_XS_HEIGHT, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT,
    LIST_ROW_ROUNDED, RADIUS_MD, RADIUS_XS, SIZE_ICON, SIZE_ICON_SM, SIZE_READ, SIZE_TILE_SM, SPACING_0_5, SPACING_2,
    SPACING_3, TEXT_SM, TEXT_SM_MEDIUM, TEXT_SM_PROSE, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{icons, messages};

use crate::commands::REFUSED;
use crate::conversation::{Page, head_key, toggle};
use crate::field::{self, DRAFTS};
use crate::own_blocks::{self, Segment};
use crate::request;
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
/// About as many letters as a line of a message has.
const LETTERS: usize = 80;
/// How much there is to see of a message that the agent has not taken yet.
const ON_ITS_WAY: f32 = 0.6;
/// The seconds in which a word comes in.
const REVEAL: f32 = 0.18;

/// What the lines of a page are drawn with.
pub struct Drawing<'a> {
    pub app: &'a App,
    pub pane: &'a RowId,
    pub page: &'a Page,
    /// The width of the column. A line has its inset more on each side, where that of a line that opens shows under the
    /// pointer: its icon begins where the words of the others do.
    pub width: f32,
    pub height: f32,
    pub k: &'a Rc<Kit>,
    pub p: &'a Palette,
}

/// A line that says what was done, and may open.
pub struct Strip<'a> {
    pub key: &'a str,
    pub glyph: &'static Icon,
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

    /// A line of the page.
    pub fn line(&self, line: &Row) -> El {
        let (p, key) = (self.p, line.key.as_str());
        let drawn = match &line.line {
            Line::Item(item) => self.item(key, item),
            Line::Writes(text, epoch) => self.words(key, key, text, Some(*epoch)),
            Line::Group { title, is_looks } => {
                let glyph = if *is_looks { &icons::SEARCH } else { &icons::LAYERS };
                self.fold(key, glyph, title)
            }
            Line::Worked(title) => self.fold(key, &icons::LAYERS, title),
            Line::Pictures { fold, groups, files } => self.small_pictures(fold, groups, files),
            Line::Failed(id, why) => {
                let recovery = self.app[&STORE].session_at(self.pane).and_then(|session| {
                    session.limit.filter(|limit| limit.execution_id == *id as u64)?;
                    vibest_ui::recovery::recovery(session, self.app[&STORE].at_reset(session), self.k)
                });
                let why = text(why.as_str())
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .wrap_anywhere();
                let failed = alert(col(), AlertTone::Error, self.k)
                    .w_full()
                    .gap(SPACING_0_5)
                    .child(text("The turn failed").font(TEXT_SM_MEDIUM).color(p.foreground));
                col()
                    .w_full()
                    .px(CONTROL_INSET_X)
                    .py(INLINE_GAP_TIGHT)
                    .child(readable(failed.child(why).children(recovery)))
            }
            Line::Ended { took, result, answer } => self.ended(key, took.as_deref(), result, answer.as_ref()),
            Line::Now(now) => self.now(now),
        };
        match line.is_inside {
            true => col().w_full().pl(INSIDE).child(drawn),
            false => drawn,
        }
    }

    fn item(&self, key: &str, item: &Item) -> El {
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
            Item::Text { id, text } => self.words(key, id, text, None).hover_group_shared(self.over(id)),
            Item::Reasoning { .. } => self.thought(key),
            Item::Files { files, .. } => {
                let page = col().w_full().px(CONTROL_INSET_X).py(INLINE_GAP);
                page.children(self.files(files))
            }
            Item::Step(step) => self.step(key, step),
            Item::Note { text: note, .. } => {
                let rule = || el().grow(1.0).h(BORDER_LINE).fill(p.border);
                let note = selectable(text(note.as_str()).font(TEXT_SM).color(p.muted_foreground));
                let note = row().w_full().gap(SPACING_3).center_y().child(rule()).child(note);
                note.px(CONTROL_INSET_X).py(SPACING_3).child(rule())
            }
        }
    }

    /// The agent's words with this id, which it may be writing just now.
    fn words(&self, key: &str, id: &str, words: &str, live_epoch: Option<u64>) -> El {
        let mut drawn = markdown_in(
            self.app,
            self.pane,
            key,
            &format!("chat-named-{id}"),
            words,
            (self.width, self.height),
            live_epoch.is_some(),
            self.k,
        );
        if let Some(epoch) = live_epoch {
            let source_id = rune::memo::digest(&(self.pane, key)).0;
            drawn = drawn.stream_key(StreamSourceKey::new(source_id, epoch, words.len()));
        }
        col()
            .w_full()
            .px(CONTROL_INSET_X)
            .py(EDGE)
            .child(selectable(drawn.build(self.k)))
    }

    /// What an answer and the line under it share: the pointer over one is over both.
    fn over(&self, answer: &str) -> String {
        format!("chat-over-{}-{answer}", self.pane)
    }

    /// That the agent thought, in an opened turn that is over.
    fn thought(&self, key: &str) -> El {
        self.strip(Strip {
            key,
            glyph: &icons::LIGHTBULB,
            name: "Thought".into(),
            words: text("Thought").font(TEXT_SM).color(self.p.muted_foreground),
            end: None,
            opens: false,
        })
    }

    /// The line that others fold into.
    fn fold(&self, key: &str, glyph: &'static Icon, title: &str) -> El {
        self.strip(Strip {
            key,
            glyph,
            name: title.into(),
            words: text(title).font(TEXT_SM).color(self.p.muted_foreground).truncate(),
            end: None,
            opens: true,
        })
    }

    fn strip(&self, strip: Strip) -> El {
        let p = self.p;
        let glyph = icon(strip.glyph, SIZE_ICON).color(p.muted_foreground);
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
            .child(strip.words.key("words").shrink().min_w(0.0));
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
        let pane = Field::Message { row: self.pane.clone() };
        let store = &self.app[&STORE];
        let reword = matches!(message.from, Sender::Person)
            .then(|| store.chat(self.pane)?.rewordable(&message.id))
            .flatten()
            .filter(|_| store.can_reword(self.pane))
            .map(|said| {
                inline_icon_button(&icons::SQUARE_PEN, "Edit message", false)
                    .on_press(move |app: &mut App, tx: &mut Tx| field::reword(app, &pane, said.clone(), tx))
                    .build(self.k)
                    .key(format!("chat-edit-{key}"))
            });
        let below = row()
            .h(BUTTON_XS_HEIGHT)
            .gap(INLINE_GAP_TIGHT)
            .center_y()
            .group_opacity(0.0, 1.0)
            .children(vibest_state::clock::quiet(|| self.time(message)))
            .children((!message.text.is_empty()).then(|| {
                let name = format!("chat-copy-{key}");
                copy_button(self.app, &name, "Copy message", message.text.clone(), self.k)
            }))
            .children(reword);
        let is_seen = if message.is_on_its_way { ON_ITS_WAY } else { 1.0 };
        let card = (!message.text.is_empty()).then(|| self.own_bubble(key, &message.text, is_seen));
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

    /// The person's message bubble: live-page comments render as a clickable numbered list with a raw disclosure,
    /// fenced code renders as a code or diff block and `> ` lines as a quote, and all other text stays verbatim.
    fn own_bubble(&self, key: &str, message: &str, opacity: f32) -> El {
        if let Some(parsed) = parse_page_comments_message(message) {
            return crate::page_comments::view(self, key, &parsed, message, opacity);
        }
        let p = self.p;
        let max_w = self.width * OWN_WIDTH;
        let Some(segments) = own_blocks::parse(message) else {
            return chat_bubble(col(), true, p)
                .opacity(opacity)
                .max_w(max_w)
                .children(self.folded_text(key, message, OWN_LINES));
        };
        let has_fence = segments.iter().any(|segment| matches!(segment, Segment::Fence(_)));
        let is_open = self.is_open(key);
        let is_long = is_long(message, OWN_LINES);
        let drawn = segments.iter().enumerate().map(|(idx, segment)| match segment {
            Segment::Plain(text) => words(text).color(p.foreground),
            Segment::Quote(text) => prose::quote(text, self.k),
            Segment::Fence(raw) => {
                let block_key = format!("chat-own-{}-{key}-f{idx}", self.pane);
                selectable(prose::markdown(self.app, &block_key, raw, self.k).build(self.k))
            }
        });
        let more = is_long.then(|| self.fold_toggle(key, is_open));
        let body = col().max_w_full().gap(INLINE_GAP).children(drawn);
        let (bubble, body) = match has_fence {
            true => (chat_bubble(col(), true, p).opacity(opacity).w(max_w), body.w_full()),
            false => (chat_bubble(col(), true, p).opacity(opacity).max_w(max_w), body),
        };
        let body = match is_long && !is_open {
            true => {
                let fold = col()
                    .max_h(OWN_LINES as f32 * TEXT_SM_PROSE.line_height)
                    .clip_y()
                    .child(body.shrink_by(0.0));
                if has_fence { fold.w_full() } else { fold.max_w_full() }
            }
            false => body,
        };
        bubble.child(body).children(more)
    }

    /// When a message came: "2 minutes ago".
    fn time(&self, message: &Message) -> Option<El> {
        let time = relative_time(Some(message.sent_at?), now());
        Some(text(time).font(TEXT_XS).color(self.p.muted_foreground))
    }

    /// A message of an agent: who sent it leads to that session, but not from a reminder that this one set for itself.
    fn agents_message(&self, key: &str, message: &Message, (machine, id): (&str, &str), title: &str) -> El {
        let p = self.p;
        let store = &self.app[&STORE];
        let sender = RowId::session(machine, id);
        let session = store.session_at(&sender);
        let harness = session
            .map(|session| session.session.harness.as_str())
            .or_else(|| store.past_harness(machine, id))
            .unwrap_or("");
        let name = single_line(title).font(TEXT_SM_MEDIUM).color(p.foreground);
        let is_own = *self.pane == sender;
        let name = match session {
            Some(session) if !is_own => {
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
            _ => name,
        };
        let to_whom = (!is_own).then(|| text("to this agent").font(TEXT_XS).color(p.muted_foreground));
        let head = row()
            .w_full()
            .gap(INLINE_GAP)
            .center_y()
            .child(tile(row_of(harness), SIZE_TILE_SM, None, self.k))
            .child(keeps_first(name, to_whom).gap(INLINE_GAP).grow(1.0))
            .children(self.time(message));
        let card = chat_bubble(col(), false, p)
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
        let more = is_long.then(|| self.fold_toggle(key, is_open));
        let words = match is_long && !is_open {
            true => words.max_lines(lines),
            false => words,
        };
        [words].into_iter().chain(more).collect()
    }

    fn fold_toggle(&self, key: &str, is_open: bool) -> El {
        let (pane, of) = (self.pane.to_owned(), key.to_owned());
        let (label, glyph) = if is_open {
            ("Show less", &icons::CHEVRON_UP)
        } else {
            ("Show all", &icons::CHEVRON_DOWN)
        };
        ringed(
            row()
                .key(head_key(key))
                .role("button")
                .label(label)
                .expanded(is_open)
                .focusable(true)
                .cursor(Cursor::Pointer)
                .mt(SPACING_2)
                .gap(INLINE_GAP_TIGHT)
                .center_y()
                .radius(RADIUS_XS)
                .hover_group()
                .self_start()
                .child(
                    text(label)
                        .font(TEXT_XS)
                        .color(self.p.muted_foreground)
                        .group_color(self.p.foreground),
                )
                .child(
                    icon(glyph, SIZE_ICON_SM)
                        .color(self.p.muted_foreground)
                        .group_color(self.p.foreground),
                )
                .on_press(move |app: &mut App, tx: &mut Tx| toggle(app, &pane, &of, tx)),
            self.p,
        )
    }

    /// What a turn came to: "1 file +1 −1 · 1 command failed". What copies its answer shows while the pointer is over
    /// them, and takes no room of its own.
    fn ended(&self, key: &str, took: Option<&str>, result: &TurnResult, answer: Option<&(String, String)>) -> El {
        let p = self.p;
        let say = |words: String| text(words).font(TEXT_XS).color(p.muted_foreground).wrap();
        let store = &self.app[&STORE];
        let files_session = (result.files > 0)
            .then(|| {
                store
                    .session_at(self.pane)
                    .filter(|session| store.has_changes_of(session))
                    .cloned()
            })
            .flatten();
        let files = (result.files > 0).then(|| {
            let label = count(result.files, "file", "files");
            let counts = line_counts(result.added, result.removed, p);
            match files_session {
                Some(session) => {
                    let words = text(label.as_str())
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .group_color(p.foreground);
                    row()
                        .key(format!("chat-ended-files-{key}"))
                        .label(label.as_str())
                        .help("Open changes")
                        .h(BUTTON_XS_HEIGHT)
                        .radius(RADIUS_MD)
                        .gap(INLINE_GAP_TIGHT)
                        .center_y()
                        .hover_group()
                        .hover_fill(p.accent)
                        .focusable(true)
                        .children([words].into_iter().chain(counts))
                        .on_press(move |app: &mut App| app[&STORE].show_changes_of(&session))
                }
                None => side_by_side([say(label)].into_iter().chain(counts)).gap(INLINE_GAP_TIGHT),
            }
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
        let line = match has_words {
            true => row()
                .min_h(BUTTON_XS_HEIGHT)
                .child(side_by_side(parts).gap(INLINE_GAP_TIGHT).shrink()),
            false => row().h(SPACING_3),
        };
        let line = line.w_full().gap(INLINE_GAP_TIGHT).center_y().children(copy);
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

    /// What the agent does now. Where only its terminal can answer, a button leads there; while a draft replaces the
    /// field's Stop button with Send, Stop stays here.
    fn now(&self, does: &Doing) -> El {
        let p = self.p;
        let session = self.app[&STORE].session_at(self.pane);
        let agent = session.map_or("", |session| session.session.harness.as_str());
        let words = does.words(harness_label(agent), now());
        let pane = Field::Message { row: self.pane.clone() };
        let has_draft = self.app[&DRAFTS]
            .by_pane
            .get(&pane)
            .is_some_and(|draft| !draft.is_empty());
        match does {
            Doing::Works { at, .. } => {
                let label = text(words).font(TEXT_SM).color(p.muted_foreground).truncate();
                let label = match at.step_title() {
                    Some(title) => label.help_when_truncated(title),
                    None => label,
                };
                let action = has_draft.then(|| stop(self.pane, self.k));
                row()
                    .key(format!("chat-now-{}", self.pane))
                    .w_full()
                    .min_h(LIST_ROW_HEIGHT)
                    .px(CONTROL_INSET_X)
                    .gap(INLINE_GAP)
                    .center_y()
                    .child(row().w(SIZE_ICON).center().child(working_mark(p)))
                    .child(label.shrink().min_w(0.0))
                    .children(action)
            }
            Doing::Asks if request::is_open(self.app, &pane) => el(),
            Doing::Asks => {
                let words = text(words).font(TEXT_SM).color(p.blocked).wrap().shrink().min_w(0.0);
                row()
                    .key(format!("chat-now-{}", self.pane))
                    .w_full()
                    .min_h(LIST_ROW_HEIGHT)
                    .px(CONTROL_INSET_X)
                    .center_y()
                    .child(words)
            }
            Doing::WaitsInTerminal => {
                let mark = icon(&icons::LOCK, SIZE_ICON).color(p.warning);
                let action = to_terminal(self.pane, self.k);
                let words = text(words).font(TEXT_SM).color(p.blocked).wrap().shrink().min_w(0.0);
                let says = row().gap(INLINE_GAP).center_y();
                let says = says.child(row().w(SIZE_ICON).center().child(mark)).child(words);
                side_by_side([says, action])
                    .key(format!("chat-now-{}", self.pane))
                    .w_full()
                    .min_h(LIST_ROW_HEIGHT)
                    .px(CONTROL_INSET_X)
                    .gap(INLINE_GAP)
            }
        }
    }
}

/// Parts beside each other. In a narrow pane those without room go below, and none is wider than the pane.
pub fn side_by_side(parts: impl IntoIterator<Item = El>) -> El {
    let parts = parts.into_iter().map(|part| part.shrink());
    row().flex_wrap().center_y().children(parts)
}

/// One line that keeps its first part: words without room beside it go out of sight before it is cut.
pub fn keeps_first(first: El, words: impl IntoIterator<Item = El>) -> El {
    let words = words.into_iter().map(|words| words.truncate());
    row()
        .h(TEXT_SM.line_height)
        .flex_wrap()
        .center_y()
        .clip_y()
        .shrink()
        .child(first.shrink())
        .children(words)
}

/// A card of the conversation or its dock. What is read in it stands as far from its line in all of them.
pub fn framed(el: El, p: &Palette) -> El {
    raised(el, p).px(SPACING_3).py(SPACING_2)
}

/// Leads from the chat of an agent to its terminal, and takes away what said that a command works only there.
pub fn to_terminal(pane: &RowId, k: &Kit) -> El {
    to_terminal_with(pane, None, k)
}

/// Like [`to_terminal`], emptying the field when it still holds only `command`.
pub(crate) fn to_terminal_clearing(pane: &RowId, command: String, k: &Kit) -> El {
    to_terminal_with(pane, Some(command), k)
}

fn to_terminal_with(pane: &RowId, command: Option<String>, k: &Kit) -> El {
    let of = pane.to_owned();
    let button = pill("Open terminal", false).on_press(move |app: &mut App, tx: &mut Tx| {
        if let Some(command) = &command {
            field::clear_if_only(app, &Field::Message { row: of.clone() }, command);
        }
        app[&STORE].switch_chat(&of, false);
        messages::close(app, REFUSED, tx);
    });
    button.build(k).key(format!("chat-to-terminal-{pane}"))
}

fn stop(pane: &RowId, k: &Kit) -> El {
    let of = pane.to_owned();
    let button = pill("Stop", false).on_press(move |app: &mut App, tx: &mut Tx| {
        app[&STORE].stop_turn(&of);
        field::choose(&Field::Message { row: of.clone() }, tx);
    });
    button.build(k).key(format!("chat-stop-{pane}"))
}

/// The agent's words. A link leads to its page or its file. Words that are being
/// written (`is_live`) come in softly, and what is still open in them, such as a list or a block of code, is drawn as
/// what it becomes.
pub fn markdown(app: &App, pane: &RowId, key: &str, words: &str, is_live: bool, k: &Rc<Kit>) -> Markdown {
    markdown_in(
        app,
        pane,
        key,
        &format!("chat-named-{key}"),
        words,
        (SIZE_READ, 560.0),
        is_live,
        k,
    )
}

#[allow(clippy::too_many_arguments)]
pub fn markdown_in(
    app: &App,
    pane: &RowId,
    key: &str,
    image_key: &str,
    words: &str,
    (width, height): (f32, f32),
    is_live: bool,
    k: &Rc<Kit>,
) -> Markdown {
    let md_key = format!("chat-text-{pane}-{key}");
    let drawn = prose::chat_markdown(app, &md_key, words, is_live, k)
        .streaming(is_live)
        .reveal(if is_live { REVEAL } else { 0.0 })
        .stable_block_paths(true);
    let scope = scope_session(&app[&STORE], pane);
    markdown_files::attach(
        app,
        drawn,
        &md_key,
        words,
        scope,
        Layout {
            text_width: width,
            pane_height: height,
            image_key: image_key.to_owned(),
            revision: format!("{pane}:{image_key}"),
            is_live,
        },
        k,
    )
}

/// One line of text whose whole words show under the pointer when it is cut.
pub fn single_line(words: &str) -> El {
    text(words).truncate().help_when_truncated(words)
}

/// A text as it was written. A path that is longer than a line breaks.
pub fn words(message: &str) -> El {
    selectable(text(message).font(TEXT_SM_PROSE).wrap_anywhere())
}

/// Whether a text takes more lines than these in a message.
fn is_long(message: &str, lines: usize) -> bool {
    let taken = message.lines().map(|line| 1 + line.chars().count() / LETTERS);
    taken.sum::<usize>() > lines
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
