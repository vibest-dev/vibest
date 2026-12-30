//! Shared inline comments UI used by Changes, Pull Requests, text files, and Markdown documents: the inline editor,
//! comment cards, bottom bar with agent picker, diff annotation helpers, code-editor rooms, and Markdown highlight/note
//! placement.

pub mod code;
pub mod host;
pub mod markdown;

use std::collections::HashMap;
use std::rc::Rc;

use rune::{Cx, El, Key, KeyEvent, ScrollSpec, TextEdit, TextStyle, Tx, col, icon, row, text};
use rune_kit::diff::{Annotation, DiffState, LineRef, Side as DiffSide};
use rune_kit::{Button, ButtonVariant, Kit, KitCx as _, Menu, MenuItem, MenuState, TextArea};
use vibest_kernel::App;
use vibest_state::automations::ago;
use vibest_state::comments::{Anchor, Comment, Line, Place, Review, Side};
use vibest_state::identity::RowId;
use vibest_state::model::{HERE, Session, Watched, environment_place};

pub use self::host::{CommentBox, CommentHooks, PollOutcome, ReviewStore, agents_overlay, agents_overlay_in};

use crate::apps::{row_of, tile};
use crate::icons;
use crate::look::for_menu;
use crate::parts::{card, inline_icon_button, pill};
use crate::prose::readable;
use crate::style::{
    BORDER_FOCUS, BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_ICON, SIZE_ICON_SM, SIZE_POPOVER, TEXT_SM,
    TEXT_XS,
};
use crate::theme::Palette;

pub const EDITOR: &str = "comment-editor";
pub const WORDS: &str = "comment-words";
pub const BAR: &str = "comments-bar";
const ROWS: (usize, usize) = (2, 12);
const MAX_LIST: f32 = 240.0;
const MAX_AGENT: f32 = 240.0;
const MAX_CHANGED_QUOTE: f32 = 100.0;

type EditWords = Rc<dyn Fn(&mut App) -> &mut TextEdit>;
pub(super) type Action = Rc<dyn Fn(&mut App)>;
type ActionTx = Rc<dyn Fn(&mut App, &mut Tx)>;
type ById = Rc<dyn Fn(&mut App, u64)>;
pub(super) type ByIdTx = Rc<dyn Fn(&mut App, u64, &mut Tx)>;

/// Callbacks wiring the shared comment UI into a feature's slot and store.
#[derive(Clone)]
pub struct CommentActions {
    pub edit_words: EditWords,
    pub keep: Action,
    pub cancel: Action,
    pub cancel_escape: ActionTx,
    pub edit: ByIdTx,
    pub remove: ById,
    pub open: ByIdTx,
    pub toggle_list: Action,
    pub toggle_agents: Action,
    pub send: Action,
}

/// Data needed to render the shared comments bar.
pub struct CommentBar<'a> {
    pub review: Option<&'a Review>,
    pub places: &'a HashMap<u64, Place>,
    pub state: &'a CommentBox,
    pub code_font: TextStyle,
    pub agent: Option<(String, Option<String>)>,
    pub is_sending: bool,
    pub menu_key: &'a str,
    pub away_writing: bool,
    pub actions: &'a CommentActions,
}

/// One row of the recipient agent menu.
pub struct AgentOption {
    pub key: RowId,
    pub widget: String,
    pub name: String,
    pub harness: String,
    pub hint: Option<String>,
    pub is_chosen: bool,
}

pub fn plural(count: usize) -> String {
    format!("{count} comment{}", if count == 1 { "" } else { "s" })
}

pub fn line_of(at: LineRef) -> Line {
    Line {
        side: match at.side {
            DiffSide::Old => Side::Old,
            DiffSide::New => Side::New,
        },
        number: at.line as usize,
    }
}

pub fn line_ref(line: Line) -> Option<LineRef> {
    let side = match line.side {
        Side::Old => DiffSide::Old,
        Side::New => DiffSide::New,
    };
    Some(LineRef::new(side, u32::try_from(line.number).ok()?))
}

/// Whether a line of a file in a `DiffState` is currently scrolled into sight.
pub fn is_line_in_sight(diff: &DiffState, file: usize, line: LineRef) -> bool {
    let mut rows = diff.visible_rows().filter_map(|row| diff.row_meta(row));
    rows.any(|row| {
        row.file == file
            && match line.side {
                DiffSide::Old => row.old_line == Some(line.line),
                DiffSide::New => row.new_line == Some(line.line),
            }
    })
}

/// Annotations for every comment (plus a new in-progress comment) that currently maps to a diff line.
pub fn diff_annotations(
    review: Option<&Review>,
    position: impl Fn(&Comment) -> Option<(usize, LineRef)>,
) -> Vec<Annotation> {
    let comments = review.map_or(&[][..], |review| review.comments.as_slice());
    let new = review
        .and_then(|review| review.writing.as_ref())
        .filter(|comment| comment.id == 0);
    comments
        .iter()
        .chain(new)
        .filter_map(|comment| {
            let (file, at) = position(comment)?;
            Some(Annotation::new(file, at, comment.id.to_string()))
        })
        .collect()
}

/// Builds the inline element (editor or card) for one diff annotation id.
pub fn diff_annotation(
    review: Option<&Review>,
    places: &HashMap<u64, Place>,
    state: &CommentBox,
    code_font: TextStyle,
    actions: &CommentActions,
    annotation_id: &str,
    k: &Kit,
) -> El {
    let is = |comment: &&Comment| comment.id.to_string() == annotation_id;
    if let Some(comment) = review.and_then(|review| review.writing.as_ref()).filter(is) {
        return editor(
            comment,
            places.get(&comment.id),
            &state.words,
            code_font,
            None,
            actions,
            k,
        );
    }
    let comments = review.map_or(&[][..], |review| review.comments.as_slice());
    comments.iter().find(is).map_or_else(col, |comment| {
        comment_card(comment, places.get(&comment.id), false, code_font, actions, k)
    })
}

/// The original lines or quoted passage, shown once the source has changed underneath the comment.
fn changed_quote(comment: &Comment, place: Option<&Place>, code_font: TextStyle, p: &Palette) -> Option<El> {
    if place.is_some() {
        return None;
    }
    let inner = match &comment.anchor {
        Anchor::Lines(line) => col().w_full().children(
            line.marked
                .lines()
                .map(|line| text(line).font(code_font).color(p.muted_foreground).truncate()),
        ),
        Anchor::TextLines(lines) => col().w_full().children(lines.marked.split('\n').map(|line| {
            text(if line.is_empty() { " " } else { line })
                .font(code_font)
                .color(p.muted_foreground)
                .truncate()
        })),
        Anchor::Passage(passage) => col()
            .w_full()
            .pl(INLINE_GAP)
            .border_sides([0.0, 0.0, 0.0, BORDER_FOCUS], p.border)
            .child(
                text(passage.quote.as_str())
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .wrap()
                    .w_full(),
            ),
        Anchor::Page(page) => {
            let about = page.about.as_ref()?;
            let words = about.text.trim();
            if words.is_empty() || ["html", "body"].contains(&about.tag.as_str()) {
                return None;
            }
            col()
                .w_full()
                .pl(INLINE_GAP)
                .border_sides([0.0, 0.0, 0.0, BORDER_FOCUS], p.border)
                .child(text(words).font(TEXT_XS).color(p.muted_foreground).wrap().w_full())
        }
    };
    Some(
        col()
            .key("changed-quote")
            .w_full()
            .max_h(MAX_CHANGED_QUOTE)
            .scroll(ScrollSpec { stick_bottom: false })
            .child(inner),
    )
}

/// The inline comment editor card. When `copy_on_empty` is `Some`, Cmd+C copies those selected words while the new
/// field is still empty.
pub fn editor(
    comment: &Comment,
    place: Option<&Place>,
    words: &TextEdit,
    code_font: TextStyle,
    copy_on_empty: Option<String>,
    actions: &CommentActions,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let about = comment.location_label(place, true);
    let edit_words = actions.edit_words.clone();
    let edit_words_check = actions.edit_words.clone();
    let keep_submit = actions.keep.clone();
    let cancel_esc = actions.cancel_escape.clone();
    let cancel_btn = actions.cancel.clone();
    let keep_btn = actions.keep.clone();
    let copy_text = (comment.id == 0).then_some(copy_on_empty).flatten();
    let field = TextArea::new(words)
        .label("Comment")
        .placeholder("What is wrong here?")
        .auto_grow(ROWS.0, ROWS.1)
        .plain()
        .width(None)
        .on_edit(move |app: &mut App| (edit_words)(app))
        .on_submit(move |app: &mut App, _: &mut Tx| (keep_submit)(app))
        .on_key_preview(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
            if event.edit_command() == Some('c')
                && let Some(copied) = copy_text.as_deref()
                && (edit_words_check)(app).text.is_empty()
            {
                tx.copy(copied);
                return true;
            }
            let leaves = event.key == Key::Escape;
            if leaves {
                (cancel_esc)(app, tx);
            }
            leaves
        })
        .build(k);
    let cancel = pill("Cancel", false).on_press(move |app: &mut App| (cancel_btn)(app));
    let keep = pill("Comment", true).on_press(move |app: &mut App| (keep_btn)(app));
    card(&p)
        .key(EDITOR)
        .w_full()
        .preserve_focus_on_press(false)
        .gap(INLINE_GAP_TIGHT)
        .child(text(about).font(TEXT_XS).color(p.muted_foreground).truncate())
        .children(changed_quote(comment, place, code_font, &p))
        .child(field.key(WORDS).w_full())
        .child(
            row()
                .w_full()
                .justify_end()
                .gap(INLINE_GAP)
                .child(cancel.build(k).key("comment-cancel"))
                .child(keep.build(k).key("comment-keep")),
        )
}

/// A saved comment card, either inline in a diff/document or listed in the bottom bar.
pub fn comment_card(
    comment: &Comment,
    place: Option<&Place>,
    listed: bool,
    code_font: TextStyle,
    actions: &CommentActions,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let number = comment.id;
    let kind = if listed { "listed" } else { "shown" };
    let name = |what: &str| format!("{kind}-{what}-{number}");
    let location = comment.location_label(place, listed);
    let sent = (!comment.is_unsent()).then(|| text("Sent").font(TEXT_XS).color(p.muted_foreground).key(name("sent")));
    let edit_fn = actions.edit.clone();
    let edits = inline_icon_button(&icons::SQUARE_PEN, "Edit", false)
        .on_press(move |app: &mut App, tx: &mut Tx| (edit_fn)(app, number, tx));
    let remove_fn = actions.remove.clone();
    let removes =
        inline_icon_button(&icons::X, "Remove", false).on_press(move |app: &mut App| (remove_fn)(app, number));
    let about = text(location.as_str())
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
        .children(changed_quote(comment, place, code_font, &p))
        .child(
            text(comment.text.as_str())
                .font(TEXT_SM)
                .color(p.foreground)
                .wrap()
                .w_full(),
        );
    if !listed {
        return readable(drawn).preserve_focus_on_press(false);
    }
    let open_fn = actions.open.clone();
    drawn
        .label(format!("{location}: {}", comment.text))
        .focusable(true)
        .hover_fill(p.accent)
        .on_press(move |app: &mut App, tx: &mut Tx| (open_fn)(app, number, tx))
}

/// The bottom bar shared by Changes, Pull Requests, and Markdown documents.
pub fn bar(view: &CommentBar<'_>, k: &Kit, p: &Palette) -> Option<El> {
    let comments = view.review.map_or(&[][..], |review| review.comments.as_slice());
    let writing = view
        .review
        .and_then(|review| review.writing.as_ref())
        .filter(|_| view.away_writing);
    if comments.is_empty() && writing.is_none() {
        return None;
    }
    let unsent = comments.iter().filter(|comment| comment.is_unsent()).count();
    let is_writing = view.review.is_some_and(|review| review.writing.is_some());
    let idle = is_writing || view.is_sending || view.agent.is_none();
    let list = view.state.unfolded.then(|| {
        col()
            .key("comments-list")
            .w_full()
            .max_h(MAX_LIST)
            .scroll(ScrollSpec { stick_bottom: false })
            .gap(INLINE_GAP_TIGHT)
            .children(comments.iter().map(|comment| {
                comment_card(
                    comment,
                    view.places.get(&comment.id),
                    true,
                    view.code_font,
                    view.actions,
                    k,
                )
            }))
    });
    let foot = (!comments.is_empty()).then(|| {
        let folds_label = match unsent {
            0 => format!("{} sent", plural(comments.len())),
            count => plural(count),
        };
        let folds_text = folds_label.clone();
        let toggle_list = view.actions.toggle_list.clone();
        let folds = Button::new(folds_label)
            .variant(ButtonVariant::GhostMuted)
            .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
            .label_with(move |font, ink| text(folds_text).font(font).color(ink).truncate().shrink().min_w(0.0))
            .on_press(move |app: &mut App| (toggle_list)(app))
            .build(k)
            .key("comments")
            .shrink()
            .min_w(0.0);
        let right = (unsent > 0).then(|| {
            let send_fn = view.actions.send.clone();
            let send = pill("Send", true)
                .disabled(idle)
                .on_press(move |app: &mut App| (send_fn)(app));
            row()
                .shrink()
                .min_w(0.0)
                .gap(INLINE_GAP)
                .center_y()
                .child(agent_button(view, k))
                .child(send.build(k).key("comments-send"))
        });
        row()
            .w_full()
            .gap(INLINE_GAP)
            .justify_between()
            .center_y()
            .child(folds)
            .children(right)
    });
    Some(
        col()
            .key(BAR)
            .w_full()
            .gap(INLINE_GAP_TIGHT)
            .px(EDGE)
            .py(INLINE_GAP_TIGHT)
            .border_sides([BORDER_LINE, 0.0, 0.0, 0.0], p.border)
            .children(writing.map(|comment| {
                editor(
                    comment,
                    view.places.get(&comment.id),
                    &view.state.words,
                    view.code_font,
                    None,
                    view.actions,
                    k,
                )
            }))
            .children(list)
            .children(foot),
    )
}

/// The name of a session, and its machine when another one of the project has the same name.
pub fn agent_name(sessions: &[Session], state: &Watched, session: &Session) -> (String, Option<String>) {
    let title = |session: &Session| match session.session.title.as_str() {
        "" => session.id().to_string(),
        title => title.to_string(),
    };
    let own = title(session);
    let same = sessions.iter().filter(|other| title(other) == own).count();
    let machine = (same > 1).then(|| {
        let place = environment_place(state, session.environment_id());
        place.label.unwrap_or_else(|| HERE.into())
    });
    (own, machine)
}

/// Builds menu items for all live sessions of the project.
pub fn agent_options(
    sessions: &[Session],
    state: &Watched,
    chosen: Option<&RowId>,
    open: Option<&RowId>,
    now_ms: i64,
) -> Vec<AgentOption> {
    sessions
        .iter()
        .map(|session| {
            let key = session.key();
            let (name, machine) = agent_name(sessions, state, session);
            let hint = machine.map(|machine| {
                let active = ago(session.active_at() as i64, now_ms);
                let open = if open == Some(&key) { " · Open" } else { "" };
                format!("{machine} · Active {active}{open}")
            });
            AgentOption {
                is_chosen: chosen == Some(&key),
                widget: session.widget(),
                harness: session.session.harness.clone(),
                key,
                name,
                hint,
            }
        })
        .collect()
}

fn agent_button(view: &CommentBar<'_>, k: &Kit) -> El {
    let (name, machine) = view.agent.clone().unwrap_or_else(|| ("Choose an agent".into(), None));
    let said = [Some(name.as_str()), machine.as_deref()];
    let said: Vec<&str> = said.into_iter().flatten().collect();
    let words = said.join(" · ");
    let button = Button::new(words.clone())
        .variant(ButtonVariant::GhostMuted)
        .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
        .label_with(move |font, ink| text(words).font(font).color(ink).truncate().shrink().min_w(0.0))
        .build(k)
        .key("comments-agent")
        .label(format!("Send to: {}", said.join(", ")))
        .shrink()
        .min_w(0.0)
        .max_w(MAX_AGENT);
    let toggle_agents = view.actions.toggle_agents.clone();
    Menu::new(view.menu_key)
        .trigger(button)
        .open(view.state.agents.is_open())
        .on_toggle(move |app: &mut App| (toggle_agents)(app))
        .build_trigger(k)
        .shrink()
        .min_w(0.0)
}

/// Renders the open recipient agent menu overlay.
pub fn agents_menu(
    menu_key: &str,
    state: &MenuState,
    open_mut: impl Fn(&mut App) -> &mut MenuState + 'static,
    options: Vec<AgentOption>,
    choose: impl Fn(&mut App, RowId) + Clone + 'static,
    cx: &mut Cx<App>,
    over: &mut Vec<El>,
) {
    if !state.is_open() {
        return;
    }
    let k = cx.kit();
    let mut menu = Menu::new(menu_key).min_width(SIZE_POPOVER).max_width(SIZE_POPOVER);
    for option in options {
        let key = option.key;
        let choose = choose.clone();
        let item = MenuItem::new(option.name)
            .key(format!("agent-{}", option.widget))
            .lead(tile(row_of(&option.harness), SIZE_ICON, None, &k))
            .checked(option.is_chosen)
            .on_select(move |app: &mut App| choose(app, key.clone()));
        menu = menu.item(match option.hint {
            Some(hint) => item.description(hint),
            None => item,
        });
    }
    menu.open_state(state, open_mut).build_overlay(&for_menu(&k), over);
}

/// Unsent comment count shown on a file row in Changes, Files, and Library.
pub fn count_badge(count: usize, p: &Palette) -> Option<El> {
    (count > 0).then(|| {
        row()
            .center_y()
            .gap(INLINE_GAP_TIGHT)
            .child(icon(&icons::SQUARE_PEN, SIZE_ICON_SM).color(p.muted_foreground))
            .child(text(count.to_string()).font(TEXT_XS).color(p.muted_foreground))
    })
}

#[cfg(test)]
mod tests {
    use rune::El;
    use vibest_state::comments::{Comment, Line, Lines, Review, Side};

    use super::*;
    use crate::theme::Palette;

    fn find_key<'a>(el: &'a El, target: &str) -> Option<&'a El> {
        if el.key.as_deref() == Some(target) {
            return Some(el);
        }
        el.children.iter().find_map(|child| find_key(child, target))
    }

    fn dummy_actions() -> CommentActions {
        CommentActions {
            edit_words: Rc::new(|_| unreachable!()),
            keep: Rc::new(|_| {}),
            cancel: Rc::new(|_| {}),
            cancel_escape: Rc::new(|_, _| {}),
            edit: Rc::new(|_, _, _| {}),
            remove: Rc::new(|_, _| {}),
            open: Rc::new(|_, _, _| {}),
            toggle_list: Rc::new(|_| {}),
            toggle_agents: Rc::new(|_| {}),
            send: Rc::new(|_| {}),
        }
    }

    #[test]
    fn send_button_is_disabled_while_a_comment_is_being_written() {
        let patch = "@@ -1,1 +1,1 @@\n-old\n+new\n";
        let make = |text: &str| {
            let mut comment = Comment::on_diff(
                "a.rs".into(),
                Lines {
                    start: Line {
                        side: Side::New,
                        number: 1,
                    },
                    end: Line {
                        side: Side::New,
                        number: 1,
                    },
                },
                patch,
            )
            .unwrap();
            comment.text = text.into();
            comment
        };
        let mut review = Review {
            writing: Some(make("First kept comment")),
            ..Default::default()
        };
        review.keep_writing();
        review.writing = Some(make("Second unfinished comment"));

        let kit = Kit::neutral(false);
        let p = kit.ext::<Palette>();
        let state = CommentBox::default();
        let places = HashMap::new();
        let actions = dummy_actions();
        let el = bar(
            &CommentBar {
                review: Some(&review),
                places: &places,
                state: &state,
                code_font: TEXT_SM,
                agent: Some(("Helper".into(), None)),
                is_sending: false,
                menu_key: "agents",
                away_writing: false,
                actions: &actions,
            },
            &kit,
            &p,
        )
        .unwrap();
        let send = find_key(&el, "comments-send").unwrap();
        assert!(
            send.cold.a11y.disabled,
            "Send must stay disabled while another comment is open in the editor"
        );

        review.writing = None;
        let el = bar(
            &CommentBar {
                review: Some(&review),
                places: &places,
                state: &state,
                code_font: TEXT_SM,
                agent: Some(("Helper".into(), None)),
                is_sending: false,
                menu_key: "agents",
                away_writing: false,
                actions: &actions,
            },
            &kit,
            &p,
        )
        .unwrap();
        let send = find_key(&el, "comments-send").unwrap();
        assert!(!send.cold.a11y.disabled, "Send enables once the editor is closed");
    }

    #[test]
    fn send_controls_disappear_once_every_comment_is_sent() {
        let patch = "@@ -1,1 +1,1 @@\n-old\n+new\n";
        let mut comment = Comment::on_diff(
            "a.rs".into(),
            Lines {
                start: Line {
                    side: Side::New,
                    number: 1,
                },
                end: Line {
                    side: Side::New,
                    number: 1,
                },
            },
            patch,
        )
        .unwrap();
        comment.text = "Check this line".into();
        let mut review = Review {
            writing: Some(comment),
            ..Default::default()
        };
        review.keep_writing();
        let went = review.unsent();
        review.sent(&went);

        let kit = Kit::neutral(false);
        let p = kit.ext::<Palette>();
        let state = CommentBox::default();
        let places = HashMap::new();
        let actions = dummy_actions();
        let el = bar(
            &CommentBar {
                review: Some(&review),
                places: &places,
                state: &state,
                code_font: TEXT_SM,
                agent: Some(("Helper".into(), None)),
                is_sending: false,
                menu_key: "agents",
                away_writing: false,
                actions: &actions,
            },
            &kit,
            &p,
        )
        .unwrap();
        assert!(find_key(&el, "comments").is_some());
        assert!(find_key(&el, "comments-agent").is_none());
        assert!(find_key(&el, "comments-send").is_none());
    }

    #[test]
    fn long_changed_quote_is_capped_and_keeps_editor_buttons_in_view() {
        fn view((comment, words): &(Comment, TextEdit), _: &mut Cx<(Comment, TextEdit)>) -> El {
            let kit = Kit::neutral(false);
            let actions = dummy_actions();
            col()
                .w_full()
                .child(editor(comment, None, words, TEXT_SM, None, &actions, &kit))
        }

        let long_log = (1..=30).map(|n| format!("line {n}")).collect::<Vec<_>>().join("\n");
        let comment = Comment::on_text_lines("build.log".into(), 1..=30, &long_log).unwrap();
        let mut rt = rune::Runtime::new(
            (comment, TextEdit::new("")),
            view,
            (400.0, 360.0),
            rune::Env::new(true, 1.0),
        );
        rt.frame(0.0);
        rt.settle_all();
        rt.frame(1.0 / 60.0);

        let quote = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("changed-quote"))
            .unwrap()
            .rect;
        let keep = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("comment-keep"))
            .unwrap()
            .rect;
        let cancel = rt
            .elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("comment-cancel"))
            .unwrap()
            .rect;
        assert!(
            quote[3] <= MAX_CHANGED_QUOTE + 0.5,
            "changed quote must stay bounded: {quote:?}"
        );
        assert!(
            keep[1] + keep[3] < 360.0 && cancel[1] + cancel[3] < 360.0,
            "Comment and Cancel must stay inside the viewport: keep={keep:?} cancel={cancel:?}"
        );
    }
}
