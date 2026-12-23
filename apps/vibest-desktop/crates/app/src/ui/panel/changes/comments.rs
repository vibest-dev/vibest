//! The comments on the shown changes: written at the lines of the diff, listed below it, and sent to an agent in one
//! message. And the files the person has seen.

use std::collections::{BTreeMap, HashMap};

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::diff::{DiffAnnotation, DiffLinePosition, DiffLineRange, DiffSide};
use gpui_kit::component::input::{Escape, InputEvent, Position, Textarea, TextareaState};
use gpui_kit::component::menu::DropdownMenu as _;
use gpui_kit::component::{ActiveTheme as _, Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, Context, ElementId, Empty, Entity, InteractiveElement as _, IntoElement,
    ParentElement as _, StatefulInteractiveElement as _, Styled as _, Task, Window, div,
};
use serde_json::json;
use vibest_api::Target;
use vibest_api::types::SessionSendInput;
use vibest_state::changes::kept_selection;
use vibest_state::comments::{Comment, Line, Lines, Review, Side, message};
use vibest_state::model::Session;

use super::Changes;
use crate::store::Store;
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, CHROME_ICON, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS,
    color, palette, scaled,
};
use crate::ui::overlay::toast;
use crate::ui::parts::{harness_tile, icon_button, id, pill};
use crate::ui::workspace::new_menu;

/// The name of the reviews in state.json.
const KEPT: &str = "reviews";
/// The annotations of the diff, each with the number of its comment.
const ANNOTATION: &str = "comment";
const MAX_LIST: f32 = 240.;

pub(super) struct Comments {
    /// By `Read::key`.
    reviews: BTreeMap<String, Review>,
    /// The seen files as they are now.
    pub(super) versions: HashMap<String, String>,
    words: Entity<TextareaState>,
    /// The comment in the editor, and the branch it is about.
    writing: Option<(String, Comment)>,
    unfolded: bool,
    /// The comment whose lines the diff goes to as soon as it has them.
    reveal: Option<u64>,
    /// The session chosen to get the comments, by its key; the one of the open conversation otherwise.
    pub(super) agent: Option<String>,
    sending: Option<Task<()>>,
}

impl Comments {
    pub(super) fn new(store: &Entity<Store>, window: &mut Window, cx: &mut Context<Changes>) -> Self {
        let words = cx.new(|cx| {
            TextareaState::new(window, cx)
                .placeholder("What is wrong here?")
                .auto_grow(2, 12)
                .submit_on_enter(true)
        });
        cx.subscribe(&words, |changes: &mut Changes, _, event: &InputEvent, cx| {
            if let InputEvent::PressEnter { shift: false, .. } = event {
                changes.keep_writing(cx);
            }
        })
        .detach();
        Self {
            reviews: store.read(cx).kept(KEPT).unwrap_or_default(),
            versions: HashMap::new(),
            words,
            writing: None,
            unfolded: false,
            reveal: None,
            agent: None,
            sending: None,
        }
    }
}

fn plural(count: usize) -> String {
    format!("{count} comment{}", if count == 1 { "" } else { "s" })
}

impl Changes {
    fn review(&self) -> Option<&Review> {
        self.comments.reviews.get(&self.read.as_ref()?.key())
    }

    fn change_review(&mut self, branch: String, change: impl FnOnce(&mut Review), cx: &mut Context<Self>) {
        let reviews = &mut self.comments.reviews;
        change(reviews.entry(branch).or_default());
        reviews.retain(|_, review| !review.is_empty());
        self.store.update(cx, |store, cx| store.keep(KEPT, &*reviews, cx));
        cx.notify();
    }

    /// The files that were seen on this branch, now or before they changed.
    pub(super) fn marked(&self, branch: &str) -> Vec<String> {
        let review = self.comments.reviews.get(branch);
        review
            .into_iter()
            .flat_map(|review| review.seen.keys())
            .cloned()
            .collect()
    }

    /// Whether the person marked the file as seen and it is still the same.
    pub(super) fn is_seen(&self, path: &str) -> bool {
        let seen = self.review().and_then(|review| review.seen.get(path));
        seen.is_some() && seen == self.comments.versions.get(path)
    }

    pub(super) fn toggle_seen(&mut self, path: String, cx: &mut Context<Self>) {
        let Some(read) = self.read.clone() else { return };
        let branch = read.key();
        if self.is_seen(&path) {
            return self.change_review(branch, |review| drop(review.seen.remove(&path)), cx);
        }
        let exec = self.exec.clone();
        cx.spawn(async move |this, cx| {
            let Ok(versions) = read.versions(&exec, vec![path]).await else {
                return;
            };
            let _ = this.update(cx, |this, cx| {
                this.comments.versions.extend(versions.clone());
                this.change_review(branch, |review| review.seen.extend(versions), cx);
            });
        })
        .detach();
    }

    /// How many comments a file has.
    pub(super) fn comments_on(&self, path: &str) -> usize {
        let comments = self.review().into_iter().flat_map(|review| &review.comments);
        comments.filter(|comment| comment.file.path == path).count()
    }

    /// Opens the editor at these lines of the open file.
    pub(super) fn comment_on(&mut self, range: &DiffLineRange, window: &mut Window, cx: &mut Context<Self>) {
        let Some(file) = self.open.clone() else { return };
        let line = |side, number| Line {
            side: match side {
                DiffSide::Original => Side::Old,
                DiffSide::Modified => Side::New,
            },
            number,
        };
        let lines = Lines {
            start: line(range.side(), range.start()),
            end: line(range.end_side(), range.end()),
        };
        self.write(Comment::on(file, lines, &self.shown.patch), window, cx);
    }

    /// Opens the editor with a comment. What was being written is kept first.
    fn write(&mut self, comment: Comment, window: &mut Window, cx: &mut Context<Self>) {
        self.keep_writing(cx);
        let Some(branch) = self.read.as_ref().map(|read| read.key()) else {
            return;
        };
        self.comments.words.update(cx, |words, cx| {
            words.set_value(comment.text.clone(), window, cx);
            // The person goes on at the end of the text; this takes the keyboard too.
            let last = comment.text.matches('\n').count() as u32;
            words.set_cursor_position(Position::new(last, u32::MAX), window, cx);
        });
        self.comments.writing = Some((branch, comment));
        cx.notify();
    }

    /// Takes the comment out of the editor into the list.
    fn keep_writing(&mut self, cx: &mut Context<Self>) {
        let Some((branch, mut comment)) = self.comments.writing.take() else {
            return;
        };
        comment.text = self.comments.words.read(cx).value().trim().to_string();
        if !comment.text.is_empty() {
            self.change_review(branch, |review| review.put(comment), cx);
        }
        cx.notify();
    }

    fn stop_writing(&mut self, cx: &mut Context<Self>) {
        self.comments.writing = None;
        cx.notify();
    }

    fn edit_comment(&mut self, number: u64, window: &mut Window, cx: &mut Context<Self>) {
        self.keep_writing(cx);
        if let Some(comment) = self.review().and_then(|review| review.get(number)).cloned() {
            self.write(comment, window, cx);
            self.open_comment(number, cx);
        }
    }

    /// Shows the lines of a comment. Its file may have moved to another group since it was written.
    fn open_comment(&mut self, number: u64, cx: &mut Context<Self>) {
        let comment = self.review().and_then(|review| review.get(number));
        let Some((read, file)) = self.read.as_ref().zip(comment.map(|comment| &comment.file)) else {
            return;
        };
        if let Some(found) = kept_selection(&read.groups, Some(file)).filter(|found| found.path == file.path) {
            self.select(found, cx);
            self.comments.reveal = Some(number);
            self.reveal_comment(cx);
        }
    }

    /// Scrolls to the comment the person asked for once the diff has its lines, and back to the one in the editor when
    /// the diff was read again.
    pub(super) fn reveal_comment(&mut self, cx: &mut Context<Self>) {
        let comment = match self.comments.reveal {
            Some(number) => self.review().and_then(|review| review.get(number)),
            None => self.writing(),
        };
        if let Some(position) = comment.and_then(|comment| self.position(comment, cx)) {
            self.comments.reveal = None;
            self.diff.update(cx, |diff, cx| diff.scroll_to_line(position, cx));
        }
    }

    /// The line of the shown diff that a comment stands below. None when it is about another file, or its lines changed.
    fn position(&self, comment: &Comment, cx: &App) -> Option<DiffLinePosition> {
        let open = self.open.as_ref()?;
        if open.path != comment.file.path {
            return None;
        }
        let end = comment.place(&self.shown.patch)?.end;
        let side = match end.side {
            Side::Old => DiffSide::Original,
            Side::New => DiffSide::Modified,
        };
        let path = self.diff.read(cx).files().first()?.path().clone();
        Some(DiffLinePosition::new(path, side, end.number))
    }

    /// The comment in the editor, when it is about the shown branch.
    fn writing(&self) -> Option<&Comment> {
        let (branch, comment) = self.comments.writing.as_ref()?;
        (self.read.as_ref()?.key() == *branch).then_some(comment)
    }

    /// Where the comments and the editor stand in the shown diff.
    pub(super) fn annotations(&self, cx: &App) -> Vec<DiffAnnotation> {
        let comments = self.review().map_or(&[][..], |review| &review.comments);
        let new = self.writing().filter(|comment| comment.id == 0);
        let at = |comment: &Comment| {
            let position = self.position(comment, cx)?;
            Some(DiffAnnotation::line((ANNOTATION, comment.id), position))
        };
        comments.iter().chain(new).filter_map(at).collect()
    }

    pub(super) fn annotation(&self, annotation: &ElementId, cx: &mut Context<Self>) -> AnyElement {
        let ElementId::NamedInteger(_, number) = annotation else {
            return Empty.into_any_element();
        };
        let body = if let Some(comment) = self.writing().filter(|comment| comment.id == *number) {
            self.editor(comment, cx)
        } else if let Some(comment) = self.review().and_then(|review| review.get(*number)) {
            self.card(comment, false, cx)
        } else {
            return Empty.into_any_element();
        };
        // Words, not code: the diff around them is set in the font of code.
        let words = cx.theme().font_family.clone();
        div().w_full().font_family(words).child(body).into_any_element()
    }

    fn editor(&self, comment: &Comment, cx: &mut Context<Self>) -> AnyElement {
        let p = palette(cx);
        v_flex()
            .id("comment-editor")
            .gap(scaled(INLINE_GAP_TIGHT))
            .px(scaled(CARD_INSET_X))
            .py(scaled(CARD_INSET_Y))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .bg(color(p.background))
            .text_size(scaled(BODY))
            .on_action(cx.listener(|this, _: &Escape, _, cx| this.stop_writing(cx)))
            .child(
                div()
                    .truncate()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(format!("{}, {}", comment.file.path, comment.lines.label())),
            )
            .child(
                Textarea::new(&self.comments.words)
                    .appearance(false)
                    .bordered(false)
                    .aria_label("Comment")
                    .text_size(scaled(BODY)),
            )
            .child(
                h_flex()
                    .justify_end()
                    .gap(scaled(INLINE_GAP))
                    .child(
                        pill("comment-cancel", "Cancel", false, false, cx)
                            .on_click(cx.listener(|this, _, _, cx| this.stop_writing(cx)))
                            .test_support(),
                    )
                    .child(
                        pill("comment-keep", "Comment", true, false, cx)
                            .on_click(cx.listener(|this, _, _, cx| this.keep_writing(cx)))
                            .test_support(),
                    ),
            )
            .into_any_element()
    }

    /// A comment, in the diff or in the list, where it names its file and a click leads to its lines.
    fn card(&self, comment: &Comment, listed: bool, cx: &mut Context<Self>) -> AnyElement {
        let p = palette(cx);
        let hover = color(p.hover);
        let number = comment.id;
        let (kind, lines) = (if listed { "listed" } else { "shown" }, comment.lines.label());
        let name = |what: &str| format!("{kind}-{what}-{number}");
        let head = h_flex()
            .gap(scaled(INLINE_GAP_TIGHT))
            .text_size(scaled(META))
            .text_color(color(p.dim))
            .child(div().flex_1().min_w_0().truncate().child(match listed {
                true => format!("{}, {lines}", comment.file.path),
                false => lines,
            }))
            .children(
                (!comment.is_unsent()).then(|| div().id(id(name("sent"))).flex_none().child("Sent").test_support()),
            )
            .child(
                icon_button(name("edit"), "square-pen", "Edit", false, cx)
                    .on_click(cx.listener(move |this, _, window, cx| {
                        cx.stop_propagation();
                        this.edit_comment(number, window, cx);
                    }))
                    .test_support(),
            )
            .child(
                icon_button(name("remove"), "x", "Remove", false, cx)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        cx.stop_propagation();
                        if let Some(branch) = this.read.as_ref().map(|read| read.key()) {
                            this.change_review(branch, |review| review.comments.retain(|each| each.id != number), cx);
                        }
                    }))
                    .test_support(),
            );
        v_flex()
            .id(id(name("comment")))
            .flex_none()
            .px(scaled(CARD_INSET_X))
            .py(scaled(CARD_INSET_Y))
            .rounded(scaled(RADIUS))
            .border_1()
            .border_color(color(p.border))
            .bg(color(p.background))
            .text_size(scaled(BODY))
            .when(listed, |card| {
                card.cursor_pointer()
                    .hover(move |card| card.bg(hover))
                    .on_click(cx.listener(move |this, _, _, cx| this.open_comment(number, cx)))
            })
            .child(head)
            .child(comment.text.clone())
            .test_support()
            .into_any_element()
    }

    /// The session that gets the comments: the chosen one, else the one of the open conversation.
    fn agent<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        let chosen = self.comments.agent.as_ref();
        let sessions = store.group().into_iter().flat_map(|group| &group.sessions);
        let mut sessions = sessions.filter(|session| chosen == Some(&session.key()));
        sessions.next().or(store.session())
    }

    /// Sends the comments that are new or were edited since the last time.
    fn send_comments(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.keep_writing(cx);
        let store = self.store.read(cx);
        let (Some(read), Some(review), Some(agent)) = (&self.read, self.review(), self.agent(store)) else {
            return;
        };
        let went = review.unsent();
        if went.is_empty() || self.comments.sending.is_some() {
            return;
        }
        let branch = read.key();
        let text = message(&read.branch.name, &read.branch.path, &went);
        let input: SessionSendInput = serde_json::from_value(json!({ "text": text })).expect("a message");
        let (client, session) = (store.client().clone(), agent.id().to_string());
        let to = Target::environment(agent.environment_id());
        self.comments.sending = Some(cx.spawn_in(window, async move |this, cx| {
            let sent = client.session_send(&to, &session, &input).await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.comments.sending = None;
                match sent {
                    Ok(_) => this.change_review(branch, |review| review.sent(&went), cx),
                    Err(error) => toast::failed("Couldn't send the comments", error.message(), window, cx),
                }
                cx.notify();
            });
        }));
        cx.notify();
    }

    /// The comments on the shown branch, and who gets them.
    pub(super) fn comments_bar(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let comments = self.review().map_or(&[][..], |review| &review.comments);
        // The editor stands here while the diff does not show its lines.
        let writing = self.writing().filter(|comment| self.position(comment, cx).is_none());
        if comments.is_empty() && writing.is_none() {
            return None;
        }
        let border = color(palette(cx).border);
        let some = self.writing().is_some() || comments.iter().any(Comment::is_unsent);
        let idle = !some || self.comments.sending.is_some() || self.agent(self.store.read(cx)).is_none();
        let editor = writing.map(|comment| self.editor(comment, cx));
        let list = self.comments.unfolded.then(|| {
            let cards: Vec<AnyElement> = comments.iter().map(|comment| self.card(comment, true, cx)).collect();
            v_flex()
                .id("comments-list")
                .max_h(scaled(MAX_LIST))
                .overflow_y_scroll()
                .gap(scaled(INLINE_GAP_TIGHT))
                .children(cards)
        });
        let foot = h_flex()
            .gap(scaled(INLINE_GAP))
            .child(
                Button::new("comments")
                    .ghost()
                    .small()
                    .dropdown_caret(true)
                    .label(plural(comments.len()))
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.comments.unfolded = !this.comments.unfolded;
                        cx.notify();
                    })),
            )
            .child(div().flex_1())
            .child(self.agent_picker(cx))
            .child(
                pill("comments-send", "Send", true, idle, cx)
                    .when(!idle, |send| {
                        send.on_click(cx.listener(|this, _, window, cx| this.send_comments(window, cx)))
                    })
                    .test_support(),
            );
        let bar = v_flex()
            .flex_none()
            .gap(scaled(INLINE_GAP_TIGHT))
            .px(scaled(EDGE))
            .py(scaled(INLINE_GAP_TIGHT))
            .border_t_1()
            .border_color(border)
            .children(editor)
            .children(list)
            .when(!comments.is_empty(), |bar| bar.child(foot));
        Some(bar.into_any_element())
    }

    fn agent_picker(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let name_of = |session: &Session| match session.session.title.as_str() {
            "" => session.id().to_string(),
            title => title.to_string(),
        };
        let label = self
            .agent(self.store.read(cx))
            .map_or("Choose an agent".into(), name_of);
        let (store, page) = (self.store.clone(), cx.entity());
        Button::new("comments-agent")
            .ghost()
            .small()
            .accessibility_label(format!("Send to: {label}"))
            .child(
                div()
                    .max_w(scaled(200.))
                    .px(scaled(CONTROL_INSET_X))
                    .truncate()
                    .child(label),
            )
            .dropdown_caret(true)
            .dropdown_menu(move |mut menu, _, cx| {
                let shown = store.read(cx);
                let chosen = page.read(cx).agent(shown).map(Session::key);
                for session in shown.group().into_iter().flat_map(|group| &group.sessions) {
                    let (key, page) = (session.key(), page.clone());
                    let harness = session.session.harness.to_string();
                    let tile = move |cx: &App| {
                        harness_tile(&harness, CHROME_ICON, None, color(palette(cx).popover)).into_any_element()
                    };
                    let item = new_menu::entry(format!("agent-{key}"), tile, name_of(session), String::new())
                        .checked(chosen.as_ref() == Some(&key))
                        .on_click(move |_, _, cx| {
                            page.update(cx, |page, cx| {
                                page.comments.agent = Some(key.clone());
                                cx.notify();
                            });
                        });
                    menu = menu.item(item);
                }
                menu.scrollable(true)
            })
    }
}
