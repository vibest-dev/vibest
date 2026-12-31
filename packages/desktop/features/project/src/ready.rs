//! The "Ready to review" section of Overview: one row per finished person-started agent the person
//! has not looked at yet, with its last reply, results and folded helpers, followed by remaining
//! in-review issues without a person-started agent.

use std::collections::HashSet;

use rune::{El, Tx, col, row, text};
use rune_kit::Kit;
use vibest_api::types::IssueInfo;
use vibest_client::live::now;
use vibest_client::review_work::ReviewWork;
use vibest_client::store::STORE;
use vibest_kernel::{App, Slot};
use vibest_state::branch::ChangeTotals;
use vibest_state::identity::RowId;
use vibest_state::issues::{IssuePull, issue_pulls};
use vibest_state::model::{Session, relative_time};
use vibest_state::panel_tabs::{IssueRef, PanelTab, file_name};
use vibest_state::pulls::PullRow;
use vibest_state::review::{ReadyAgent, ReadyChild, ReadyToReview, ReviewDocument, agent_pull};
use vibest_ui::changed::line_counts;
use vibest_ui::parts::{
    chevron, file_tile, icon_place, inline_icon_button, ringed, section_label, status_icon, thing_in_icon_place,
};
use vibest_ui::style::{
    BUTTON_ICON_XS_SIZE, BUTTON_XS_HEIGHT, INLINE_GAP, LIST_ROW_HEIGHT, LIST_ROW_ROUNDED, RADIUS_SM, SIZE_ICON,
    SIZE_ICON_SM, SIZE_TILE_SM, SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, icons, motion, things};

use crate::agents::can_open;
use crate::issue_card::{open_link, pull_mark};
use crate::{pulls, show_last_reply};

#[derive(Default)]
pub(crate) struct Unfolded {
    keys: HashSet<RowId>,
    version: u64,
    /// The `(store_version, unfolded_version)` last polled while Overview showed; None while hidden.
    seen: Option<(u64, u64)>,
}

pub(crate) static REVIEW_WORK: Slot<ReviewWork> = Slot::new();
pub(crate) static UNFOLDED: Slot<Unfolded> = Slot::new();

pub(crate) fn poll(app: &mut App, tx: &mut Tx) -> bool {
    if !app[&STORE].shows(PanelTab::Overview) {
        if app[&UNFOLDED].seen.is_some() {
            app[&UNFOLDED].seen = None;
        }
        if app[&REVIEW_WORK].is_reading() {
            app[&REVIEW_WORK].cancel();
        }
        return false;
    }
    let finished = app[&REVIEW_WORK].has_finished();
    let now = (app.version(&STORE), app[&UNFOLDED].version);
    if !finished && app[&UNFOLDED].seen == Some(now) {
        return false;
    }
    app[&UNFOLDED].seen = Some(now);
    let mut work = std::mem::take(&mut app[&REVIEW_WORK]);
    let updated = {
        let store = &app[&STORE];
        let ready = store.ready_to_review();
        let shown = shown_sessions(&ready, &app[&UNFOLDED].keys);
        let needs = finished || work.has_news(store, &shown);
        if needs {
            if finished {
                let owner = store.group().map(|group| group.key.clone());
                if vibest_ui::reading::is_scrolled(app, owner, "overview") {
                    tx.keep_on_screen("overview-needs-you");
                }
            }
            work.poll(store, &shown);
        }
        finished
    };
    app[&REVIEW_WORK] = work;
    updated
}

fn shown_sessions<'a>(ready: &ReadyToReview<'a>, unfolded: &HashSet<RowId>) -> Vec<&'a Session> {
    let mut sessions = vec![];
    for agent in &ready.agents {
        sessions.push(agent.session);
        if unfolded.contains(&agent.session.key()) {
            sessions.extend(agent.children.iter().map(|child| child.session));
        }
    }
    sessions
}

fn toggle(app: &mut App, key: &RowId) {
    let unfolded = &mut app[&UNFOLDED];
    if !unfolded.keys.remove(key) {
        unfolded.keys.insert(key.clone());
    }
    unfolded.version += 1;
}

/// Marks an agent row and all helpers folded under it as seen so the whole group leaves at once.
fn dismiss(app: &mut App, group: &[(String, String)]) {
    app[&STORE].mark_seen(group.to_vec());
}

fn group_sessions(agent: &ReadyAgent) -> Vec<(String, String)> {
    let mut seen = vec![(
        agent.session.environment_id().to_string(),
        agent.session.id().to_string(),
    )];
    seen.extend(agent.children.iter().map(|child| {
        (
            child.session.environment_id().to_string(),
            child.session.id().to_string(),
        )
    }));
    seen
}

fn open_agent(app: &mut App, environment_id: &str, session_id: &str, tx: &mut Tx) {
    let pane = RowId::session(environment_id, session_id);
    app[&STORE].open_session(environment_id, session_id);
    show_last_reply(app, &pane, tx);
}

fn many(count: usize, singular: &str) -> String {
    match count {
        1 => format!("1 {singular}"),
        n => format!("{n} {singular}s"),
    }
}

pub(crate) fn section(app: &App, k: &Kit, p: &Palette) -> Option<El> {
    let store = &app[&STORE];
    let ready = store.ready_to_review();
    if ready.is_empty() {
        return None;
    }
    let environment_id = store.project()?.member.place.environment_id.as_str();
    let known_pulls = pulls(app);
    let agents = ready
        .agents
        .iter()
        .map(|agent| agent_row(app, environment_id, agent, known_pulls, k, p));
    let issues = ready
        .issues
        .iter()
        .map(|issue| issue_row(environment_id, issue, known_pulls, k, p));
    let rows: Vec<El> = agents.chain(issues).collect();
    Some(
        col()
            .key("overview-to-review")
            .w_full()
            .gap(SPACING_1)
            .child(section_label("Ready to review", p.done))
            .children(rows),
    )
}

fn agent_row(app: &App, environment_id: &str, agent: &ReadyAgent, known_pulls: &[PullRow], k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let s = agent.session;
    let group = group_sessions(agent);
    let lead = row().w(SIZE_TILE_SM).h(TEXT_SM.line_height).center().child(apps::tile(
        apps::row_of(&s.session.harness),
        SIZE_TILE_SM,
        None,
        k,
    ));
    let age = relative_time(Some(s.active_at() as i64), now());
    let head = row()
        .w_full()
        .h(TEXT_SM.line_height)
        .center_y()
        .gap(SPACING_1_5)
        .child(
            text(s.session.title.as_str())
                .font(TEXT_SM_MEDIUM)
                .color(p.foreground)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
        .child(text(age).font(TEXT_XS).color(p.muted_foreground));
    let reply = agent.reply.as_deref().map(|sentence| {
        text(sentence)
            .font(TEXT_SM)
            .color(p.foreground)
            .wrap_anywhere()
            .w_full()
    });
    let words = col()
        .w_full()
        .pl(SPACING_1_5)
        .pr(BUTTON_ICON_XS_SIZE + SPACING_2)
        .radius(RADIUS_SM)
        .child(head)
        .children(reply);
    let words = if can_open(store, s) {
        let label = if s.session.title.is_empty() {
            "Agent"
        } else {
            s.session.title.as_str()
        };
        let (env, id) = (s.environment_id().to_string(), s.id().to_string());
        let seen = group.clone();
        ringed(words, p)
            .key(format!("ready-open-{}", s.widget()))
            .label(label)
            .focusable(true)
            .on_press(move |app: &mut App, tx: &mut Tx| {
                dismiss(app, &seen);
                open_agent(app, &env, &id, tx);
            })
    } else {
        words
    };

    let work = app[&REVIEW_WORK].said(store, s);
    let mut parts = vec![];
    if store.has_changes_of(s)
        && let Some(totals) = work.map(|work| work.totals).filter(|totals| totals.files > 0)
    {
        parts.push(changes_part(format!("ready-changes-{}", s.widget()), s, totals, p));
    }
    let pull = agent_pull(
        &s.branch,
        work.and_then(|work| work.branch.as_deref()),
        work.and_then(|work| work.base.as_deref()),
        &agent.issues,
        known_pulls,
    );
    if let Some(pull) = pull {
        parts.push(pull_part(format!("ready-pull-{}", s.widget()), &pull, k, p));
    }
    for doc in &agent.documents {
        parts.push(doc_part(
            format!("ready-doc-{}-{}", s.widget(), doc.path),
            environment_id,
            doc,
            k,
            p,
        ));
    }
    for issue in &agent.issues {
        parts.push(issue_part(
            format!("ready-issue-{}-{}", s.widget(), issue.issue_id.as_str()),
            environment_id,
            issue,
            true,
            k,
            p,
        ));
    }
    let is_open = app[&UNFOLDED].keys.contains(&s.key());
    if !agent.children.is_empty() {
        let label = many(agent.children.len(), "agent");
        let key = s.key();
        parts.push(
            part(format!("ready-agents-{}", s.widget()), label.as_str(), p)
                .expanded(is_open)
                .child(chevron(is_open, p))
                .child(part_text(label, p))
                .on_press(move |app: &mut App| toggle(app, &key)),
        );
    }
    let links = (!parts.is_empty()).then(|| row().flex_wrap().gaps(0.0, SPACING_1).pt(SPACING_1).children(parts));
    let kids = (is_open && !agent.children.is_empty()).then(|| {
        col()
            .key(format!("ready-kids-{}", s.widget()))
            .pt(SPACING_0_5)
            .children(agent.children.iter().map(|child| child_row(app, child, k, p)))
    });

    let check = inline_icon_button(&icons::CHECK, "Mark as seen", false)
        .on_press(move |app: &mut App| dismiss(app, &group))
        .build(k)
        .key(format!("ready-seen-{}", s.widget()))
        .label("Mark as seen");
    let check = row()
        .pin(None, Some(SPACING_1), Some(SPACING_1_5), None)
        .group_opacity(0.0, 1.0)
        .child(check);

    let body = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(words)
        .children(links)
        .children(kids);
    row()
        .key(format!("ready-agent-{}", s.widget()))
        .w_full()
        .items_start()
        .gap(SPACING_0_5)
        .padding(SPACING_2)
        .radius(LIST_ROW_ROUNDED)
        .hover_fill(p.accent)
        .hover_group()
        .transition(motion::fade())
        .child(lead)
        .child(body)
        .child(check)
}

fn child_row(app: &App, child: &ReadyChild, k: &Kit, p: &Palette) -> El {
    let store = &app[&STORE];
    let s = child.session;
    let totals = store
        .has_changes_of(s)
        .then(|| app[&REVIEW_WORK].said(store, s).map(|work| work.totals))
        .flatten()
        .filter(|totals| totals.files > 0);
    let title = text(s.session.title.as_str()).font(TEXT_SM).color(p.foreground);
    let title = match &child.reply {
        Some(_) => title.truncate(),
        None => title.grow(1.0).shrink().min_w(0.0).truncate(),
    };
    let reply = child.reply.as_deref().map(|sentence| {
        text(sentence)
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .grow(1.0)
            .shrink()
            .min_w(0.0)
            .truncate()
    });
    let files = totals.map(|totals| {
        row()
            .center_y()
            .gap(SPACING_1)
            .child(text(many(totals.files, "file")).font(TEXT_XS).color(p.muted_foreground))
            .children(line_counts(totals.add, totals.del, p))
    });
    let line = row()
        .w_full()
        .h(LIST_ROW_HEIGHT)
        .px(SPACING_1_5)
        .radius(RADIUS_SM)
        .gap(INLINE_GAP)
        .center_y()
        .hover_fill(p.selected)
        .child(thing_in_icon_place(apps::row_of(&s.session.harness), k))
        .child(title)
        .children(reply)
        .children(files);
    if !can_open(store, s) {
        return line;
    }
    let label = if s.session.title.is_empty() {
        "Agent"
    } else {
        s.session.title.as_str()
    };
    let (env, id) = (s.environment_id().to_string(), s.id().to_string());
    ringed(line, p)
        .key(format!("ready-kid-{}", s.widget()))
        .label(label)
        .focusable(true)
        .on_press(move |app: &mut App, tx: &mut Tx| open_agent(app, &env, &id, tx))
}

fn issue_row(environment_id: &str, issue: &IssueInfo, known_pulls: &[PullRow], k: &Kit, p: &Palette) -> El {
    let at = IssueRef::of(environment_id, issue);
    let lead = row()
        .w(SIZE_TILE_SM)
        .h(TEXT_SM.line_height)
        .center()
        .child(status_icon(issue.status, SIZE_ICON, p));
    let title = if issue.title.is_empty() {
        format!("I-{}", issue.number)
    } else {
        issue.title.to_string()
    };
    let words = ringed(
        col()
            .key(format!("ready-issue-open-{}", issue.issue_id.as_str()))
            .label(title)
            .w_full()
            .pl(SPACING_1_5)
            .radius(RADIUS_SM)
            .focusable(true)
            .child(
                text(issue.title.as_str())
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .wrap_anywhere()
                    .w_full(),
            )
            .on_press(move |app: &mut App| app[&STORE].show_issue(&at)),
        p,
    );
    let mut parts = vec![issue_part(
        format!("ready-issue-number-{}", issue.issue_id.as_str()),
        environment_id,
        issue,
        false,
        k,
        p,
    )];
    for pull in issue_pulls(issue, known_pulls) {
        parts.push(pull_part(
            format!("ready-issue-pull-{}-{}", issue.issue_id.as_str(), pull.number),
            &pull,
            k,
            p,
        ));
    }
    let body = col()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .child(words)
        .child(row().flex_wrap().gaps(0.0, SPACING_1).pt(SPACING_1).children(parts));
    row()
        .key(format!("ready-issue-row-{}", issue.issue_id.as_str()))
        .w_full()
        .items_start()
        .gap(SPACING_0_5)
        .padding(SPACING_2)
        .radius(LIST_ROW_ROUNDED)
        .hover_fill(p.accent)
        .transition(motion::fade())
        .child(lead)
        .child(body)
}

fn changes_part(key: String, session: &Session, totals: ChangeTotals, p: &Palette) -> El {
    let count = many(totals.files, "file");
    let session = session.clone();
    part(key, count.as_str(), p)
        .child(part_text(count, p))
        .children(line_counts(totals.add, totals.del, p))
        .on_press(move |app: &mut App| app[&STORE].show_changes_of(&session))
}

fn doc_part(key: String, environment_id: &str, doc: &ReviewDocument, k: &Kit, p: &Palette) -> El {
    let name = file_name(doc.path);
    let at = IssueRef::of(environment_id, doc.issue);
    let path = doc.path.to_string();
    part(key, name, p)
        .help(doc.path)
        .child(icon_place(file_tile(doc.path, SIZE_ICON_SM, k)))
        .child(part_text(name, p))
        .on_press(move |app: &mut App| app[&STORE].open_artifact(&at, &path))
}

fn issue_part(key: String, environment_id: &str, issue: &IssueInfo, with_icon: bool, k: &Kit, p: &Palette) -> El {
    let name = format!("I-{}", issue.number);
    let at = IssueRef::of(environment_id, issue);
    let mark = with_icon.then(|| apps::mark(&things::ISSUE, SIZE_ICON_SM, k));
    part(key, name.as_str(), p)
        .help(issue.title.as_str())
        .children(mark)
        .child(part_text(name, p))
        .on_press(move |app: &mut App| app[&STORE].show_issue(&at))
}

fn pull_part(key: String, pull: &IssuePull, k: &Kit, p: &Palette) -> El {
    let name = match pull.state() {
        Some(state) => format!("#{} {}", pull.number, state.label()),
        None => format!("#{}", pull.number),
    };
    let title = pull.known.map_or(pull.url, |known| known.title.as_str());
    let url = pull.url.to_string();
    part(key, name.as_str(), p)
        .help(title)
        .child(pull_mark(pull, SIZE_ICON_SM, k))
        .child(part_text(name, p))
        .on_press(move |app: &mut App, tx: &mut Tx| open_link(app, &url, tx))
}

fn part(key: String, label: impl Into<String>, p: &Palette) -> El {
    ringed(
        row()
            .key(key)
            .label(label)
            .h(BUTTON_XS_HEIGHT)
            .px(SPACING_1_5)
            .radius(RADIUS_SM)
            .gap(SPACING_1)
            .center_y()
            .hover_fill(p.selected)
            .hover_group()
            .focusable(true),
        p,
    )
}

fn part_text(words: impl Into<String>, p: &Palette) -> El {
    text(words.into())
        .font(TEXT_XS)
        .color(p.muted_foreground)
        .group_color(p.foreground)
}
