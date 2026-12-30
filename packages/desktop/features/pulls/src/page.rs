//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/page.rs at c1ba40413; changed: Rune's
//! elements, the diff and the Markdown of its kit, and the card in a file of its own.
//!
//! The page of one pull request, in five parts.

use std::rc::Rc;

use rune::text::advance;
use rune::{Color, Cx, El, ScrollSpec, TextStyle, Tx, col, el, icon, row, text};
use rune_kit::Kit;
use vibest_client::live::now;
use vibest_client::prose_files::{scope_hub, scope_project};
use vibest_client::pulls_page::{Patch, Pull, PullPage, PullsPage, SECTIONS, Section};
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::model::relative_time;
use vibest_state::panel_tabs::PanelTab;
use vibest_state::pulls::{CheckState, PullCheck, PullCommit, PullDetail, PullFile, PullReview, PullState, shown_of};
use vibest_state::start::pull_task;
use vibest_ui::beside::{PageEdge, back_button, list_button};
use vibest_ui::changed::{code_font, diff_view, line_count_words, line_counts, pull_color, pull_icon_sized};
use vibest_ui::feedback::copy_bar_button;
use vibest_ui::icons;
use vibest_ui::markdown_files::{self, Layout};
use vibest_ui::motion::at_once;
use vibest_ui::parts::{badge, icon_button, icon_place, list_line, pill};
use vibest_ui::prose::{self, markdown, readable, selectable};
use vibest_ui::style::{
    BADGE_ICON, CONTROL_INSET_X, EDGE, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, RADIUS_MD, SIZE_ICON_SM,
    SIZE_TOOLBAR, SPACING_1_5, TAB_HEIGHT, TAB_ROUNDED, TAB_TYPOGRAPHY, TEXT_BASE_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM,
    TEXT_XS,
};
use vibest_ui::tab_row::too_many;
use vibest_ui::theme::Palette;

use crate::comments;
use crate::diff::file_line;
use crate::list::AGE;
use crate::{PageId, Target, next, with_target};

pub fn scope(url: &str) -> String {
    format!("pull-{url}")
}

const SECTION_ROW: &str = "pull-sections";
/// Whose counts go when the row is too narrow, the first ones first. How the checks stand is said the longest.
const FIRST_OUT: [Section; 4] = [Section::Commits, Section::Reviews, Section::Changes, Section::Checks];

pub fn section_key(section: Section) -> String {
    format!("pull-section-{section:?}")
}

pub fn view(app: &App, cx: &Cx<App>, id: PageId, pull: &Pull, edge: Option<PageEdge>, k: &Rc<Kit>, p: &Palette) -> El {
    view_target(app, cx, Target::Page(id), pull, edge, 0.0, k, p)
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn view_target(
    app: &App,
    cx: &Cx<App>,
    target: Target,
    pull: &Pull,
    edge: Option<PageEdge>,
    bottom_inset: f32,
    k: &Rc<Kit>,
    p: &Palette,
) -> El {
    let page = target.pulls(app).page.page();
    let detail = page.and_then(|page| page.detail.value.as_ref());
    let state = detail.map_or(pull.tab.state, |detail| detail.state);
    let notice = page.map_or("", |page| page.detail.notice.as_str());
    let comment_bar = match target {
        Target::Page(id) => comments::bar(app, id, k, p),
        Target::Slot => None,
    };
    let body = col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .gap(INLINE_GAP)
        .px(EDGE)
        .pb(if comment_bar.is_some() || bottom_inset > 0.0 {
            0.0
        } else {
            EDGE
        });
    let shell = col().key(scope(&pull.url)).w_full().grow(1.0).shrink().min_h(0.0);
    let head = col()
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .child(header(app, target, pull, state, detail, edge, k, p));
    let (Some(page), Some(detail)) = (page, detail) else {
        let (words, tone) = match notice {
            "" => ("Loading pull request…", p.muted_foreground),
            notice => (notice, target.notice_tone(app, notice, p)),
        };
        // The parts are there for the keyboard before what is in them.
        let shown = page.map(|page| page.section).unwrap_or_default();
        return shell
            .child(
                body.child(head)
                    .child(tabs(cx, target, None, shown, p))
                    .child(line(words, tone).key("pull-note")),
            )
            .children(comment_bar);
    };
    let title = text(detail.title.as_str()).font(TEXT_BASE_SEMIBOLD).color(p.foreground);
    let author = detail.author.as_deref();
    let branches = row()
        .w_full()
        .px(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .children(author.map(|author| copied("author", author, p)))
        .child(copied("head branch", &detail.head, p))
        .child(text("→").font(TEXT_XS).color(p.muted_foreground))
        .child(copied("base branch", &detail.base, p));
    let title = col()
        .w_full()
        .px(CONTROL_INSET_X)
        .child(selectable(title.wrap().w_full()));
    let room = cx.layout_size(&scope(&pull.url)).unwrap_or([760.0, 640.0]);
    shell
        .child(
            body.child(head.child(title).child(branches))
                .children(
                    (!notice.is_empty()).then(|| line(notice, target.notice_tone(app, notice, p)).key("pull-notice")),
                )
                .children(next::line(app, target, page, k, p))
                .child(tabs(cx, target, Some(detail), page.section, p))
                .child(at_once(part(app, target, pull, page, detail, room, bottom_inset, k))),
        )
        .children(comment_bar)
}

#[allow(clippy::too_many_arguments)]
fn header(
    app: &App,
    target: Target,
    pull: &Pull,
    state: PullState,
    detail: Option<&PullDetail>,
    edge: Option<PageEdge>,
    k: &Kit,
    p: &Palette,
) -> El {
    let back = (edge == Some(PageEdge::Back)).then(|| {
        back_button()
            .on_press(|app: &mut App| app[&STORE].change_panel(|panel| panel.lists.back(PanelTab::Prs)))
            .build(k)
            .key("pull-back")
    });
    let toggle = match edge {
        Some(PageEdge::ListToggle(shown)) => Some(
            list_button(shown, "list")
                .on_press(|app: &mut App| app[&STORE].change_panel(|panel| panel.lists.toggle_list(PanelTab::Prs)))
                .build(k)
                .key("prs-toggle-list"),
        ),
        _ => None,
    };
    let badge = badge(
        pull_icon_sized(state, BADGE_ICON, p),
        state.label(),
        pull_color(state, p),
        k,
    );
    let url = pull.url.clone();
    let open = icon_button(&icons::EXTERNAL_LINK, "Open on GitHub", false)
        .on_press(move |app: &mut App, tx: &mut Tx| prose::open_url(app, url.as_str(), tx));
    let refresh = icon_button(&icons::REFRESH_CW, "Refresh", false)
        .on_press(move |app: &mut App| with_target(app, target, PullsPage::refresh_page));
    let project_env = target.project_env(app);
    let start = detail.map(|detail| {
        let name = format!("#{} {}", pull.tab.number, detail.title);
        let task = pull_task(pull.tab.number, &detail.title, &detail.head);
        let project_env = project_env.clone();
        pill("Start an agent", false)
            .on_press(move |app: &mut App| match &project_env {
                Some((project, env_id)) => {
                    app[&STORE].open_start_in(project.clone(), env_id, name.clone(), task.clone(), None);
                }
                None => app[&STORE].open_start_with(name.clone(), task.clone(), None),
            })
            .build(k)
            .key("pull-start-agent")
    });
    let left = if back.is_some() { 0.0 } else { CONTROL_INSET_X };
    row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .pl(left)
        .gap(INLINE_GAP)
        .center_y()
        .children(back)
        .child(badge.key("pull-state"))
        .child(
            text(format!("#{}", pull.tab.number))
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .grow(1.0),
        )
        .children(start)
        .child(
            row()
                .gap(INLINE_GAP_TIGHT)
                .child(copy_bar_button(app, "pull-copy-link", "Copy link", pull.url.clone(), k))
                .child(open.build(k).key("pull-open"))
                .child(refresh.build(k).key("pull-refresh"))
                .children(toggle),
        )
}

/// A word a click copies.
fn copied(label: &str, words: &str, p: &Palette) -> El {
    let copied = words.to_string();
    row()
        .key(format!("pull-{}", label.replace(' ', "-")))
        .h(TEXT_SM.line_height)
        .center_y()
        .shrink()
        .min_w(0.0)
        .px(INLINE_GAP_TIGHT)
        .radius(RADIUS_MD)
        .hover_fill(p.accent)
        .label(words)
        .focusable(true)
        .help(format!("Copy {label}"))
        .child(
            text(words)
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
        .on_press(move |_: &mut App, tx: &mut Tx| tx.copy(copied.as_str()))
}

/// How much there is in a part, as texts with their font and colour.
fn counts(section: Section, detail: &PullDetail, p: &Palette) -> Vec<(String, TextStyle, Color)> {
    let count = |words: String| vec![(words, TEXT_XS, p.muted_foreground)];
    match section {
        Section::Description => vec![],
        Section::Changes => {
            let words = line_count_words(detail.additions, detail.deletions, p);
            words.map(|(words, color)| (words, TEXT_XS, color)).collect()
        }
        Section::Commits => count(detail.commit_count.to_string()),
        Section::Checks => count(format!("{}/{}", detail.passed, detail.check_count)),
        Section::Reviews if detail.review_count == 0 => vec![],
        Section::Reviews => count(detail.review_count.to_string()),
    }
}

/// The names of the five parts, and what is in them. Left and right go through them. A cut number says another one, so in
/// a narrow row counts go before it scrolls.
fn tabs(cx: &Cx<App>, target: Target, detail: Option<&PullDetail>, shown: Section, p: &Palette) -> El {
    let counts = |section| detail.map_or(vec![], |detail| counts(section, detail, p));
    let wide = |section| {
        let counts = counts(section).into_iter();
        let counts = counts.map(|(words, style, _)| INLINE_GAP_TIGHT + advance(&words, style));
        counts.sum::<f32>()
    };
    let each = SECTIONS
        .map(|section| 2.0 * INLINE_GAP_TIGHT + advance(&format!("{section:?}"), TAB_TYPOGRAPHY) + wide(section));
    let all = each.iter().sum::<f32>() + INLINE_GAP_TIGHT * (each.len() - 1) as f32;
    // Until the row was drawn once it has all of them.
    let room = cx
        .layout_size(&target.key(SECTION_ROW))
        .map_or(f32::INFINITY, |[room, _]| room);
    let out = &FIRST_OUT[..too_many(room, all, FIRST_OUT.map(wide))];
    let tabs = SECTIONS.map(|section| {
        let is_on = section == shown;
        let name = text(format!("{section:?}"))
            .font(TAB_TYPOGRAPHY)
            .key(target.key(&section_key(section)));
        let counts = (!out.contains(&section)).then(|| counts(section));
        let counts = counts.into_iter().flatten();
        let tab = row()
            .key(section_key(section))
            .role("tab")
            .label(format!("{section:?}"))
            .focusable(true)
            .focus_selected(is_on)
            .h(TAB_HEIGHT)
            .px(INLINE_GAP_TIGHT)
            .gap(INLINE_GAP_TIGHT)
            .center_y()
            .radius(TAB_ROUNDED)
            .child(name.color(if is_on { p.foreground } else { p.muted_foreground }))
            .children(counts.map(|(words, style, color)| text(words).font(style).color(color)))
            .on_press(move |app: &mut App, tx: &mut Tx| {
                with_target(app, target, |page, store| page.show_section(store, section));
                tx.scroll_into_view_in(target.key(SECTION_ROW), section_key(section));
            });
        let tab = match is_on {
            true => tab.fill(p.selected),
            false => tab.hover_fill(p.accent),
        };
        match section == Section::Changes && detail.is_some_and(|detail| !detail.files.is_empty()) {
            true => vibest_ui::hover::trigger(tab, target.key(&section_key(section)), 0.3, 0.3),
            false => tab,
        }
    });
    let row = row()
        .key(target.key(SECTION_ROW))
        .role("tablist")
        .label("Pull request")
        .focus_group()
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .scroll_x()
        .children(tabs);
    col().w_full().pl(CONTROL_INSET_X).child(row)
}

#[allow(clippy::too_many_arguments)]
fn part(
    app: &App,
    target: Target,
    pull: &Pull,
    page: &PullPage,
    detail: &PullDetail,
    room: [f32; 2],
    bottom_inset: f32,
    k: &Rc<Kit>,
) -> El {
    let p = k.ext::<Palette>();
    let p: &Palette = &p;
    let number = pull.tab.number;
    let pulls = target.pulls(app);
    if page.section == Section::Changes && !pulls.diff.files().is_empty() {
        let (settings, palette) = (app[&FILES].settings(), p.clone());
        let diff = diff_view(
            app,
            k,
            move |app| &target.pulls(app).diff,
            move |app| &mut target.pulls_mut(app).diff,
            |view| {
                let view = view
                    .key(target.key(&format!("pull-diff-{number}")))
                    .code_font(code_font(&settings.terminal_font, settings.terminal_font_size as f32))
                    .header_height(LIST_ROW_HEIGHT)
                    .file_header(move |app: &App, at, is_folded| file_line(app, target, at, is_folded, &palette));
                match target {
                    Target::Page(id) => comments::on_lines(view, id, pulls, k),
                    Target::Slot => view,
                }
            },
        );
        let mut diff = vibest_ui::reading::remember_lines(diff, "prs");
        if bottom_inset > 0.0 {
            pad_diff_bottom(&mut diff, bottom_inset);
        }
        return col().w_full().grow(1.0).shrink().min_h(0.0).child(diff);
    }
    let missing = match &page.patch {
        Patch::Missing => Some(line("Cannot preview this diff", p.muted_foreground)),
        Patch::Failed(why) => Some(line(
            &format!("Can't read this diff. {why}"),
            target.notice_tone(app, why, p),
        )),
        _ => None,
    };
    let missing = missing.map(|line| line.key("pull-missing"));
    let empty = |words: &str| (vec![line(words, p.muted_foreground)], None);
    let scope = pulls.page.pull_project_id().map_or_else(
        || scope_project(&app[&STORE]),
        |(env, proj)| scope_hub(&app[&STORE], env, proj, None),
    );
    let markdown = |name: String, words: &str| {
        let drawn = markdown(app, &name, words, k);
        markdown_files::attach(
            app,
            drawn,
            &name,
            words,
            scope.clone(),
            Layout {
                text_width: (room[0] - 2.0 * CONTROL_INSET_X).max(160.0),
                pane_height: room[1],
                image_key: format!("pull-img-{name}"),
                revision: format!("pull:{number}:{name}#{}", page.detail.version),
                is_live: false,
            },
            k,
        )
        .build(k)
    };
    let (rows, more): (Vec<El>, Option<String>) = match page.section {
        Section::Description if detail.body.trim().is_empty() => empty("No description provided."),
        Section::Description => {
            let words = markdown(target.key(&format!("pull-body-{number}")), &detail.body);
            (vec![col().w_full().px(CONTROL_INSET_X).child(words)], None)
        }
        Section::Changes if matches!(page.patch, Patch::Unread | Patch::Reading(_)) => empty("Loading changes…"),
        Section::Changes if detail.files.is_empty() => empty("No changed files."),
        Section::Changes => {
            let files = detail.files.iter().map(|each| file("pull-file", each, p));
            (
                missing.into_iter().chain(files).collect(),
                shown_of(detail.files.len(), detail.file_count, "files"),
            )
        }
        Section::Commits if detail.commits.is_empty() => empty("No commits."),
        Section::Commits => (
            detail.commits.iter().map(|each| commit(each, p)).collect(),
            shown_of(detail.commits.len(), detail.commit_count, "commits"),
        ),
        Section::Checks if detail.checks.is_empty() => empty("No checks."),
        Section::Checks => (
            detail
                .checks
                .iter()
                .enumerate()
                .map(|(at, each)| check(at, each, p))
                .collect(),
            shown_of(detail.checks.len(), detail.check_count, "checks"),
        ),
        Section::Reviews if detail.reviews.is_empty() => empty("No reviews yet."),
        Section::Reviews => {
            let reviews = detail.reviews.iter().enumerate().map(|(at, each)| {
                let words = (!each.body.trim().is_empty())
                    .then(|| markdown(target.key(&format!("pull-review-{number}-{at}")), &each.body));
                review(each, p).key(format!("pull-review-{at}")).children(words)
            });
            (
                reviews.collect(),
                shown_of(detail.reviews.len(), detail.review_count, "reviews"),
            )
        }
    };
    let part = col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .children(rows)
        .children(more.map(|more| cut(&more, p.muted_foreground)))
        .children((bottom_inset > 0.0).then(|| el().h(bottom_inset)));
    let part = readable(part);
    let key = target.key(&format!("pull-{number}-{:?}", page.section));
    k.scroll_bar(vibest_ui::reading::remember(part, "prs", &key))
}

fn pad_diff_bottom(diff: &mut El, inset: f32) {
    if let Some(area) = diff
        .children
        .iter_mut()
        .find(|part| part.key_ref() == Some("scroll-scroll-area"))
        && let Some(viewport) = area.children.iter_mut().find(|part| part.key_ref() == Some("scroll"))
    {
        viewport.children.push(el().key("diff-bottom-inset").w_full().h(inset));
    }
}

pub fn line(words: &str, tone: Color) -> El {
    let words = selectable(text(words).font(TEXT_SM).color(tone).wrap().w_full());
    col().w_full().px(CONTROL_INSET_X).child(words)
}

/// A small line, such as how much of a list is shown.
pub fn cut(words: &str, tone: Color) -> El {
    let words = selectable(text(words).font(TEXT_XS).color(tone).wrap().w_full());
    col().w_full().px(CONTROL_INSET_X).child(words)
}

fn main_words(words: &str, p: &Palette) -> El {
    text(words)
        .font(TEXT_SM)
        .color(p.foreground)
        .truncate()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
}

pub fn file(list: &str, file: &PullFile, p: &Palette) -> El {
    list_line()
        .key(format!("{list}-{}", file.path))
        .child(icon_place(
            icon(&icons::FILE_TEXT, SIZE_ICON_SM).color(p.muted_foreground),
        ))
        .child(main_words(&file.path, p))
        .children(line_counts(file.additions, file.deletions, p))
}

fn commit(commit: &PullCommit, p: &Palette) -> El {
    let small = |words: &str, tone| text(words).font(TEXT_XS).color(tone);
    let author = commit.author.as_deref();
    list_line()
        .key(format!("pull-commit-{}", commit.oid))
        // Of one width each, so that what they are of begins on one line.
        .child(text(commit.oid.as_str()).font(TEXT_XS.mono()).color(p.muted_foreground))
        .child(main_words(&commit.headline, p))
        .children(author.map(|author| small(author, p.muted_foreground)))
        .child(
            row()
                .min_w(AGE)
                .justify_end()
                .child(small(&relative_time(Some(commit.at), now()), p.muted_foreground)),
        )
}

fn check(at: usize, check: &PullCheck, p: &Palette) -> El {
    let (glyph, tone) = match check.state {
        CheckState::Pass => (&icons::CHECK, p.success),
        CheckState::Fail => (&icons::X, p.destructive),
        CheckState::Pending => (&icons::MINUS, p.warning),
    };
    list_line()
        .key(format!("pull-check-{at}"))
        .child(icon_place(icon(glyph, SIZE_ICON_SM).color(tone)))
        .child(main_words(&check.name, p))
}

fn review(review: &PullReview, p: &Palette) -> El {
    let author = review.author.as_deref().unwrap_or("ghost");
    let head = row()
        .w_full()
        .gap(INLINE_GAP)
        .center_y()
        .child(text(author).font(TEXT_SM_MEDIUM).color(p.foreground))
        .child(text(review.state.as_str()).font(TEXT_XS).color(p.muted_foreground))
        .child(
            text(relative_time(review.at, now()))
                .font(TEXT_XS)
                .color(p.muted_foreground),
        );
    col()
        .w_full()
        .gap(INLINE_GAP_TIGHT)
        .px(CONTROL_INSET_X)
        .py(SPACING_1_5)
        .child(head)
}
