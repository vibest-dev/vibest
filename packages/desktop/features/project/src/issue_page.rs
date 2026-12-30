//! The page of one issue in a tab of its own: its whole title, and all agents, files, pull requests and links that its card
//! only counts, each to be opened from here.

use rune::{Cx, El, Tx, col, icon, row, spacer, text};
use rune_kit::{Kit, KitCx as _};
use vibest_api::types::IssueStatus;
use vibest_client::store::{STORE, Store};
use vibest_kernel::App;
use vibest_state::focus::issue_label;
use vibest_state::issues::{EndedAgent, IssueFile, IssuePull, issue_parts};
use vibest_state::library::full_date;
use vibest_state::model::{Session, agent_label, failure, millis, shown_status};
use vibest_state::panel_tabs::{IssueRef, PanelTab};
use vibest_ui::beside::{PageEdge, back_button, list_button};
use vibest_ui::changed::pull_color;
use vibest_ui::clock;
use vibest_ui::parts::{chevron, file_glyph, icon_button, issue_badge, pane_text, pill, status_word};
use vibest_ui::style::{
    CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, RADIUS_MD, SIZE_ICON_SM, SIZE_READ,
    SIZE_TILE_SM, SIZE_TOOLBAR, SPACING_4, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, icons};

use crate::agents::can_open;
use crate::issue_card::{AGE_WIDTH, changed, open_link, pull_mark, title_field};
use crate::issues::{ISSUES, links, opens_statuses, start_agent, start_rename};
use crate::{change_panel, scrolls, unread_tone};

#[derive(Clone, Copy)]
struct StandaloneBar {
    is_right: bool,
    on_close: fn(&mut App),
}

pub fn view(app: &App, cx: &mut Cx<App>, at: &IssueRef, edge: Option<PageEdge>) -> El {
    view_with(app, cx, at, edge, None)
}

/// Renders an issue page standalone (front or right split on the page Attention) with its own back/close action.
pub fn view_standalone(app: &App, cx: &mut Cx<App>, at: &IssueRef, is_right: bool, on_close: fn(&mut App)) -> El {
    col()
        .key(format!("hub-issue-{}", usize::from(is_right)))
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .child(view_with(app, cx, at, None, Some(StandaloneBar { is_right, on_close })))
}

fn view_with(
    app: &App,
    cx: &mut Cx<App>,
    at: &IssueRef,
    edge: Option<PageEdge>,
    standalone: Option<StandaloneBar>,
) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let (store, issues) = (&app[&STORE], &app[&ISSUES]);
    let page_key = format!("page-{}", at.issue_id);
    let Some(issue) = store.issue(at) else {
        let problem = store.issue_problem(at);
        let words = match problem {
            Some(problem) => pane_text(&problem, unread_tone(app, &at.environment_id, &p)),
            None => pane_text("Loading issue…", p.muted_foreground),
        };
        let top = bar(edge, standalone, &k)
            .px(EDGE)
            .child(spacer())
            .children(toggle_list(edge, &k));
        return col()
            .key(page_key)
            .w_full()
            .grow(1.0)
            .shrink()
            .min_h(0.0)
            .child(top)
            .child(words);
    };
    let edited = issues.rename.as_ref();
    let title = match edited.filter(|edited| edited.on_page && edited.at == *at) {
        Some(edited) => title_field(edited, &k),
        None => text(issue.title.as_str())
            .font(TEXT_BASE_SEMIBOLD)
            .color(p.foreground)
            .wrap_anywhere()
            .w_full(),
    };
    let made = full_date(millis(&issue.created_at) as i64);
    let when = format!("Changed {} · Made on {made}", changed(app, issue));
    let head = col()
        .w_full()
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .child(title)
        .child(text(when).font(TEXT_XS).color(p.muted_foreground).wrap().w_full());
    let parts = issue_parts(issue, &links(app));
    let mut agents: Vec<El> = parts.agents.iter().map(|s| agent(app, store, s, &k, &p)).collect();
    if !parts.ended.is_empty() {
        let is_open = issues.ended.contains(&at.issue_id);
        agents.push(ended_fold(&at.issue_id, parts.ended.len(), is_open, &p));
        if is_open {
            agents.extend(parts.ended.iter().map(|agent| ended(app, agent, &k, &p)));
        }
    }
    let files = parts.files.iter().map(|each| file(at, each, &p)).collect();
    let pulls = parts.pulls.iter().map(|each| pull(each, &p)).collect();
    let links = parts.links.iter().map(|each| link(each, &p)).collect();
    let sections = [
        section("Agents", None, agents, &p),
        section("File", Some("Files"), files, &p),
        section("Pull request", Some("Pull requests"), pulls, &p),
        section("Link", Some("Links"), links, &p),
    ];
    let sections: Vec<El> = sections.into_iter().flatten().collect();
    let empty = sections.is_empty().then(|| {
        let words = text("No agent, file or pull request yet.")
            .font(TEXT_SM)
            .color(p.muted_foreground);
        row().px(CONTROL_INSET_X).child(words)
    });
    let body = col()
        .w_full()
        .max_w(SIZE_READ)
        .gap(SPACING_4)
        .pt(INLINE_GAP_TIGHT)
        .pb(SPACING_4)
        .child(head)
        .children(sections)
        .children(empty);
    let name = format!("I-{} {}", issue.number, issue.title.as_str());
    let body = scrolls(
        app,
        &format!("issue-page-{}", at.issue_id),
        col().label(name).child(body),
        &k,
    );
    col()
        .key(page_key)
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(EDGE)
        .pb(EDGE)
        .child(header(app, at, issue.status, edge, standalone, &k, &p))
        .child(body)
}

/// The row above the page, with the back arrow when narrow or standalone.
fn bar(edge: Option<PageEdge>, standalone: Option<StandaloneBar>, k: &Kit) -> El {
    let back = match standalone {
        Some(StandaloneBar {
            is_right: false,
            on_close,
        }) => Some(
            icon_button(&icons::CHEVRON_LEFT, "Back to list", false)
                .on_press(on_close)
                .build(k)
                .key("attention-ev-back"),
        ),
        Some(StandaloneBar {
            is_right: true,
            on_close,
        }) => Some(
            icon_button(&icons::X, "Close split", false)
                .on_press(on_close)
                .build(k)
                .key("attention-ev-close-right"),
        ),
        None => (edge == Some(PageEdge::Back)).then(|| {
            back_button()
                .on_press(|app: &mut App| change_panel(app, |panel| panel.lists.back(PanelTab::Issues)))
                .build(k)
                .key("issue-back")
        }),
    };
    let left = if back.is_some() { 0.0 } else { CONTROL_INSET_X };
    // In a narrow place what has no room beside the status goes below it.
    row()
        .w_full()
        .min_h(SIZE_TOOLBAR)
        .pl(left)
        .flex_wrap()
        .gaps(INLINE_GAP_TIGHT, INLINE_GAP)
        .center_y()
        .children(back)
}

fn toggle_list(edge: Option<PageEdge>, k: &Kit) -> Option<El> {
    let Some(PageEdge::ListToggle(shown)) = edge else {
        return None;
    };
    Some(
        list_button(shown, "list")
            .on_press(|app: &mut App| change_panel(app, |panel| panel.lists.toggle_list(PanelTab::Issues)))
            .build(k)
            .key("issues-toggle-list"),
    )
}

fn header(
    app: &App,
    at: &IssueRef,
    status: IssueStatus,
    edge: Option<PageEdge>,
    standalone: Option<StandaloneBar>,
    k: &Kit,
    p: &Palette,
) -> El {
    let status = issue_badge(status, k)
        .child(icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(p.muted_foreground))
        .key("issue-page-status")
        .label(format!("Change status: {}", issue_label(status)))
        .help("Change status")
        .focusable(true);
    let started = at.clone();
    let start = pill("Start an agent", false)
        .on_press(move |app: &mut App| start_agent(app, &started))
        .build(k)
        .key("issue-page-start");
    let renamed = at.clone();
    let rename = icon_button(&icons::SQUARE_PEN, "Rename", false)
        .on_press(move |app: &mut App, tx: &mut Tx| start_rename(app, &renamed, true, tx))
        .build(k)
        .key("issue-page-rename");
    let end = row()
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .child(rename)
        .children(toggle_list(edge, k));
    bar(edge, standalone, k)
        .child(opens_statuses(&app[&ISSUES], at, true, status, k))
        .child(
            text(format!("I-{}", at.number))
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .grow(1.0),
        )
        .child(row().center_y().gap(INLINE_GAP).child(start).child(end))
}

/// None without rows. The heading counts them where there can be more than one.
fn section(one: &str, more: Option<&str>, rows: Vec<El>, p: &Palette) -> Option<El> {
    if rows.is_empty() {
        return None;
    }
    let count = rows.len();
    let name = more.filter(|_| count > 1).unwrap_or(one);
    let count = more.filter(|_| count > 1).map(|_| count.to_string());
    let heading = row()
        .h(LIST_ROW_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .selection_enabled(false)
        .child(text(name).font(TEXT_XS_MEDIUM).color(p.muted_foreground))
        .children(count.map(|count| text(count).font(TEXT_XS).color(p.muted_foreground)));
    Some(col().w_full().child(heading).children(rows))
}

/// The place of a line's sign, as wide as the widest, so that the words of all sections begin on one line.
fn place(sign: El) -> El {
    row().w(SIZE_TILE_SM).h(TEXT_SM.line_height).center().child(sign)
}

/// A line of a section: a sign, the words with something under them, and what stands at its end.
fn line(name: String, sign: El, words: &str, below: Option<&str>, tone: rune::Color, p: &Palette) -> El {
    let below = below.map(|below| {
        text(below)
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .wrap_anywhere()
            .w_full()
    });
    row()
        .key(name)
        .label(words)
        .w_full()
        .px(CONTROL_INSET_X)
        .py(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP)
        .items_start()
        .radius(RADIUS_MD)
        .child(place(sign))
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .child(text(words).font(TEXT_SM).color(tone).wrap_anywhere().w_full())
                .children(below),
        )
}

/// The status and the age at the end of an agent's line.
fn state(app: &App, word: Option<El>, at: Option<i64>, p: &Palette) -> El {
    let age = at.map(|at| {
        let age = text(clock::relative_time(app, Some(at)))
            .font(TEXT_XS)
            .color(p.muted_foreground);
        row().min_w(AGE_WIDTH).justify_end().child(age)
    });
    row()
        .h(TEXT_SM.line_height)
        .center_y()
        .gap(INLINE_GAP_TIGHT)
        .children(word)
        .children(age)
}

fn agent(app: &App, store: &Store, s: &Session, k: &Kit, p: &Palette) -> El {
    let word = status_word(shown_status(s), p);
    let word = word.unwrap_or_else(|| text(agent_label(s)).font(TEXT_XS).color(p.muted_foreground));
    let sign = apps::tile(apps::row_of(&s.session.harness), SIZE_TILE_SM, None, k);
    let title = s.session.title.as_str();
    let line = line(
        format!("page-agent-{}", s.widget()),
        sign,
        title,
        failure(s),
        p.foreground,
        p,
    )
    .child(state(app, Some(word), Some(s.active_at() as i64), p));
    match can_open(store, s) {
        true => opens(line, s.environment_id(), s.id(), p),
        false => line,
    }
}

fn opens(line: El, environment_id: &str, session_id: &str, p: &Palette) -> El {
    let (environment_id, session_id) = (environment_id.to_string(), session_id.to_string());
    line.hover_fill(p.accent)
        .focusable(true)
        .on_press(move |app: &mut App| app[&STORE].open_session(&environment_id, &session_id))
}

fn ended_fold(issue_id: &str, count: usize, is_open: bool, p: &Palette) -> El {
    let toggled = issue_id.to_string();
    row()
        .key("issue-ended")
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .px(CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .center_y()
        .radius(RADIUS_MD)
        .hover_fill(p.accent)
        .expanded(is_open)
        .focusable(true)
        .child(place(chevron(is_open, p)))
        .child(text(format!("{count} ended")).font(TEXT_SM).color(p.muted_foreground))
        .on_press(move |app: &mut App| {
            let ended = &mut app[&ISSUES].ended;
            if !ended.remove(&toggled) {
                ended.insert(toggled.clone());
            }
        })
}

fn ended(app: &App, agent: &EndedAgent, k: &Kit, p: &Palette) -> El {
    let title = if agent.title.is_empty() { "Session" } else { agent.title };
    let sign = apps::tile(apps::row_of(agent.harness), SIZE_TILE_SM, None, k);
    let word = agent
        .word()
        .map(|word| text(word).font(TEXT_XS).color(p.muted_foreground));
    let line = line(
        format!("page-agent-{}", agent.session_id),
        sign,
        title,
        None,
        p.muted_foreground,
        p,
    )
    .child(state(app, word, agent.active_at, p));
    match agent.is_listed {
        true => opens(line, agent.environment_id, agent.session_id, p),
        false if agent.is_archived => line.help("This session is archived."),
        false => line,
    }
}

fn file(at: &IssueRef, file: &IssueFile, p: &Palette) -> El {
    let (at, path, below) = (at.clone(), file.path.to_string(), format!("artifacts/{}", file.path));
    let name = format!("page-file-{path}");
    line(
        name,
        file_glyph(file.path, p),
        file.title,
        Some(&below),
        p.foreground,
        p,
    )
    .hover_fill(p.accent)
    .focusable(true)
    .on_press(move |app: &mut App| app[&STORE].open_artifact(&at, &path))
}

fn pull(pull: &IssuePull, p: &Palette) -> El {
    let title = pull.known.map_or("Pull request", |known| &known.title);
    let words = format!("{title} #{}", pull.number);
    let state = pull.state().map(|state| {
        let word = text(state.label()).font(TEXT_XS).color(pull_color(state, p));
        row().h(TEXT_SM.line_height).center_y().child(word)
    });
    let line = line(
        format!("page-pull-{}", pull.url),
        pull_mark(pull, p),
        &words,
        None,
        p.foreground,
        p,
    );
    leads(line.children(state), pull.url, p)
}

fn link(url: &str, p: &Palette) -> El {
    let sign = icon(&icons::LINK, SIZE_ICON_SM).color(p.muted_foreground);
    let line = line(format!("page-link-{url}"), sign, url, None, p.foreground, p);
    leads(line, url, p)
}

fn leads(line: El, url: &str, p: &Palette) -> El {
    let url = url.to_string();
    line.hover_fill(p.accent)
        .focusable(true)
        .on_press(move |app: &mut App, tx: &mut Tx| open_link(app, &url, tx))
}
