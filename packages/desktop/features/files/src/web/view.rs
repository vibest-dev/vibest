//! What stands over a live page: the marks of its comments, the card a comment is written in, and the bar that sends them.

use std::rc::Rc;

use rune::{Cx, El, Key, KeyEvent, Tx, WheelEvent, col, row, text};
use rune_kit::{Kit, MenuState, SegmentedControl, TextArea};
use vibest_client::live::now;
use vibest_client::settings::files::FILES;
use vibest_client::store::{STORE, Store, doc_review_key};
use vibest_kernel::App;
use vibest_state::model::Session;
use vibest_ui::comments::{ReviewStore as _, agent_name, agent_options, agents_menu, plural, send_controls};
use vibest_ui::marks::{self, Layer, Placement, Tool};
use vibest_ui::parts::{card, pill, segmented};
use vibest_ui::style::{BORDER_LINE, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, SIZE_POPOVER, TEXT_SM, TEXT_XS};
use vibest_ui::theme::Palette;

use super::{Live, Mark, Stage, WEB, Worn, agent, keep_writing, put, send, stop_writing, toggle, write_on};
use crate::preview::Target;

const LAYER: &str = "page-marks";
const AGENTS: &str = "page-comments-agents";
pub(super) const WORDS: &str = "page-comment-words";
/// The room the page is in, whose size says what is seen of it.
const ROOM: &str = "page-room";
const CARD_HEIGHT: f32 = 170.0;
const TOOLS: [(Tool, &str); 4] = [
    (Tool::Point, "Point"),
    (Tool::Box, "Box"),
    (Tool::Arrow, "Arrow"),
    (Tool::Pen, "Pen"),
];

/// The button in the head of the file.
pub(crate) fn button(app: &App, id: Target, k: &Kit) -> Option<El> {
    let live = app[&WEB].live.get(&id)?;
    let button = pill("Comment", live.tool.is_some());
    Some(
        button
            .on_press(move |app: &mut App| toggle(app, id))
            .build(k)
            .key(id.key("page-comment")),
    )
}

/// The page with what stands over it; None when the file on screen has none.
pub(crate) fn view(app: &App, id: Target, cx: &mut Cx<App>, k: &Kit, p: &Palette) -> Option<El> {
    let live = app[&WEB].live.get(&id)?;
    if let Some(why) = &live.problem {
        return Some(crate::said(why, p.muted_foreground));
    }
    let size = cx.layout_size(&id.key(ROOM)).unwrap_or_default();
    let worn = Worn {
        palette: p.clone(),
        is_dark: k.dark,
        zoom: app[&FILES].settings().zoom as f32,
        size,
    };
    if live.worn.borrow().as_ref() != Some(&worn) {
        live.page.wear(worn.is_dark, worn.zoom);
        live.worn.replace(Some(worn));
    }
    // shortcut: Rune rounds the wrong corners of a new view until its size changes, until that is mended there.
    let short = if live.is_settled { 0.0 } else { 1.0 };
    let page = col()
        .key(id.key("page-host"))
        .absolute(0.0, 0.0)
        .size(size[0], (size[1] - short).max(0.0))
        .native_view_under(&live.slot);
    // While comments are written, the pointer is the layer's.
    let page = if live.tool.is_some() { page.inert() } else { page };
    let stage = col()
        .key(id.key(ROOM))
        .role("group")
        .label("Page")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(page)
        .child(layer(app, id, live, size, k))
        .children(field(app, id, size, k, p));
    Some(
        col()
            .key("file-page")
            .w_full()
            .h_full()
            .child(stage)
            .children(bar(app, id, live, k, p)),
    )
}

/// The marks where their elements are now. With a tool it hears the pointer, and gives the wheel on to the page.
fn layer(app: &App, id: Target, live: &Live, size: [f32; 2], k: &Kit) -> El {
    let webs = &app[&WEB];
    let marks: Vec<marks::Mark> = webs
        .notes(id)
        .map(|notes| notes.marks.iter().filter_map(Mark::seen).collect())
        .unwrap_or_default();
    let writing = webs.writing.filter(|(at, _)| *at == id);
    let seen = live.view.unwrap_or(size);
    let size = [size[0].min(seen[0]), size[1].min(seen[1])];
    Layer::new(&id.key(LAYER), &marks, Placement::viewport(size))
        .tool(live.tool)
        .outline(live.over)
        .selected(writing.map(|(_, number)| number as usize))
        .on_finish(move |app, drawn, tx| put(app, id, drawn, tx))
        .on_press(move |app, number, tx| write_on(app, id, number as u32, tx))
        .on_escape(move |app, _| toggle(app, id))
        .on_hover(move |app, at, tx| {
            let Some(live) = app[&WEB].live.get(&id) else { return };
            match at {
                Some([x, y]) if live.tool == Some(Tool::Point) => {
                    live.page.run(&format!("vibest.over({x}, {y})"));
                    tx.live_only();
                }
                _ => {
                    if let Some(live) = app[&WEB].live.get_mut(&id) {
                        live.over = None;
                    }
                }
            }
        })
        .on_wheel(move |app, event, tx| {
            if let Some(live) = app[&WEB].live.get(&id) {
                let WheelEvent { x, y, dx, dy, .. } = event;
                live.page.run(&format!("vibest.wheel({x}, {y}, {}, {})", -dx, -dy));
            }
            tx.live_only();
            true
        })
        .build(app, k)
}

/// The card of the comment that is open, beside its element.
fn field(app: &App, id: Target, size: [f32; 2], k: &Kit, p: &Palette) -> Option<El> {
    let webs = &app[&WEB];
    let (_, number) = webs.writing.filter(|(at, _)| *at == id)?;
    let mark = webs.notes(id)?.marks.iter().find(|mark| mark.number == number)?;
    let [left, top] = marks::card_place(&mark.seen()?, Placement::viewport(size), [SIZE_POPOVER, CARD_HEIGHT])?;
    let about = mark.about.as_ref().map_or("", |about| about.path.as_str());
    let head = text(format!("{number} · {about}"))
        .font(TEXT_XS)
        .color(p.muted_foreground)
        .truncate();
    let card = card(p)
        .key("page-comment-card")
        .absolute(left, top)
        .w(SIZE_POPOVER)
        .gap(INLINE_GAP_TIGHT)
        .child(head);
    if mark.stage != Stage::Open {
        let state = match mark.stage {
            Stage::Answered => "Answered",
            _ => "The agent is at it…",
        };
        let close = pill("Close", false).on_press(|app: &mut App| stop_writing(app));
        let foot = row()
            .w_full()
            .gap(INLINE_GAP)
            .center_y()
            .child(text(state).font(TEXT_XS).color(p.muted_foreground).grow(1.0))
            .child(close.build(k).key("page-comment-close"));
        return Some(
            card.child(
                text(mark.words.as_str())
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .wrap()
                    .w_full(),
            )
            .child(foot),
        );
    }
    let words = TextArea::new(&webs.words)
        .label("Comment")
        .placeholder("What should change here?")
        .auto_grow(2, 6)
        .plain()
        .width(None)
        .on_edit(|app: &mut App| &mut app[&WEB].words)
        .on_submit(|app: &mut App, _: &mut Tx| keep_writing(app))
        .on_key_preview(|app: &mut App, event: &KeyEvent, _: &mut Tx| {
            let leaves = event.key == Key::Escape;
            if leaves {
                stop_writing(app);
            }
            leaves
        })
        .build(k);
    let remove = pill("Remove", false).on_press(move |app: &mut App| {
        app[&WEB].writing = None;
        app[&WEB].remove(id, number);
    });
    let done = pill("Comment", true).on_press(|app: &mut App| keep_writing(app));
    let foot = row()
        .w_full()
        .justify_end()
        .gap(INLINE_GAP)
        .child(remove.build(k).key("page-comment-remove"))
        .child(done.build(k).key("page-comment-keep"));
    Some(card.child(words.key(WORDS).w_full()).child(foot))
}

/// How many comments wait, whose elements are gone, and the button that sends them.
fn bar(app: &App, id: Target, live: &Live, k: &Kit, p: &Palette) -> Option<El> {
    let marks = app[&WEB].notes(id).map_or(&[][..], |notes| &notes.marks);
    let open = marks.iter().filter(|mark| mark.stage == Stage::Open).count();
    let gone: Vec<&Mark> = marks
        .iter()
        .filter(|mark| mark.about.is_some() && mark.rect.is_none())
        .collect();
    if live.tool.is_none() && open == 0 && gone.is_empty() {
        return None;
    }
    let tools = live.tool.map(|tool| {
        let chosen = TOOLS.iter().position(|(one, _)| *one == tool);
        SegmentedControl::new(&TOOLS.map(|(_, name)| name), chosen)
            .key(id.key("page-tools"))
            .segment_key(0, "page-tool-Point")
            .segment_key(1, "page-tool-Box")
            .segment_key(2, "page-tool-Arrow")
            .segment_key(3, "page-tool-Pen")
            .label("What to draw")
            .fit()
            .on_pick(move |app: &mut App, at, _: &mut Tx| {
                if let Some(live) = app[&WEB].live.get_mut(&id) {
                    live.over = None;
                    live.tool = Some(TOOLS[at].0);
                }
            })
    });
    let gone = gone.into_iter().map(|mark| {
        let words = format!("{} · this part has changed since · {}", mark.number, mark.words);
        text(words).font(TEXT_XS).color(p.muted_foreground).truncate()
    });
    let webs = &app[&WEB];
    let is_sending = webs.sending.iter().any(|sending| sending.key == super::key(&live.file));
    let foot = (open > 0).then(|| {
        let store = &app[&STORE];
        let to = agent(app, id).map(|agent| agent_name(sessions_beside(store, agent), store.watched(), agent));
        let idle = to.is_none() || is_sending || webs.writing.is_some_and(|(at, _)| at == id);
        let is_open = webs.agents.is_open() && webs.chooses == Some(id);
        let toggle_agents = Rc::new(move |app: &mut App| {
            let webs = &mut app[&WEB];
            let is_open = webs.agents.is_open() && webs.chooses == Some(id);
            webs.agents = MenuState::with_open(!is_open);
            webs.chooses = Some(id);
        });
        let send = Rc::new(move |app: &mut App| send(app, id));
        row()
            .w_full()
            .gap(INLINE_GAP)
            .justify_between()
            .center_y()
            .child(text(plural(open)).font(TEXT_SM).color(p.muted_foreground).truncate())
            .child(send_controls(
                to,
                &id.key(AGENTS),
                is_open,
                idle,
                toggle_agents,
                send,
                k,
            ))
    });
    Some(
        col()
            .key("page-bar")
            .w_full()
            .px(EDGE)
            .py(INLINE_GAP_TIGHT)
            .gap(INLINE_GAP_TIGHT)
            .border_sides([BORDER_LINE, 0.0, 0.0, 0.0], p.border)
            .children(gone)
            .children(tools.map(|tools| row().child(segmented(tools, k))))
            .children(foot),
    )
}

/// The sessions of the project this one is in: Attention shows no project of its own.
fn sessions_beside<'a>(store: &'a Store, session: &Session) -> &'a [Session] {
    let key = session.key();
    let mut groups = store.groups().iter();
    let group = groups.find(|group| group.sessions.iter().any(|session| session.key() == key));
    group.map_or(&[][..], |group| group.sessions.as_slice())
}

/// The menu of the agents that can get the comments.
pub(crate) fn agents(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let webs = &app[&WEB];
    let Some((id, live)) = webs.chooses.and_then(|id| Some((id, webs.live.get(&id)?))) else {
        return;
    };
    let (store, review) = (&app[&STORE], doc_review_key(&live.file));
    let chosen = agent(app, id);
    let sessions = chosen.map_or(store.sessions(), |chosen| sessions_beside(store, chosen));
    if !webs.agents.is_open() || sessions.is_empty() {
        return;
    }
    let (chosen, open) = (chosen.map(Session::key), store.session().map(Session::key));
    let options = agent_options(sessions, store.watched(), chosen.as_ref(), open.as_ref(), now());
    agents_menu(
        &id.key(AGENTS),
        &webs.agents,
        |app: &mut App| &mut app[&WEB].agents,
        options,
        move |app: &mut App, agent| app[&STORE].choose_comment_agent(&review, agent),
        cx,
        over,
    );
}
