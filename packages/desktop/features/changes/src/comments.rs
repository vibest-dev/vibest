//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes/comments.rs at 09dd61352; changed: Rune's
//! elements, and what is said is kept and sent in crates/client.
//!
//! The comments on the shown changes: written at the lines of the diff, listed below it, and sent to an agent.

use std::rc::Rc;

use rune::{Cx, El, Key, KeyEvent, ScrollSpec, TextEdit, Tx, col, icon, row, text};
use rune_kit::diff::{Annotation, DiffView, LineRange, LineRef, Side as DiffSide};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, KitCx as _, Menu, MenuItem, MenuState, TextArea};
use vibest_client::changes_page::ChangesPage;
use vibest_client::live::now;
use vibest_client::settings::files::FILES;
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::automations::ago;
use vibest_state::comments::{CHANGED, Comment, Line, Lines, Side};
use vibest_state::model::{HERE, Session, environment_place};
use vibest_ui::apps::{row_of, tile};
use vibest_ui::changed::code_font;
use vibest_ui::icons;
use vibest_ui::parts::{card, icon_button, pill};
use vibest_ui::prose::readable;
use vibest_ui::style::{
    BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON, SIZE_ICON_SM, SIZE_POPOVER, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::diff::Shown;
use crate::{CHANGES, with_page};

const EDITOR: &str = "comment-editor";
const WORDS: &str = "comment-words";
const ROWS: (usize, usize) = (2, 12);
const MAX_LIST: f32 = 240.0;
const AGENTS: &str = "comments-agents";
const MAX_AGENT: f32 = 240.0;

#[derive(Default)]
pub struct Comments {
    /// The text of the comment in the editor.
    words: TextEdit,
    /// Which comment that is, as `ChangesPage::turn` has it.
    turn: u64,
    unfolded: bool,
    /// The comment whose lines the diff goes to as soon as it has them.
    reveal: Option<u64>,
    agents: MenuState,
}

impl Comments {
    /// What the page does not know yet of the comment in the editor.
    pub fn words(&self) -> &str {
        &self.words.text
    }

    /// Leaves one line of the list, which a click opens again.
    pub fn fold(&mut self) {
        self.unfolded = false;
    }

    /// Goes on with the comment that is in the editor now.
    pub fn follow(&mut self, page: &ChangesPage) {
        if self.turn != page.turn() {
            self.turn = page.turn();
            self.words
                .replace_text(page.writing().map_or("", |comment| comment.text.as_str()));
            self.reveal = None;
        }
    }
}

fn plural(count: usize) -> String {
    format!("{count} comment{}", if count == 1 { "" } else { "s" })
}

fn line_of(at: LineRef) -> Line {
    Line {
        side: match at.side {
            DiffSide::Old => Side::Old,
            DiffSide::New => Side::New,
        },
        number: at.line as usize,
    }
}

fn write_on(app: &mut App, range: LineRange, tx: &mut Tx) {
    let lines = Lines {
        start: line_of(range.start),
        end: line_of(range.end),
    };
    with_page(app, |page, _| page.write_on(lines));
    let changes = &mut app[&CHANGES];
    let writing = changes.page.writing();
    let end = writing.and_then(|comment| position(&changes.page, &changes.diff, comment));
    // The editor stands below the last line, and is drawn only while that is in sight.
    match end.filter(|end| !changes.diff.is_in_sight(*end)) {
        Some(end) => changes.diff.diff.scroll_to_line(0, end, tx),
        None => tx.scroll_into_view(EDITOR),
    }
    tx.focus_when_shown(WORDS, false);
}

fn edit(app: &mut App, number: u64, tx: &mut Tx) {
    with_page(app, |page, store| page.edit_comment(store, number));
    app[&CHANGES].comments.reveal = Some(number);
    reveal(app, tx);
    tx.focus_when_shown(WORDS, false);
}

/// Shows the lines of a comment; its file, when they changed.
fn open(app: &mut App, number: u64, tx: &mut Tx) {
    with_page(app, |page, store| page.show_comment(store, number));
    app[&CHANGES].comments.reveal = Some(number);
    reveal(app, tx);
}

/// Scrolls to the comment the person asked for once the diff has its lines.
pub fn reveal(app: &mut App, tx: &mut Tx) -> bool {
    let changes = &app[&CHANGES];
    let comment = changes.comments.reveal.and_then(|number| {
        let review = changes.page.review()?;
        review.get(number)
    });
    let Some(at) = comment.and_then(|comment| position(&changes.page, &changes.diff, comment)) else {
        return false;
    };
    if changes.page.writing().map(|writing| writing.id) == comment.map(|comment| comment.id) {
        // The editor was below the diff until now.
        tx.focus_when_shown(WORDS, false);
    }
    let changes = &mut app[&CHANGES];
    changes.comments.reveal = None;
    changes.diff.diff.scroll_to_line(0, at, tx);
    true
}

/// The line of the shown diff that a comment stands below. None when it is about another file, or its lines changed.
fn position(page: &ChangesPage, shown: &Shown, comment: &Comment) -> Option<LineRef> {
    let (open, place) = (page.shown()?, page.place(comment)?);
    let end = place.lines.end;
    if (open.group, &open.path) != (place.group, &comment.file.path) || !shown.lines.contains(&end) {
        return None;
    }
    let side = match end.side {
        Side::Old => DiffSide::Old,
        Side::New => DiffSide::New,
    };
    Some(LineRef::new(side, u32::try_from(end.number).ok()?))
}

/// Where the comments and the editor stand in the shown diff, each with the number of its comment.
pub fn annotations(page: &ChangesPage, shown: &Shown) -> Vec<Annotation> {
    let comments = page.review().map_or(&[][..], |review| &review.comments);
    let new = page.writing().filter(|comment| comment.id == 0);
    let at = |comment: &Comment| {
        let at = position(page, shown, comment)?;
        Some(Annotation::new(0, at, comment.id.to_string()))
    };
    comments.iter().chain(new).filter_map(at).collect()
}

/// Lets the person write on the lines of the diff, and shows what they wrote below them. The unchanged lines that were
/// opened take no comment: it is found again by the lines of the diff.
pub fn on_lines(diff: DiffView<App>, shown: &Shown, k: &Rc<Kit>) -> DiffView<App> {
    let (k, lines) = (k.clone(), shown.lines.clone());
    diff.on_comment(write_on)
        .comment_filter(move |_, at| lines.contains(&line_of(at)))
        .annotation(move |app: &App, annotation: &Annotation| {
            let page = &app[&CHANGES].page;
            let is = |comment: &&Comment| comment.id.to_string() == annotation.id;
            if let Some(comment) = page.writing().filter(is) {
                return editor(app, comment, &k);
            }
            let comments = page.review().map_or(&[][..], |review| &review.comments);
            let comment = comments.iter().find(is);
            comment.map_or_else(col, |comment| drawn(app, comment, false, &k))
        })
}

/// Where the lines of a comment are now, in words.
fn lines(page: &ChangesPage, comment: &Comment) -> String {
    page.place(comment).map_or(CHANGED.into(), |place| place.lines.label())
}

/// The lines as they were when the comment was written, once the diff does not have them any more.
fn old_lines(app: &App, comment: &Comment, p: &Palette) -> Option<El> {
    if app[&CHANGES].page.place(comment).is_some() {
        return None;
    }
    let settings = app[&FILES].settings();
    let font = code_font(&settings.terminal_font, settings.terminal_font_size as f32);
    let lines = comment.marked.lines();
    Some(
        col()
            .w_full()
            .children(lines.map(|line| text(line).font(font).color(p.muted_foreground).truncate())),
    )
}

fn editor(app: &App, comment: &Comment, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let changes = &app[&CHANGES];
    let about = format!("{}, {}", comment.file.path, lines(&changes.page, comment));
    let words = TextArea::new(&changes.comments.words)
        .label("Comment")
        .placeholder("What is wrong here?")
        .auto_grow(ROWS.0, ROWS.1)
        .plain()
        .width(None)
        .on_edit(|app: &mut App| &mut app[&CHANGES].comments.words)
        .on_submit(|app: &mut App, _: &mut Tx| with_page(app, |page, _| page.keep_writing()))
        .on_key_preview(|app: &mut App, event: &KeyEvent, _: &mut Tx| {
            let leaves = event.key == Key::Escape;
            if leaves {
                with_page(app, |page, _| page.stop_writing());
            }
            leaves
        })
        .build(k);
    let cancel = pill("Cancel", false).on_press(|app: &mut App| with_page(app, |page, _| page.stop_writing()));
    let keep = pill("Comment", true).on_press(|app: &mut App| with_page(app, |page, _| page.keep_writing()));
    card(&p)
        .key(EDITOR)
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .child(text(about).font(TEXT_XS).color(p.muted_foreground).truncate())
        .children(old_lines(app, comment, &p))
        .child(words.key(WORDS).w_full())
        .child(
            row()
                .w_full()
                .justify_end()
                .gap(INLINE_GAP)
                .child(cancel.build(k).key("comment-cancel"))
                .child(keep.build(k).key("comment-keep")),
        )
}

/// A comment, in the diff or in the list, where it names its file and a click leads to its lines.
fn drawn(app: &App, comment: &Comment, listed: bool, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let number = comment.id;
    let kind = if listed { "listed" } else { "shown" };
    let name = |what: &str| format!("{kind}-{what}-{number}");
    let lines = lines(&app[&CHANGES].page, comment);
    let lines = match listed {
        true => format!("{}, {lines}", comment.file.path),
        false => lines,
    };
    let sent = (!comment.is_unsent()).then(|| text("Sent").font(TEXT_XS).color(p.muted_foreground).key(name("sent")));
    let edits = icon_button(&icons::SQUARE_PEN, "Edit", false)
        .on_press(move |app: &mut App, tx: &mut Tx| edit(app, number, tx));
    let removes = icon_button(&icons::X, "Remove", false)
        .on_press(move |app: &mut App| with_page(app, |page, _| page.remove_comment(number)));
    let about = text(lines.as_str())
        .font(TEXT_XS)
        .color(p.muted_foreground)
        .key(name("lines"));
    let head = row()
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .child(about.truncate().grow(1.0).shrink().min_w(0.0))
        .children(sent)
        .child(edits.build(k).key(name("edit")))
        .child(removes.build(k).key(name("remove")));
    let drawn = card(&p)
        .key(name("comment"))
        .w_full()
        .child(head)
        .children(old_lines(app, comment, &p))
        .child(
            text(comment.text.as_str())
                .font(TEXT_SM)
                .color(p.foreground)
                .wrap()
                .w_full(),
        );
    if !listed {
        return readable(drawn);
    }
    drawn
        .label(format!("{lines}: {}", comment.text))
        .focusable(true)
        .hover_fill(p.accent)
        .on_press(move |app: &mut App, tx: &mut Tx| open(app, number, tx))
}

/// The comments on the shown branch, and who gets them.
pub fn bar(app: &App, k: &Kit, p: &Palette) -> Option<El> {
    let changes = &app[&CHANGES];
    let page = &changes.page;
    let comments = page.review().map_or(&[][..], |review| &review.comments);
    // The editor stands here while the diff does not show its lines.
    let away = |comment: &&Comment| position(page, &changes.diff, comment).is_none();
    let writing = page.writing().filter(away);
    if comments.is_empty() && writing.is_none() {
        return None;
    }
    let unsent = comments.iter().filter(|comment| comment.is_unsent()).count();
    let idle = (unsent == 0 && page.writing().is_none()) || page.is_sending() || page.agent(&app[&STORE]).is_none();
    let list = changes.comments.unfolded.then(|| {
        col()
            .key("comments-list")
            .w_full()
            .max_h(MAX_LIST)
            .scroll(ScrollSpec { stick_bottom: false })
            .gap(INLINE_GAP_TIGHT)
            .children(comments.iter().map(|comment| drawn(app, comment, true, k)))
    });
    let foot = (!comments.is_empty()).then(|| {
        // How many the next message takes along, or went with the last ones.
        let folds = match unsent {
            0 => format!("{} sent", plural(comments.len())),
            count => plural(count),
        };
        let folds = Button::new(folds)
            .variant(ButtonVariant::GhostMuted)
            .control_size(ControlSize::Small)
            .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
            .on_press(|app: &mut App| {
                let comments = &mut app[&CHANGES].comments;
                comments.unfolded = !comments.unfolded;
            });
        let send = pill("Send", true)
            .disabled(idle)
            .on_press(|app: &mut App| with_page(app, ChangesPage::send_comments));
        row()
            .w_full()
            .gap(INLINE_GAP)
            .center_y()
            .child(folds.build(k).key("comments"))
            .child(row().grow(1.0))
            .child(agent_button(app, k))
            .child(send.build(k).key("comments-send"))
    });
    let bar = col()
        .key("comments-bar")
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .px(EDGE)
        .py(INLINE_GAP_TIGHT)
        .border_sides([BORDER_LINE, 0.0, 0.0, 0.0], p.border)
        .children(writing.map(|comment| editor(app, comment, k)))
        .children(list)
        .children(foot);
    Some(bar)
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
        place.label.unwrap_or_else(|| HERE.into())
    });
    (name(session), machine)
}

/// Says who gets the comments, and opens the menu to choose another.
fn agent_button(app: &App, k: &Kit) -> El {
    let (changes, store) = (&app[&CHANGES], &app[&STORE]);
    let (name, machine) = changes
        .page
        .agent(store)
        .map_or(("Choose an agent".into(), None), |agent| name_of(store, agent));
    let said = [Some(name.as_str()), machine.as_deref()];
    let said: Vec<&str> = said.into_iter().flatten().collect();
    let words = said.join(" · ");
    let button = Button::new(words.clone())
        .variant(ButtonVariant::GhostMuted)
        .control_size(ControlSize::Small)
        .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
        .label_with(move |_, ink| text(words).font(TEXT_XS).color(ink).truncate().shrink().min_w(0.0))
        .build(k)
        .key("comments-agent")
        .label(format!("Send to: {}", said.join(", ")))
        .shrink()
        .min_w(0.0)
        .max_w(MAX_AGENT);
    Menu::new(AGENTS)
        .trigger(button)
        .open(changes.comments.agents.is_open())
        .on_toggle(|app: &mut App| {
            let agents = &mut app[&CHANGES].comments.agents;
            *agents = MenuState::with_open(!agents.is_open());
        })
        .build_trigger(k)
        .shrink()
        .min_w(0.0)
}

/// The sessions of the project.
pub(crate) fn agents(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let (changes, store) = (&app[&CHANGES], &app[&STORE]);
    let (true, Some(group)) = (changes.comments.agents.is_open(), store.group()) else {
        return;
    };
    let k = cx.kit();
    let chosen = changes.page.agent(store).map(Session::key);
    let open = store.session().map(Session::key);
    let mut menu = Menu::new(AGENTS).min_width(SIZE_POPOVER).max_width(SIZE_POPOVER);
    for session in &group.sessions {
        let key = session.key();
        // What tells it from the others of its name.
        let (name, machine) = name_of(store, session);
        let hint = machine.map(|machine| {
            let active = ago(session.active_at() as i64, now());
            let open = if open.as_ref() == Some(&key) { " · Open" } else { "" };
            format!("{machine} · Active {active}{open}")
        });
        let item = MenuItem::new(name)
            .key(format!("agent-{}", session.widget()))
            .lead(tile(row_of(&session.session.harness), SIZE_ICON, None, &k))
            .checked(chosen.as_ref() == Some(&key))
            .on_select(move |app: &mut App| with_page(app, |page, _| page.choose_agent(key.clone())));
        menu = menu.item(match hint {
            Some(hint) => item.description(hint),
            None => item,
        });
    }
    menu.open_state(&changes.comments.agents, |app: &mut App| {
        &mut app[&CHANGES].comments.agents
    })
    .build_overlay(&k, over);
}
