//! The still beside the link the pointer rests on: the page scaled down, the start of a document or of the code, a
//! picture, a folder, a pull request, a GitHub issue, a Vibest issue, or an agent. It is read when first shown and
//! kept until another text's links are rested on. A page in it gets no pointer and no keyboard.

use std::collections::HashMap;

use rune::{Align, Cx, Drag, El, Image, NativeView, Side, SurfaceFit, Tx, col, el, icon, row, text};
use rune_kit::{Kit, KitCx as _, popover};
use serde_json::Value;
use vibest_client::exec::{Command, Output};
use vibest_client::github_links::{GITHUB_LINKS, GitHubIssueInfo, parse_issue_info};
use vibest_client::page_files::{PageFiles, ReadResult, folder_of};
use vibest_client::preview::{Content, is_html, read_file};
use vibest_client::prose_files::{FoundFile, find_confined_file};
use vibest_client::store::STORE;
use vibest_client::work::Job;
use vibest_kernel::{App, Slot};
use vibest_page::{Event, Mode, Page};
use vibest_state::attention_links::{AttentionLink, AttentionLinkKind, attention_link, plain_words};
use vibest_state::github_links::github_issue;
use vibest_state::library::file_size;
use vibest_state::markdown_files::{LinkFileState, Scope};
use vibest_state::model::{AgentStatus, HERE_WITHIN, Session, environment_place, shown_status, status_label_of};
use vibest_state::panel_tabs::{FileMark, PanelFile, file_name};
use vibest_state::pulls::PullState;
use vibest_ui::link_tiles::tile_el;
use vibest_ui::markdown_files::link_tile_spec;
use vibest_ui::parts::{link_icon, status_icon, tone};
use vibest_ui::prose::markdown;
use vibest_ui::still::{self, Shown};
use vibest_ui::style::{
    BORDER_LINE, PANE_ROUNDED, RADIUS_MD, SIZE_ICON_SM, SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2, SPACING_3,
    TEXT_SM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, icons, tile};

use super::WEB;

const WIDTH: f32 = 320.0;
const AROUND: f32 = SPACING_1_5;
const INSIDE: [f32; 2] = [WIDTH - 2.0 * AROUND, 196.0];
/// What is shown, within its frame.
const VIEW: [f32; 2] = [INSIDE[0] - 2.0 * BORDER_LINE, INSIDE[1] - 2.0 * BORDER_LINE];
/// Square inset for a native page so its unrounded corners clear the rounded border.
const PAGE_INSET: f32 = BORDER_LINE + SPACING_0_5;
const PAGE_VIEW: [f32; 2] = [INSIDE[0] - 2.0 * PAGE_INSET, INSIDE[1] - 2.0 * PAGE_INSET];
/// A page is laid out this wide and scaled down.
const PAGE_WIDTH: f32 = 1280.0;
const PAGE_PATIENCE: f64 = 10.0;
const NOT_OPENED: &str = "This page did not open.";
const NOT_READ: &str = "This file could not be read.";
const GONE: &str = "This file is gone.";
/// Lines of code around the named one.
const LINES: usize = 9;

/// The size of a file in bytes and when it changed.
const FACTS: &str = r#"wc -c < "$1" && date -r "$1" '+%Y-%m-%d %H:%M'"#;
const LIST: &str = r#"ls -1Ap -- "$1" | head -n 12"#;
const PULL: &str = r#"gh api --hostname github.com "repos/$1/pulls/$2" && printf '\0' &&
gh api --hostname github.com "repos/$1/pulls/$2/files?per_page=2""#;
const ISSUE_API: &str = r#"gh api --hostname github.com "repos/$1/issues/$2""#;

pub(crate) static STILLS: Slot<Stills> = Slot::new();

#[derive(Default)]
pub(crate) struct Stills {
    /// Whose links these are.
    scope: Option<Scope>,
    /// [`still::left`] when they were read.
    left: u64,
    pub(super) kept: HashMap<String, Kept>,
}

pub(super) enum Kept {
    Finding(Job<FoundFile>),
    Reading {
        job: Job<Content>,
        file: PanelFile,
        named: Option<usize>,
    },
    Running(Job<Result<Output, String>>, fn(&[u8]) -> Option<Kept>),
    RunningPull {
        job: Job<Result<Output, String>>,
        repo: String,
        number: u64,
    },
    RunningGitHubIssue {
        job: Job<Result<Output, String>>,
        repo: String,
        number: u64,
    },
    Words(String),
    Code {
        lines: Vec<String>,
        first: usize,
        named: Option<usize>,
    },
    Picture(Image),
    Folder(Vec<String>),
    Facts(String),
    Pull {
        title: String,
        state: String,
        body: String,
        patch: String,
    },
    GitHubIssue {
        number: u64,
        info: GitHubIssueInfo,
    },
    Page(Box<Live>),
    AgentReading(Job<Option<String>>),
    AgentWords(Option<String>),
    Failed(&'static str),
}

pub(super) struct Live {
    slot: NativeView,
    page: Page,
    /// Of a file of the project, with the one it starts with.
    files: Option<(PageFiles, String)>,
    is_there: bool,
    since: Option<f64>,
}

pub(crate) fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let left = still::left(app);
    if app[&STILLS].left != left {
        app[&STILLS] = Stills {
            left,
            ..Stills::default()
        };
    }
    let Some(shown) = still::shown(app).cloned() else {
        return false;
    };
    let mut changed = false;
    if app[&STILLS].scope.as_ref() != Some(&shown.scope) {
        app[&STILLS].kept.clear();
        app[&STILLS].scope = Some(shown.scope.clone());
    }
    if !app[&STILLS].kept.contains_key(&shown.url) {
        let Some(kept) = start(app, &shown) else {
            return false;
        };
        app[&STILLS].kept.insert(shown.url.clone(), kept);
        changed = true;
    }
    let Some(mut kept) = app[&STILLS].kept.remove(&shown.url) else {
        return changed;
    };
    changed |= step(app, &mut kept, now, tx);
    app[&STILLS].kept.insert(shown.url.clone(), kept);
    changed
}

fn run(app: &App, on: Option<&str>, argv: &[&str], then: fn(&[u8]) -> Option<Kept>) -> Kept {
    let store = &app[&STORE];
    Kept::Running(store.work().start(store.exec().run(Command::new(on, None, argv))), then)
}

/// None for a link that has no still.
fn start(app: &mut App, shown: &Shown) -> Option<Kept> {
    let link = attention_link(&shown.url)?;
    Some(match link.kind {
        AttentionLinkKind::Web => {
            if let Some(gh) = github_issue(&link.target) {
                if let Some(info) = app[&GITHUB_LINKS].issue_info(&gh.repository, gh.number).cloned() {
                    return Some(Kept::GitHubIssue {
                        number: gh.number,
                        info,
                    });
                }
                let Some(on) = shown.scope.machine.panel_on() else {
                    return Some(Kept::Failed("This computer is not reachable."));
                };
                let num = gh.number.to_string();
                let store = &app[&STORE];
                let argv = ["sh", "-c", ISSUE_API, "gh-issue", &gh.repository, &num];
                let job = store
                    .work()
                    .start(store.exec().run(Command::new(on.as_deref(), None, &argv)));
                return Some(Kept::RunningGitHubIssue {
                    job,
                    repo: gh.repository,
                    number: gh.number,
                });
            }
            new_page(app, &link.target, None).unwrap_or(Kept::Failed(NOT_OPENED))
        }
        AttentionLinkKind::Pull => {
            let repo = link.repository?;
            let number = link.number?;
            let num = number.to_string();
            let Some(on) = shown.scope.machine.panel_on() else {
                return Some(Kept::Failed("This computer is not reachable."));
            };
            let store = &app[&STORE];
            let argv = ["sh", "-c", PULL, "pr", &repo, &num];
            let job = store
                .work()
                .start(store.exec().run(Command::new(on.as_deref(), None, &argv)));
            Kept::RunningPull { job, repo, number }
        }
        // Drawn from what the store holds.
        AttentionLinkKind::Issue => return None,
        AttentionLinkKind::Agent => {
            let store = &app[&STORE];
            let env = shown.scope.vibest_project.as_ref().map(|(env, _, _)| env.as_str());
            let session = store.linked_session(env, &link.target)?;
            if store.session_last_words(session).is_some() {
                return None;
            }
            Kept::AgentReading(store.read_session_last_words(session.environment_id(), session.id()))
        }
        AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document => {
            Kept::Finding(find_confined_file(&app[&STORE], shown.scope.clone(), link.target))
        }
    })
}

/// A web address, or with `files` the file of the project that they start with.
fn new_page(app: &App, target: &str, files: Option<PageFiles>) -> Option<Kept> {
    let slot = NativeView::new();
    let mode = if files.is_some() { Mode::Local } else { Mode::Web };
    let page = Page::new_still(&slot, app[&WEB].waker.clone()?, mode)?;
    let files = match files {
        Some(files) => {
            page.open(target);
            Some((files, target.to_owned()))
        }
        None => {
            page.open_url(target);
            None
        }
    };
    Some(Kept::Page(Box::new(Live {
        slot,
        page,
        files,
        is_there: false,
        since: None,
    })))
}

fn step(app: &mut App, kept: &mut Kept, now: f64, tx: &mut Tx) -> bool {
    let next = match kept {
        Kept::Finding(job) => job.take().map(|found| found_file(app, found)),
        Kept::Reading { job, file, named } => job.take().map(|content| read(app, file, *named, content)),
        Kept::Running(job, then) => job.take().map(|output| {
            let out = output.ok().filter(Output::ok);
            out.and_then(|output| then(&output.stdout))
                .unwrap_or(Kept::Failed(NOT_READ))
        }),
        Kept::RunningPull { job, repo, number } => job.take().map(|output| {
            let out = output.ok().filter(Output::ok);
            match out.and_then(|output| pull(&output.stdout)) {
                Some((state, kept)) => {
                    if let Some(state) = state {
                        app[&GITHUB_LINKS].record_pull_state(repo, *number, state);
                    }
                    kept
                }
                None => Kept::Failed(NOT_READ),
            }
        }),
        Kept::RunningGitHubIssue { job, repo, number } => job.take().map(|output| {
            let out = output.ok().filter(Output::ok);
            match out.and_then(|output| parse_issue_info(&output.stdout)) {
                Some(info) => {
                    app[&GITHUB_LINKS].record_issue_info(repo, *number, info.clone());
                    Kept::GitHubIssue { number: *number, info }
                }
                None => Kept::Failed(NOT_READ),
            }
        }),
        Kept::Page(live) => match heard(live, now, tx) {
            Some(changed) => return changed,
            None => Some(Kept::Failed(NOT_OPENED)),
        },
        Kept::AgentReading(job) => job.take().map(Kept::AgentWords),
        _ => None,
    };
    next.map(|next| *kept = next).is_some()
}

/// Whether there is something new to draw; None for a page that did not open.
fn heard(live: &mut Live, now: f64, tx: &mut Tx) -> Option<bool> {
    let mut changed = false;
    if let Some((files, entry)) = &mut live.files {
        for (id, path, read) in files.take() {
            let bytes = match &read {
                ReadResult::Ready(bytes) => Some((path.as_str(), bytes.as_slice())),
                _ if path == *entry => return None,
                _ => None,
            };
            live.page.answer(id, bytes);
        }
    }
    for event in live.page.take_events() {
        match event {
            Event::Asked { id, path } => match &mut live.files {
                Some((files, _)) => files.read(id, path),
                None => live.page.answer(id, None),
            },
            Event::Loaded => {
                live.is_there = true;
                changed = true;
            }
            Event::Failed(_) => return None,
            _ => {}
        }
    }
    if !live.is_there {
        let since = *live.since.get_or_insert_with(|| {
            tx.wake_at(now + PAGE_PATIENCE);
            now
        });
        if now >= since + PAGE_PATIENCE {
            return None;
        }
    }
    Some(changed)
}

fn found_file(app: &App, found: FoundFile) -> Kept {
    match found {
        FoundFile::Ready(file, _) if is_html(&file.path) => {
            let files = PageFiles::new(&app[&STORE], &file);
            new_page(app, folder_of(&file).1, Some(files)).unwrap_or(Kept::Failed(NOT_OPENED))
        }
        FoundFile::Ready(file, mark) => {
            let named = match mark {
                Some(FileMark::Lines(lines)) => Some(*lines.start()),
                _ => None,
            };
            let job = app[&STORE].work().start(read_file(app[&STORE].exec(), &file));
            Kept::Reading { job, file, named }
        }
        FoundFile::Folder { file, .. } => {
            let argv = ["sh", "-c", LIST, "still", &file.path];
            run(app, file.on.as_deref(), &argv, |out| {
                Some(Kept::Folder(
                    String::from_utf8_lossy(out).lines().map(str::to_owned).collect(),
                ))
            })
        }
        FoundFile::Missing(_) => Kept::Failed(GONE),
        FoundFile::Unavailable(_) => Kept::Failed(NOT_READ),
    }
}

fn read(app: &App, file: &PanelFile, named: Option<usize>, content: Content) -> Kept {
    match content {
        Content::Image(bytes) => tile::picture(app, bytes).map_or(Kept::Failed(NOT_READ), Kept::Picture),
        Content::Text {
            document: Some(document),
            ..
        } => Kept::Words(document.lines().take(30).collect::<Vec<_>>().join("\n")),
        Content::Text { text, .. } => {
            let first = named.map_or(0, |line| line.saturating_sub(LINES / 2 + 1));
            Kept::Code {
                lines: text.lines().skip(first).take(LINES).map(str::to_owned).collect(),
                first,
                named,
            }
        }
        // Not something to show a part of.
        Content::Message(_) => {
            let argv = ["sh", "-c", FACTS, "still", &file.path];
            run(app, file.on.as_deref(), &argv, |out| {
                let words = String::from_utf8_lossy(out);
                let (size, changed) = words.trim().split_once('\n')?;
                Some(Kept::Facts(format!(
                    "{}, changed {changed}",
                    file_size(size.trim().parse().ok()?)
                )))
            })
        }
        Content::Unread(_) => Kept::Failed(NOT_READ),
    }
}

fn pull(out: &[u8]) -> Option<(Option<PullState>, Kept)> {
    let mut parts = out.split(|byte| *byte == 0);
    let pull: Value = serde_json::from_slice(parts.next()?).ok()?;
    let files: Value = serde_json::from_slice(parts.next()?).ok()?;
    let word = |value: &Value| value.as_str().unwrap_or_default().to_owned();
    let (state, parsed_state) = match (pull["merged"].as_bool(), pull["draft"].as_bool()) {
        (Some(true), _) => ("merged".into(), Some(PullState::Merged)),
        (_, Some(true)) => ("draft".into(), Some(PullState::Draft)),
        _ => {
            let s = word(&pull["state"]);
            let parsed = if s.eq_ignore_ascii_case("closed") {
                Some(PullState::Closed)
            } else if s.eq_ignore_ascii_case("open") {
                Some(PullState::Open)
            } else {
                None
            };
            (s, parsed)
        }
    };
    let patch = files[0]["patch"].as_str().unwrap_or_default();
    Some((
        parsed_state,
        Kept::Pull {
            title: word(&pull["title"]),
            state,
            body: word(&pull["body"]).lines().take(4).collect::<Vec<_>>().join("\n"),
            patch: format!(
                "{}\n{}",
                word(&files[0]["filename"]),
                patch.lines().take(5).collect::<Vec<_>>().join("\n")
            ),
        },
    ))
}

pub(crate) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(shown) = still::shown(app) else { return };
    let Some(link) = attention_link(&shown.url) else { return };
    let k = cx.kit();
    let p = &*k.ext::<Palette>();
    let kept = app[&STILLS]
        .scope
        .as_ref()
        .filter(|scope| **scope == shown.scope)
        .and_then(|_| app[&STILLS].kept.get(&shown.url));
    let override_state = match kept {
        Some(Kept::Folder(_)) => Some(LinkFileState::Folder),
        Some(Kept::Failed(why)) if *why == GONE => Some(LinkFileState::Missing),
        _ => None,
    };
    let shared_foot_mark = || {
        link_tile_spec(app, &shown.scope, &shown.url, override_state)
            .map(|spec| tile_el(app, &spec, SIZE_ICON_SM, &k))
            .unwrap_or_else(|| icon(link_icon(link.kind), SIZE_ICON_SM).color(p.muted_foreground))
    };
    let (inside, foot_mark, foot_label) = match link.kind {
        AttentionLinkKind::Issue => (
            issue(app, &shown.scope, &link, p),
            shared_foot_mark(),
            address(&shown.url, &link),
        ),
        AttentionLinkKind::Agent => {
            let env = shown.scope.vibest_project.as_ref().map(|(env, _, _)| env.as_str());
            let Some(session) = app[&STORE].linked_session(env, &link.target) else {
                return;
            };
            let fetched = match kept {
                Some(Kept::AgentWords(words)) => words.as_deref(),
                _ => None,
            };
            let title = session.session.title.trim();
            let label = if title.is_empty() {
                link.target.clone()
            } else {
                title.to_owned()
            };
            (
                agent(app, session, fetched, p),
                apps::mark(apps::row_of(&session.session.harness), SIZE_ICON_SM, &k),
                label,
            )
        }
        _ => (inside(app, kept, p, &k), shared_foot_mark(), address(&shown.url, &link)),
    };
    let is_page = matches!(kept, Some(Kept::Page(_)));
    let ground = is_page.then(|| {
        el().absolute(0.0, 0.0)
            .size(INSIDE[0], INSIDE[1])
            .radius(RADIUS_MD)
            .fill(p.background)
    });
    let content = match is_page {
        true => el()
            .absolute(PAGE_INSET, PAGE_INSET)
            .size(PAGE_VIEW[0], PAGE_VIEW[1])
            .child(inside),
        false => el()
            .absolute(BORDER_LINE, BORDER_LINE)
            .size(VIEW[0], VIEW[1])
            .clip_rounded(RADIUS_MD - BORDER_LINE)
            .child(inside),
    };
    let card = col()
        .key("link-still")
        .w(WIDTH)
        .padding(AROUND)
        .gap(AROUND)
        // Only looked at: no press, selection or Tab reaches into it.
        .child(
            el().size(INSIDE[0], INSIDE[1])
                .inert()
                .children(ground)
                .child(content)
                // Over what is shown, so a white page has an edge on a white card.
                .child(
                    el().absolute(0.0, 0.0)
                        .size(INSIDE[0], INSIDE[1])
                        .radius(RADIUS_MD)
                        .border(BORDER_LINE, p.border),
                ),
        )
        .child(
            row()
                .px(SPACING_1)
                .gap(SPACING_1)
                .items_center()
                .child(foot_mark)
                // Where the link goes, which its words may not say.
                .child(
                    text(foot_label)
                        .key("link-still-address")
                        .font(TEXT_XS_MEDIUM)
                        .color(p.foreground)
                        .truncate_middle()
                        .shrink(),
                ),
        )
        // Only an element that takes the press keeps it off what the still covers; this one does
        // nothing with it, and stays no button.
        .on_drag(|_: &mut App, _: &mut Drag, _: &mut Tx| {})
        .preserve_focus_on_press(true)
        .on_hover_change(|app: &mut App, inside, tx| still::over(app, inside, tx));
    let card = popover::raised(&k, card, PANE_ROUNDED);
    over.push(card.anchored_rect(shown.rect, Side::Bottom, Align::Start, AROUND));
}

/// Host and path of a web address, a file's path with its line, an issue by its name.
fn address(url: &str, link: &AttentionLink) -> String {
    match link.kind {
        AttentionLinkKind::Web | AttentionLinkKind::Pull => {
            let target = &link.target;
            let bare = target.split_once("://").map_or(target.as_str(), |(_, rest)| rest);
            bare.trim_end_matches('/').to_owned()
        }
        AttentionLinkKind::Issue | AttentionLinkKind::Agent => link.name.clone(),
        AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document => url.to_owned(),
    }
}

fn said(words: &str, p: &Palette) -> El {
    col().w_full().h_full().padding(SPACING_3).child(
        text(words.to_owned())
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .wrap()
            .w_full(),
    )
}

fn lines(words: &str, p: &Palette) -> El {
    words.lines().fold(col().w_full(), |all, line| {
        all.child(
            text(line.to_owned())
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .truncate()
                .w_full(),
        )
    })
}

fn inside(app: &App, kept: Option<&Kept>, p: &Palette, k: &Kit) -> El {
    let page = col().w_full().h_full().padding(SPACING_3).gap(SPACING_1_5);
    let title = |words: &str| {
        text(words.to_owned())
            .font(TEXT_XS_MEDIUM)
            .color(p.foreground)
            .truncate()
            .w_full()
    };
    match kept {
        None
        | Some(
            Kept::Finding(_)
            | Kept::Reading { .. }
            | Kept::Running(..)
            | Kept::RunningPull { .. }
            | Kept::RunningGitHubIssue { .. }
            | Kept::AgentReading(_)
            | Kept::AgentWords(_),
        ) => el().w_full().h_full(),
        Some(Kept::Failed(why)) => said(why, p),
        Some(Kept::Facts(words)) => said(words, p),
        Some(Kept::Words(words)) => page.child(markdown(app, "link-still-words", words, k).windowed(false).build(k)),
        Some(Kept::Code { lines, first, named }) => {
            lines
                .iter()
                .enumerate()
                .fold(col().w_full().h_full().py(SPACING_2), |all, (at, line)| {
                    let number = first + at + 1;
                    let line = row()
                        .w_full()
                        .px(SPACING_3)
                        .gap(SPACING_2)
                        .child(text(number.to_string()).font(TEXT_XS).color(p.dim).w(32.0))
                        .child(text(line.clone()).font(TEXT_XS).color(p.foreground).truncate());
                    all.child(match *named == Some(number) {
                        true => line.fill(p.selected),
                        false => line,
                    })
                })
        }
        Some(Kept::Picture(image)) => match image.is_ready() {
            true => el().w_full().h_full().pixels_fit(image.pixels(), SurfaceFit::Fit),
            false => el().w_full().h_full(),
        },
        Some(Kept::Folder(names)) => names.iter().fold(page.gap(0.), |all, name| {
            let glyph = if name.ends_with('/') {
                &icons::FOLDER
            } else {
                &icons::FILE_TEXT
            };
            all.child(
                row()
                    .gap(SPACING_1_5)
                    .items_center()
                    .child(icon(glyph, SIZE_ICON_SM).color(p.muted_foreground))
                    .child(
                        text(file_name(name.trim_end_matches('/')).to_owned())
                            .font(TEXT_XS)
                            .color(p.foreground),
                    ),
            )
        }),
        Some(Kept::Pull {
            title: words,
            state,
            body,
            patch,
        }) => page
            .child(title(words))
            .child(text(state.clone()).font(TEXT_XS).color(p.muted_foreground))
            .child(lines(body, p))
            .child(lines(patch, p)),
        Some(Kept::GitHubIssue { number, info }) => {
            let meta = if info.comments == 1 {
                format!("{} · #{number} · 1 comment", info.state.label())
            } else if info.comments > 1 {
                format!("{} · #{number} · {} comments", info.state.label(), info.comments)
            } else {
                format!("{} · #{number}", info.state.label())
            };
            page.child(title(&info.title))
                .child(text(meta).font(TEXT_XS).color(p.muted_foreground))
                .child(lines(&info.body, p))
        }
        Some(Kept::Page(live)) => {
            let zoom = PAGE_VIEW[0] / PAGE_WIDTH;
            live.page.wear(k.dark, zoom);
            // The page stays covered until it is there.
            let cover = (!live.is_there).then(|| {
                el().absolute(0.0, 0.0)
                    .size(PAGE_VIEW[0], PAGE_VIEW[1])
                    .fill(p.background)
            });
            col()
                .size(PAGE_VIEW[0], PAGE_VIEW[1])
                .child(el().size(PAGE_VIEW[0], PAGE_VIEW[1]).native_view_under(&live.slot))
                .children(cover)
        }
    }
}

fn agent(app: &App, session: &Session, fetched: Option<&str>, p: &Palette) -> El {
    let store = &app[&STORE];
    let program = apps::harness_label(&session.session.harness).trim();
    let machine = environment_place(&store.snapshot().state, session.environment_id())
        .label
        .unwrap_or_else(|| HERE_WITHIN.into());
    let state = if session.away {
        Some(("Disconnected", p.muted_foreground))
    } else {
        let status = shown_status(session);
        match status {
            AgentStatus::Unknown => None,
            AgentStatus::Idle => Some(("Idle", tone(status, p))),
            _ => status_label_of(status).map(|label| (label, tone(status, p))),
        }
    };
    let mut meta_parts: Vec<El> = Vec::new();
    let mut push_part = |part: El| {
        if !meta_parts.is_empty() {
            meta_parts.push(text("·").font(TEXT_XS).color(p.muted_foreground));
        }
        meta_parts.push(part);
    };
    if !program.is_empty() {
        push_part(text(program.to_owned()).font(TEXT_XS).color(p.muted_foreground));
    }
    push_part(text(format!("on {machine}")).font(TEXT_XS).color(p.muted_foreground));
    if let Some((label, color)) = state {
        push_part(text(label).font(TEXT_XS).color(color));
    }
    let live_words = store.session_last_words(session);
    let summary = session
        .session
        .execution
        .as_ref()
        .map(|last| last.summary.trim())
        .filter(|text| !text.is_empty());
    let words = live_words
        .as_deref()
        .or(fetched)
        .or(summary)
        .map(|raw| plain_words(raw, 240))
        .filter(|words| !words.is_empty());
    col()
        .w_full()
        .h_full()
        .padding(SPACING_3)
        .gap(SPACING_1)
        .child(
            row()
                .w_full()
                .flex_wrap()
                .center_y()
                .gap(SPACING_1)
                .children(meta_parts),
        )
        .children(words.map(|words| {
            col().w_full().pt(SPACING_1_5).child(
                text(words)
                    .key("link-still-agent-words")
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .wrap_anywhere()
                    .w_full(),
            )
        }))
}

fn issue(app: &App, scope: &Scope, link: &AttentionLink, p: &Palette) -> El {
    let found = scope
        .vibest_project
        .as_ref()
        .and_then(|(environment, project, _)| app[&STORE].linked_issue(environment, project, link));
    match found {
        Some(issue) => col()
            .w_full()
            .h_full()
            .padding(SPACING_3)
            .gap(SPACING_1_5)
            .child(
                row()
                    .gap(SPACING_1_5)
                    .items_center()
                    .child(status_icon(issue.status, SIZE_ICON_SM, p))
                    .child(
                        text(format!("I-{}", issue.number))
                            .font(TEXT_XS)
                            .color(p.muted_foreground),
                    ),
            )
            .child(
                text(issue.title.as_str().to_owned())
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .wrap()
                    .w_full(),
            ),
        None => said("This issue is not here.", p),
    }
}
