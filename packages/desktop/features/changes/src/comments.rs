//! Changes-specific wiring onto the shared comments UI in `vibest_ui::comments`.

use std::rc::Rc;

use rune::{Cx, El, TextStyle, Tx};
use rune_kit::diff::{Annotation, DiffView, LineRange, LineRef};
use rune_kit::{Kit, MenuState};
use vibest_client::changes_page::ChangesPage;
use vibest_client::live::now;
use vibest_client::settings::files::FILES;
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::comments::{Comment, Lines};
use vibest_state::model::Session;
use vibest_ui::changed::code_font;
use vibest_ui::comments::{
    self, CommentActions, CommentBar, EDITOR, WORDS, agent_name, agent_options, agents_menu, diff_annotation,
    diff_annotations, is_line_in_sight, line_of, line_ref,
};
use vibest_ui::theme::Palette;

use crate::diff::Shown;
use crate::{CHANGES, with_page};

const AGENTS: &str = "comments-agents";

fn actions() -> CommentActions {
    CommentActions {
        edit_words: Rc::new(|app: &mut App| &mut app[&CHANGES].comments.words),
        keep: Rc::new(|app: &mut App| with_page(app, |page, store| page.keep_writing(store))),
        cancel: Rc::new(|app: &mut App| with_page(app, |page, store| page.stop_writing(store))),
        edit: Rc::new(edit),
        remove: Rc::new(|app: &mut App, number| with_page(app, |page, store| page.remove_comment(store, number))),
        open: Rc::new(open),
        toggle_list: Rc::new(|app: &mut App| {
            let comments = &mut app[&CHANGES].comments;
            comments.unfolded = !comments.unfolded;
        }),
        toggle_agents: Rc::new(|app: &mut App| {
            let agents = &mut app[&CHANGES].comments.agents;
            *agents = MenuState::with_open(!agents.is_open());
        }),
        send: Rc::new(|app: &mut App| with_page(app, |page, store| page.send_comments(store))),
    }
}

fn font(app: &App) -> TextStyle {
    let settings = app[&FILES].settings();
    code_font(&settings.terminal_font, settings.terminal_font_size as f32)
}

fn write_on(app: &mut App, range: LineRange, tx: &mut Tx) {
    let lines = Lines {
        start: line_of(range.start),
        end: line_of(range.end),
    };
    with_page(app, |page, store| page.write_on(store, lines));
    let (changes, store) = (&app[&CHANGES], &app[&STORE]);
    let end = changes
        .page
        .writing(store)
        .and_then(|comment| position(&changes.page, &changes.diff, comment));
    match end.filter(|(_, end)| !is_line_in_sight(&changes.diff.diff, 0, *end)) {
        Some((_, end)) => app[&CHANGES].diff.diff.scroll_to_line(0, end, tx),
        None => tx.scroll_into_view(EDITOR),
    }
    tx.focus_when_shown(WORDS, false);
}

fn edit(app: &mut App, number: u64, tx: &mut Tx) {
    with_page(app, |page, store| page.edit_comment(store, number));
    app[&CHANGES].reveal = Some(number);
    reveal(app, tx);
    tx.focus_when_shown(WORDS, false);
}

fn open(app: &mut App, number: u64, tx: &mut Tx) {
    with_page(app, |page, store| page.show_comment(store, number));
    app[&CHANGES].reveal = Some(number);
    reveal(app, tx);
}

/// Scrolls to the comment the person asked for once the diff has its lines.
pub fn reveal(app: &mut App, tx: &mut Tx) -> bool {
    let (changes, store) = (&app[&CHANGES], &app[&STORE]);
    let comment = changes
        .reveal
        .and_then(|number| changes.page.review(store)?.get(number));
    let Some((_, at)) = comment.and_then(|comment| position(&changes.page, &changes.diff, comment)) else {
        return false;
    };
    if changes.page.writing(store).map(|writing| writing.id) == comment.map(|comment| comment.id) {
        tx.focus_when_shown(WORDS, false);
    }
    let changes = &mut app[&CHANGES];
    changes.reveal = None;
    changes.diff.diff.scroll_to_line(0, at, tx);
    true
}

/// The line of the shown diff that a comment stands below. None when it is about another file, or its lines changed.
fn position(page: &ChangesPage, shown: &Shown, comment: &Comment) -> Option<(usize, LineRef)> {
    let (open, place) = (page.shown()?, page.place(comment)?);
    let (group, lines) = place.lines()?;
    let end = lines.end;
    if (Some(open.group), open.path.as_str()) != (group, comment.path()) || !shown.lines.contains(&end) {
        return None;
    }
    Some((0, line_ref(end)?))
}

pub fn annotations(page: &ChangesPage, store: &Store, shown: &Shown) -> Vec<Annotation> {
    diff_annotations(page.review(store), |comment| position(page, shown, comment))
}

pub fn on_lines(diff: DiffView<App>, shown: &Shown, k: &Rc<Kit>) -> DiffView<App> {
    let (k, lines, actions) = (k.clone(), shown.lines.clone(), actions());
    diff.on_comment(write_on)
        .comment_filter(move |_, at| lines.contains(&line_of(at)))
        .annotation(move |app: &App, annotation: &Annotation| {
            let (changes, store) = (&app[&CHANGES], &app[&STORE]);
            diff_annotation(
                changes.page.review(store),
                changes.page.places(),
                &changes.comments,
                font(app),
                &actions,
                &annotation.id,
                &k,
            )
        })
}

pub fn bar(app: &App, k: &Kit, p: &Palette) -> Option<El> {
    let (changes, store) = (&app[&CHANGES], &app[&STORE]);
    let page = &changes.page;
    let review = page.review(store);
    let away_writing = page
        .writing(store)
        .is_some_and(|comment| position(page, &changes.diff, comment).is_none());
    let sessions = store.group().map_or(&[][..], |group| group.sessions.as_slice());
    let agent = page
        .agent(store)
        .map(|session| agent_name(sessions, &store.snapshot().state, session));
    let actions = actions();
    comments::bar(
        &CommentBar {
            review,
            places: page.places(),
            state: &changes.comments,
            code_font: font(app),
            agent,
            is_sending: page.is_sending(store),
            menu_key: AGENTS,
            away_writing,
            actions: &actions,
        },
        k,
        p,
    )
}

pub(crate) fn agents(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let (changes, store) = (&app[&CHANGES], &app[&STORE]);
    let (true, Some(group)) = (changes.comments.agents.is_open(), store.group()) else {
        return;
    };
    let chosen = changes.page.agent(store).map(Session::key);
    let open = store.session().map(Session::key);
    let options = agent_options(
        &group.sessions,
        &store.snapshot().state,
        chosen.as_ref(),
        open.as_ref(),
        now(),
    );
    agents_menu(
        AGENTS,
        &changes.comments.agents,
        |app: &mut App| &mut app[&CHANGES].comments.agents,
        options,
        |app: &mut App, key| with_page(app, |page, store| page.choose_agent(store, key)),
        cx,
        over,
    );
}
