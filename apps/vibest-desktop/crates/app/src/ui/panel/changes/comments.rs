//! The comments on the shown changes: written at the lines of the diff, listed below it, and sent to an agent in one
//! message. And the files the person has seen.

use std::collections::{BTreeMap, HashMap, HashSet};

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::diff::{DiffAnnotation, DiffLinePosition, DiffLineRange, DiffSide};
use gpui_kit::component::input::{Escape, InputEvent, Position, Textarea, TextareaState};
use gpui_kit::component::menu::DropdownMenu as _;
use gpui_kit::component::{ActiveTheme as _, Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    AnyElement, App, AppContext as _, AsyncWindowContext, Context, ElementId, Empty, Entity, InteractiveElement as _,
    IntoElement, ParentElement as _, StatefulInteractiveElement as _, Styled as _, Task, WeakEntity, Window, div,
};
use serde_json::json;
use vibest_api::types::SessionSendInput;
use vibest_api::{Client, Target as At};
use vibest_state::automations::ago;
use vibest_state::changes::{GroupKind, Selection, Target, kept_selection};
use vibest_state::comments::{CHANGED, Comment, Line, Lines, Place, Review, Seen, Side, message, version};
use vibest_state::model::{Session, environment_place};

use super::Changes;
use super::read::Read;
use crate::exec::Exec;
use crate::live::now;
use crate::store::Store;
use crate::style::{
    BODY, CARD_INSET_X, CARD_INSET_Y, CHROME_ICON, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, META, RADIUS,
    color, palette, scaled,
};
use crate::terminal::look;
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
    /// The review on screen.
    branch: String,
    /// Where the lines of its comments are, by number; without those whose lines changed.
    places: HashMap<u64, Place>,
    /// The text of the comment in the editor.
    words: Entity<TextareaState>,
    unfolded: bool,
    /// The comment whose lines the diff goes to as soon as it has them.
    reveal: Option<u64>,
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
        cx.subscribe(&words, |changes: &mut Changes, _, event: &InputEvent, cx| match event {
            InputEvent::Change => changes.keep_words(cx),
            InputEvent::PressEnter { shift: false, .. } => changes.keep_writing(cx),
            _ => {}
        })
        .detach();
        Self {
            reviews: store.read(cx).kept(KEPT).unwrap_or_default(),
            branch: String::new(),
            places: HashMap::new(),
            words,
            unfolded: false,
            reveal: None,
            sending: None,
        }
    }
}

/// Where a message goes, and the branch it is about.
struct Letter {
    branch: String,
    target: Target,
    to: At,
    session: String,
}

fn plural(count: usize) -> String {
    format!("{count} comment{}", if count == 1 { "" } else { "s" })
}

impl Changes {
    fn review(&self) -> Option<&Review> {
        self.comments.reviews.get(&self.read.as_ref()?.key())
    }

    /// Changes the review on screen.
    fn change_review(&mut self, change: impl FnOnce(&mut Review), cx: &mut Context<Self>) {
        self.change_review_of(self.comments.branch.clone(), change, cx);
    }

    fn change_review_of(&mut self, branch: String, change: impl FnOnce(&mut Review), cx: &mut Context<Self>) {
        let reviews = &mut self.comments.reviews;
        change(reviews.entry(branch).or_default());
        reviews.retain(|_, review| !review.is_empty());
        self.store.update(cx, |store, cx| store.keep(KEPT, &*reviews, cx));
        cx.notify();
    }

    /// The files whose patches the review needs: those that are seen, and those with comments, in each group they are in.
    pub(super) fn reviewed(&self, read: &Read) -> HashSet<Selection> {
        let Some(review) = self.comments.reviews.get(&read.key()) else {
            return HashSet::new();
        };
        let commented: HashSet<&str> = review.all().map(|comment| comment.file.path.as_str()).collect();
        let files = read.groups.iter().flat_map(|group| {
            group.files.iter().map(|file| Selection {
                group: group.kind,
                path: file.path.clone(),
            })
        });
        files
            .filter(|file| commented.contains(file.path.as_str()))
            .chain(review.seen.iter().map(|seen| seen.file.clone()))
            .collect()
    }

    /// Finds the lines of the comments in these patches. The editor goes on with what was being written on the branch.
    pub(super) fn find_comments(
        &mut self,
        patches: &HashMap<Selection, String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(branch) = self.read.as_ref().map(|read| read.key()) else {
            return;
        };
        let review = self.comments.reviews.get(&branch);
        if self.comments.branch != branch {
            let writing = review.and_then(|review| review.writing.as_ref());
            let text = writing.map(|comment| comment.text.clone()).unwrap_or_default();
            self.comments
                .words
                .update(cx, |words, cx| words.set_value(text, window, cx));
            self.comments.branch = branch;
            self.comments.reveal = None;
        }
        let place = |comment: &Comment| {
            let of_file = patches.iter().filter(|(file, _)| file.path == comment.file.path);
            let place = comment.place(of_file.map(|(file, patch)| (file.group, patch.as_str())).collect())?;
            Some((comment.id, place))
        };
        self.comments.places = review
            .into_iter()
            .flat_map(|review| review.all())
            .filter_map(place)
            .collect();
    }

    /// Takes the mark from the files that are not what the person saw any more. What is not committed is in the folder
    /// alone, so a branch that is read without one tells nothing about it.
    pub(super) fn forget_seen(&mut self, patches: &HashMap<Selection, String>, cx: &mut Context<Self>) {
        let read = self.read.as_ref();
        let folder = read.is_some_and(|read| read.branch.reference.is_none());
        let same = |seen: &Seen| {
            let told = folder || seen.file.group == GroupKind::Commits;
            let patch = patches.get(&seen.file).filter(|_| told);
            patch.is_none_or(|patch| version(patch) == seen.version)
        };
        if self.review().is_some_and(|review| !review.seen.iter().all(same)) {
            self.change_review(|review| review.seen.retain(same), cx);
        }
    }

    pub(super) fn is_seen(&self, file: &Selection) -> bool {
        self.review()
            .is_some_and(|review| review.seen.iter().any(|seen| seen.file == *file))
    }

    /// Marks the open file as seen, as it is on screen, or takes the mark away.
    pub(super) fn toggle_seen(&mut self, cx: &mut Context<Self>) {
        let Some(file) = self.open.clone().filter(|_| !self.shown.patch.is_empty()) else {
            return;
        };
        let seen = self.is_seen(&file);
        let version = version(&self.shown.patch);
        let mark = |review: &mut Review| match seen {
            true => review.seen.retain(|seen| seen.file != file),
            false => review.seen.push(Seen { file, version }),
        };
        self.change_review(mark, cx);
    }

    /// How many comments a file has.
    pub(super) fn comments_on(&self, file: &Selection) -> usize {
        let comments = self.review().into_iter().flat_map(|review| &review.comments);
        let group = |comment: &Comment| {
            let place = self.comments.places.get(&comment.id);
            place.map_or(comment.file.group, |place| place.group)
        };
        comments
            .filter(|comment| comment.file.path == file.path && group(comment) == file.group)
            .count()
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
        let Some(comment) = Comment::on(file, lines, &self.shown.patch) else {
            return;
        };
        let place = Place {
            group: comment.file.group,
            lines: comment.lines,
        };
        self.write(comment, window, cx);
        self.comments.places.insert(0, place);
    }

    /// Opens the editor with a comment. What was being written is kept first.
    fn write(&mut self, comment: Comment, window: &mut Window, cx: &mut Context<Self>) {
        self.keep_writing(cx);
        self.comments.words.update(cx, |words, cx| {
            words.set_value(comment.text.clone(), window, cx);
            // The person goes on at the end of the text; this takes the keyboard too.
            let last = comment.text.matches('\n').count() as u32;
            words.set_cursor_position(Position::new(last, u32::MAX), window, cx);
        });
        self.change_review(|review| review.writing = Some(comment), cx);
    }

    /// Keeps the text in the editor as it is being written.
    fn keep_words(&mut self, cx: &mut Context<Self>) {
        if self.writing().is_some() {
            let text = self.comments.words.read(cx).value().to_string();
            let write = |review: &mut Review| {
                if let Some(comment) = &mut review.writing {
                    comment.text = text;
                }
            };
            self.change_review(write, cx);
        }
    }

    /// Takes the comment out of the editor into the list.
    fn keep_writing(&mut self, cx: &mut Context<Self>) {
        if self.writing().is_none() {
            return;
        }
        let mut new = None;
        self.change_review(|review| new = review.keep_writing(), cx);
        let place = self.comments.places.remove(&0);
        self.comments.places.extend(new.zip(place));
    }

    fn stop_writing(&mut self, cx: &mut Context<Self>) {
        self.change_review(|review| review.writing = None, cx);
    }

    fn edit_comment(&mut self, number: u64, window: &mut Window, cx: &mut Context<Self>) {
        self.keep_writing(cx);
        if let Some(comment) = self.review().and_then(|review| review.get(number)).cloned() {
            self.write(comment, window, cx);
            self.open_comment(number, cx);
        }
    }

    /// Shows the lines of a comment; its file, when they changed.
    fn open_comment(&mut self, number: u64, cx: &mut Context<Self>) {
        let comment = self.review().and_then(|review| review.get(number));
        let Some((read, file)) = self.read.as_ref().zip(comment.map(|comment| &comment.file)) else {
            return;
        };
        let place = self.comments.places.get(&number).map(|place| Selection {
            group: place.group,
            path: file.path.clone(),
        });
        let file = place.as_ref().unwrap_or(file);
        if let Some(found) = kept_selection(&read.groups, Some(file)).filter(|found| found.path == file.path) {
            self.comments.reveal = place.map(|_| number);
            self.select(found, cx);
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
        let (open, place) = (self.open.as_ref()?, self.comments.places.get(&comment.id)?);
        let end = place.lines.end;
        if (open.group, &open.path) != (place.group, &comment.file.path) || !self.shown.lines.contains(&end) {
            return None;
        }
        let side = match end.side {
            Side::Old => DiffSide::Original,
            Side::New => DiffSide::Modified,
        };
        let path = self.diff.read(cx).files().first()?.path().clone();
        Some(DiffLinePosition::new(path, side, end.number))
    }

    /// The comment in the editor.
    fn writing(&self) -> Option<&Comment> {
        self.review()?.writing.as_ref()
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

    /// Where the lines of a comment are now, in words.
    fn lines(&self, comment: &Comment) -> String {
        let place = self.comments.places.get(&comment.id);
        place.map_or(CHANGED.into(), |place| place.lines.label())
    }

    /// The lines as they were when the comment was written, once the diff does not have them any more.
    fn old_lines(&self, comment: &Comment, cx: &App) -> Option<AnyElement> {
        if self.comments.places.contains_key(&comment.id) {
            return None;
        }
        let lines = comment
            .marked
            .lines()
            .map(|line| div().truncate().child(line.to_string()));
        let old = v_flex()
            .font_family(look::terminal_font())
            .text_size(scaled(META))
            .text_color(color(palette(cx).muted))
            .children(lines);
        Some(old.into_any_element())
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
                    .child(format!("{}, {}", comment.file.path, self.lines(comment))),
            )
            .children(self.old_lines(comment, cx))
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
        let kind = if listed { "listed" } else { "shown" };
        let lines = match listed {
            true => format!("{}, {}", comment.file.path, self.lines(comment)),
            false => self.lines(comment),
        };
        let name = |what: &str| format!("{kind}-{what}-{number}");
        let head = h_flex()
            .gap(scaled(INLINE_GAP_TIGHT))
            .text_size(scaled(META))
            .text_color(color(p.dim))
            .child(
                div()
                    .id(id(name("lines")))
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .aria_label(lines.clone())
                    .child(lines)
                    .test_support(),
            )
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
                        this.change_review(|review| review.remove(number), cx);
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
            .children(self.old_lines(comment, cx))
            .child(comment.text.clone())
            .test_support()
            .into_any_element()
    }

    /// The session that gets the comments: the chosen one, or the one of the open conversation when none was ever chosen.
    /// None when the chosen one is gone.
    fn agent<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        let Some(chosen) = self.review().and_then(|review| review.agent.as_ref()) else {
            return store.session();
        };
        store.group()?.sessions.iter().find(|session| session.key() == *chosen)
    }

    /// Sends the comments that are new or were edited since the last time.
    fn send_comments(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.keep_writing(cx);
        let store = self.store.read(cx);
        let (Some(target), Some(review), Some(agent)) = (self.target.clone(), self.review(), self.agent(store)) else {
            return;
        };
        if review.unsent().is_empty() || self.comments.sending.is_some() {
            return;
        }
        let letter = Letter {
            branch: self.comments.branch.clone(),
            target,
            to: At::environment(agent.environment_id()),
            session: agent.id().to_string(),
        };
        let (exec, client) = (self.exec.clone(), store.client().clone());
        self.comments.sending = Some(cx.spawn_in(window, async move |this, cx| {
            let sent = Self::send(&this, letter, &exec, &client, cx).await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.comments.sending = None;
                if let Err(problem) = sent {
                    toast::failed("Couldn't send the comments", problem, window, cx);
                }
                cx.notify();
            });
        }));
        cx.notify();
    }

    /// Reads the changes once more, so that the message names the lines as they are now, and sends it.
    async fn send(
        this: &WeakEntity<Self>,
        letter: Letter,
        exec: &Exec,
        client: &Client,
        cx: &mut AsyncWindowContext,
    ) -> Result<(), String> {
        Self::refresh(this, exec, &letter.target, cx).await?;
        let written = this.read_with(cx, |this, _| {
            let (read, review) = this.read.as_ref().zip(this.review())?;
            let went = (read.key() == letter.branch).then(|| review.unsent())?;
            let placed: Vec<_> = went
                .iter()
                .map(|comment| (comment, this.comments.places.get(&comment.id).cloned()))
                .collect();
            Some((message(&read.branch.name, &read.branch.path, &placed), went))
        });
        let (text, went) = written.ok().flatten().ok_or("Another branch is checked out now")?;
        let input: SessionSendInput = serde_json::from_value(json!({ "text": text })).expect("a message");
        let sent = client.session_send(&letter.to, &letter.session, &input).await;
        sent.map_err(|error| error.message())?;
        let _ = this.update(cx, |this, cx| {
            this.change_review_of(letter.branch, |review| review.sent(&went), cx);
        });
        Ok(())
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

    /// The name of a session, and its machine when another one of the project has the same name.
    fn name_of(store: &Store, session: &Session) -> (String, Option<String>) {
        let name = |session: &Session| match session.session.title.as_str() {
            "" => session.id().to_string(),
            title => title.to_string(),
        };
        let sessions = store.group().into_iter().flat_map(|group| &group.sessions);
        let same = sessions.filter(|other| name(other) == name(session)).count();
        let machine = (same > 1).then(|| {
            let place = environment_place(&store.snapshot().state, session.environment_id());
            place.label.unwrap_or_else(|| "This machine".into())
        });
        (name(session), machine)
    }

    fn agent_picker(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let store = self.store.read(cx);
        let (label, machine) = self
            .agent(store)
            .map_or(("Choose an agent".into(), None), |agent| Self::name_of(store, agent));
        let said = [Some(label.as_str()), machine.as_deref()];
        let said: Vec<&str> = said.into_iter().flatten().collect();
        let (dim, page) = (color(palette(cx).dim), cx.entity());
        Button::new("comments-agent")
            .ghost()
            .small()
            .accessibility_label(format!("Send to: {}", said.join(", ")))
            .child(
                h_flex()
                    .max_w(scaled(240.))
                    .px(scaled(CONTROL_INSET_X))
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .child(div().min_w_0().truncate().child(label))
                    .children(machine.map(|machine| div().flex_none().text_color(dim).child(machine))),
            )
            .dropdown_caret(true)
            .dropdown_menu(move |mut menu, _, cx| {
                let shown = page.read(cx);
                let store = shown.store.read(cx);
                let chosen = shown.agent(store).map(Session::key);
                let open = store.session().map(Session::key);
                for session in store.group().into_iter().flat_map(|group| &group.sessions) {
                    let (key, page) = (session.key(), page.clone());
                    let harness = session.session.harness.to_string();
                    let tile = move |cx: &App| {
                        harness_tile(&harness, CHROME_ICON, None, color(palette(cx).popover)).into_any_element()
                    };
                    // What tells it from the others of its name.
                    let (name, machine) = Self::name_of(store, session);
                    let hint = machine.map(|machine| {
                        let active = ago(session.active_at() as i64, now());
                        let open = if open.as_ref() == Some(&key) { " · Open" } else { "" };
                        format!("{machine} · Active {active}{open}")
                    });
                    let said = [Some(name.as_str()), hint.as_deref()];
                    let said = said.into_iter().flatten().collect::<Vec<_>>().join(", ");
                    let item = new_menu::entry(format!("agent-{key}"), tile, name, hint.unwrap_or_default())
                        .accessibility_label(said)
                        .checked(chosen.as_ref() == Some(&key))
                        .on_click(move |_, _, cx| {
                            let choose = |review: &mut Review| review.agent = Some(key.clone());
                            page.update(cx, |page, cx| page.change_review(choose, cx));
                        });
                    menu = menu.item(item);
                }
                menu.scrollable(true)
            })
    }
}
