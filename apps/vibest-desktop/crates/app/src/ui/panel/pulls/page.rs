//! The page of one pull request, in five parts.

use std::time::Duration;

use gpui_kit::base::{HoverCard, TestSupportExt as _};
use gpui_kit::component::diff::{Diff, DiffFile, DiffParseOptions, DiffState};
use gpui_kit::component::text::TextView;
use gpui_kit::component::{h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Anchor, AnyElement, App, AppContext as _, ClipboardItem, Context, FontWeight, InteractiveElement as _, IntoElement,
    ParentElement as _, SharedString, StatefulInteractiveElement as _, Styled as _, Window, div,
};
use vibest_state::model::{ThemeColor, relative_time};
use vibest_state::pulls::{CheckState, PullDetail, PullFile, PullReview, shown_of};

use super::{Patch, Pull, Pulls, line_counts, pull_icon};
use crate::glass;
use crate::live::now;
use crate::style::{
    BODY, CARD_INSET_Y, CONTROL_INSET_X, HEADING_HEIGHT, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, MONO,
    PANEL_INSET, RADIUS, SECTION_GAP, TERMINAL, TITLE, color, palette, scaled, themed,
};
use crate::ui::feedback::CopyButton;
use crate::ui::parts::{icon, icon_button, id, tip};

const CARD_DELAY: Duration = Duration::from_millis(300);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Section {
    Description,
    Changes,
    Commits,
    Checks,
    Reviews,
}

/// In the order of their tabs.
const SECTIONS: [Section; 5] = [
    Section::Description,
    Section::Changes,
    Section::Commits,
    Section::Checks,
    Section::Reviews,
];

impl Pulls {
    pub(super) fn page(&mut self, pull: &Pull, _: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        self.pages.entry(pull.url.clone()).or_default();
        let page = &self.pages[&pull.url];
        let p = palette(cx);
        let notice = page.detail.notice.clone();
        let shell = v_flex()
            .id("pull")
            .size_full()
            .min_h_0()
            .p(scaled(PANEL_INSET))
            .gap(scaled(SECTION_GAP))
            .text_size(scaled(BODY))
            .child(self.header(pull, cx));
        let Some(detail) = &page.detail.value else {
            let text = match notice.is_empty() {
                true => "Loading pull request…".into(),
                false => notice,
            };
            return shell
                .child(div().px(scaled(CONTROL_INSET_X)).text_color(color(p.muted)).child(text))
                .into_any_element();
        };
        let branches = h_flex()
            .flex_none()
            .min_w_0()
            .px(scaled(INLINE_GAP_TIGHT))
            .gap(scaled(INLINE_GAP_TIGHT))
            .children(detail.author.as_ref().map(|author| copy("author", author, true, cx)))
            .child(copy("head branch", &detail.head, false, cx))
            .child(div().flex_none().text_color(color(p.dim)).child("→"))
            .child(copy("base branch", &detail.base, false, cx));
        shell
            .child(
                div()
                    .px(scaled(CONTROL_INSET_X))
                    .text_size(scaled(TITLE))
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(detail.title.clone()),
            )
            .child(branches)
            .when(!notice.is_empty(), |page| {
                page.child(
                    div()
                        .px(scaled(CONTROL_INSET_X))
                        .text_size(scaled(META))
                        .text_color(color(p.muted))
                        .child(notice),
                )
            })
            .child(self.sections(detail, page.section, cx))
            .child(self.section_body(detail, page.section, &page.patch, cx))
            .into_any_element()
    }

    fn header(&self, pull: &Pull, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let detail = self.pages.get(&pull.url).and_then(|page| page.detail.value.as_ref());
        let state = detail.map_or(pull.tab.state, |detail| detail.state);
        let tone = themed(state.color(), p);
        let (copied, opened) = (pull.url.clone(), pull.url.clone());
        h_flex()
            .flex_none()
            .h(scaled(HEADING_HEIGHT + PANEL_INSET))
            .gap(scaled(INLINE_GAP))
            .child(
                h_flex()
                    .flex_none()
                    .h(scaled(HEADING_HEIGHT))
                    .px(scaled(CONTROL_INSET_X))
                    .gap(scaled(INLINE_GAP_TIGHT))
                    .rounded_full()
                    .bg(tone.alpha(0.15))
                    .text_color(tone)
                    .child(pull_icon(state, cx))
                    .child(state.label()),
            )
            .child(
                div()
                    .flex_1()
                    .text_color(color(p.muted))
                    .child(format!("#{}", pull.tab.number)),
            )
            .child(CopyButton {
                name: "pull-copy-link",
                glyph: "mods/vibest-prs/link.svg",
                label: "Copy link",
                text: copied,
            })
            .child(
                icon_button(
                    "pull-open",
                    "mods/vibest-prs/external-link.svg",
                    "Open on GitHub",
                    false,
                    cx,
                )
                .on_click(move |_, _, cx| cx.open_url(&opened)),
            )
            .child(
                icon_button(
                    "pull-refresh",
                    "mods/vibest-agents/refresh-cw.svg",
                    "Refresh",
                    false,
                    cx,
                )
                .on_click(cx.listener(|this, _, _, cx| this.refresh(cx)))
                .test_support(),
            )
    }

    pub(super) fn step_section(&mut self, by: isize, cx: &mut Context<Self>) {
        let url = self.pull.as_ref().map(|pull| &pull.url);
        let Some(shown) = url.and_then(|url| Some(self.pages.get(url)?.section)) else {
            return;
        };
        let at = SECTIONS.iter().position(|section| *section == shown).unwrap_or(0);
        let next = at.saturating_add_signed(by).min(SECTIONS.len() - 1);
        self.show_section(SECTIONS[next], cx);
    }

    fn show_section(&mut self, section: Section, cx: &mut Context<Self>) {
        let url = self.pull.as_ref().map(|pull| pull.url.clone());
        if let Some(page) = url.and_then(|url| self.pages.get_mut(&url)) {
            page.section = section;
            self.read_patch(cx);
            cx.notify();
        }
    }

    fn sections(&self, detail: &PullDetail, shown: Section, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let dim = color(palette(cx).dim);
        let count = |text: String| div().text_color(dim).child(text).into_any_element();
        let reviews = (detail.review_count > 0).then(|| count(detail.review_count.to_string()));
        let lines = line_counts(detail.additions, detail.deletions, BODY, cx).into_any_element();
        let changes = self.tab(Section::Changes, shown, Some(lines), cx);
        let changes = match detail.files.is_empty() {
            true => changes.into_any_element(),
            false => {
                let files = detail.files.clone();
                let more = shown_of(files.len(), detail.file_count, "files");
                HoverCard::new("pull-changes-card")
                    .anchor(Anchor::BottomLeft)
                    .open_delay(CARD_DELAY)
                    .close_delay(Duration::ZERO)
                    .trigger(changes)
                    .content(move |_, _, cx| files_card(&files, more.clone(), cx))
                    .into_any_element()
            }
        };
        let checks = count(format!("{}/{}", detail.passed, detail.check_count));
        h_flex()
            .id("pull-sections")
            .flex_none()
            .gap(scaled(INLINE_GAP_TIGHT))
            .overflow_x_scroll()
            .child(self.tab(Section::Description, shown, None, cx))
            .child(changes)
            .child(self.tab(
                Section::Commits,
                shown,
                Some(count(detail.commit_count.to_string())),
                cx,
            ))
            .child(self.tab(Section::Checks, shown, Some(checks), cx))
            .child(self.tab(Section::Reviews, shown, reviews, cx))
    }

    fn tab(
        &self,
        section: Section,
        shown: Section,
        extra: Option<AnyElement>,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let p = palette(cx);
        let hover = color(p.hover);
        h_flex()
            .id(id(format!("pull-section-{section:?}")))
            .flex_none()
            .h(scaled(HEADING_HEIGHT))
            .px(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP_TIGHT))
            .rounded(scaled(RADIUS))
            .cursor_pointer()
            .map(|tab| match section == shown {
                true => tab.bg(color(p.selected)),
                false => tab.text_color(color(p.muted)).hover(move |tab| tab.bg(hover)),
            })
            .on_click(cx.listener(move |this, _, _, cx| this.show_section(section, cx)))
            .child(format!("{section:?}"))
            .children(extra)
            .test_support()
    }

    /// Reads the diff when Changes is shown.
    pub(super) fn read_patch(&mut self, cx: &mut Context<Self>) {
        let (Some((_, github)), Some(pull)) = (self.project.clone(), self.pull.clone()) else {
            return;
        };
        let Some(page) = self.pages.get_mut(&pull.url) else {
            return;
        };
        if page.section != Section::Changes || !matches!(page.patch, Patch::Unread) {
            return;
        }
        let exec = self.exec.clone();
        let task = cx.spawn(async move |this, cx| {
            let patch = github.diff(&exec, &pull.repository, pull.tab.number).await;
            let parse = async move {
                let options = DiffParseOptions::new().truncated_hunks(true);
                match DiffFile::parse_with(&patch?, options) {
                    Ok(files) if !files.is_empty() => Ok(files),
                    _ => Err("Cannot preview this diff".to_string()),
                }
            };
            let files = cx.background_executor().spawn(parse).await;
            let _ = this.update(cx, |this, cx| {
                if let Some(page) = this.pages.get_mut(&pull.url) {
                    page.patch = match files {
                        Ok(files) => Patch::Read(cx.new(|cx| DiffState::new(files, cx))),
                        Err(problem) => Patch::Missing(problem.into()),
                    };
                }
                cx.notify();
            });
        });
        page.patch = Patch::Reading { _task: task };
    }

    fn section_body(&self, detail: &PullDetail, shown: Section, patch: &Patch, cx: &mut Context<Self>) -> AnyElement {
        if let (Section::Changes, Patch::Read(diff)) = (shown, patch) {
            return div()
                .flex_1()
                .min_h_0()
                .child(
                    Diff::new(diff)
                        .font_family(MONO)
                        .text_size(scaled(TERMINAL))
                        .size_full(),
                )
                .into_any_element();
        }
        let p = palette(cx);
        let line = |text: SharedString| {
            let row = div().px(scaled(CONTROL_INSET_X)).text_color(color(p.muted)).child(text);
            row.into_any_element()
        };
        let empty = |text: &'static str| vec![line(text.into())];
        let missing = match patch {
            Patch::Missing(why) => Some(line(why.clone())),
            _ => None,
        };
        let (rows, more) = match shown {
            Section::Description if detail.body.trim().is_empty() => (empty("No description provided."), None),
            Section::Description => (vec![markdown("pull-body".into(), &detail.body)], None),
            Section::Changes if matches!(patch, Patch::Unread | Patch::Reading { .. }) => {
                (empty("Loading changes…"), None)
            }
            Section::Changes if detail.files.is_empty() => (empty("No changed files."), None),
            Section::Changes => (
                missing
                    .into_iter()
                    .chain(detail.files.iter().map(|file| file_row("pull-file", file, cx)))
                    .collect(),
                shown_of(detail.files.len(), detail.file_count, "files"),
            ),
            Section::Commits if detail.commits.is_empty() => (empty("No commits."), None),
            Section::Commits => (
                commits(detail, cx),
                shown_of(detail.commits.len(), detail.commit_count, "commits"),
            ),
            Section::Checks if detail.checks.is_empty() => (empty("No checks."), None),
            Section::Checks => (
                checks(detail, cx),
                shown_of(detail.checks.len(), detail.check_count, "checks"),
            ),
            Section::Reviews if detail.reviews.is_empty() => (empty("No reviews yet."), None),
            Section::Reviews => (
                (0..)
                    .zip(&detail.reviews)
                    .map(|(at, each)| review(at, each, cx))
                    .collect(),
                shown_of(detail.reviews.len(), detail.review_count, "reviews"),
            ),
        };
        v_flex()
            .id("pull-section-body")
            .flex_1()
            .min_h_0()
            .gap(scaled(INLINE_GAP_TIGHT))
            .px(scaled(CONTROL_INSET_X))
            .overflow_y_scroll()
            .children(rows)
            .children(more.map(|more| cut_note(more, cx)))
            .into_any_element()
    }
}

/// A word a click copies.
fn copy(label: &str, text: &str, strong: bool, cx: &App) -> impl IntoElement + use<> {
    let p = palette(cx);
    let (hover, foreground) = (color(p.hover), color(p.foreground));
    let copied = text.to_string();
    let word = div()
        .id(id(format!("pull-{label}")))
        .min_w_0()
        .truncate()
        .px(scaled(INLINE_GAP_TIGHT))
        .rounded(scaled(RADIUS))
        .text_color(if strong { foreground } else { color(p.muted) })
        .cursor_pointer()
        .hover(move |word| word.bg(hover).text_color(foreground))
        .on_click(move |_, _, cx| cx.write_to_clipboard(ClipboardItem::new_string(copied.clone())))
        .child(text.to_string());
    tip(word, format!("Copy {label}"))
}

fn cut_note(text: String, cx: &App) -> impl IntoElement + use<> {
    div()
        .px(scaled(CONTROL_INSET_X))
        .text_size(scaled(META))
        .text_color(color(palette(cx).dim))
        .child(text)
}

fn list_row(name: String) -> gpui_kit::Stateful<gpui_kit::Div> {
    h_flex()
        .id(id(name))
        .min_w_0()
        .flex_none()
        .min_h(scaled(HEADING_HEIGHT))
        .px(scaled(CONTROL_INSET_X))
        .gap(scaled(INLINE_GAP))
}

fn file_row(list: &str, file: &PullFile, cx: &App) -> AnyElement {
    list_row(format!("{list}-{}", file.path))
        .child(icon("file-text", INLINE_ICON).text_color(color(palette(cx).muted)))
        .child(div().flex_1().min_w_0().truncate().child(file.path.clone()))
        .child(line_counts(file.additions, file.deletions, META, cx))
        .test_support()
        .into_any_element()
}

/// The changed files, over the Changes tab.
fn files_card(files: &[PullFile], more: Option<String>, cx: &App) -> gpui_kit::Stateful<gpui_kit::Div> {
    let p = palette(cx);
    glass::surface(v_flex(), cx)
        .id("pull-changed-files")
        .w(scaled(360.))
        .max_h(scaled(320.))
        .p(scaled(PANEL_INSET))
        .rounded(scaled(RADIUS))
        .border_1()
        .border_color(color(p.border))
        .shadow_md()
        .text_size(scaled(BODY))
        .child(
            div()
                .px(scaled(CONTROL_INSET_X))
                .py(scaled(CARD_INSET_Y))
                .text_size(scaled(META))
                .text_color(color(p.muted))
                .child("Changed Files"),
        )
        .child(
            v_flex()
                .id("pull-files-card")
                .min_h_0()
                .overflow_y_scroll()
                .children(files.iter().map(|file| file_row("pull-card-file", file, cx))),
        )
        .children(more.map(|more| cut_note(more, cx)))
}

fn commits(detail: &PullDetail, cx: &App) -> Vec<AnyElement> {
    let p = palette(cx);
    let small = |text: String, tone| {
        div()
            .flex_none()
            .text_size(scaled(META))
            .text_color(color(tone))
            .child(text)
    };
    let row = |commit: &vibest_state::pulls::PullCommit| {
        list_row(format!("pull-commit-{}", commit.oid))
            .child(small(commit.oid.clone(), p.dim))
            .child(div().flex_1().min_w_0().truncate().child(commit.headline.clone()))
            .children(commit.author.clone().map(|author| small(author, p.muted)))
            .child(small(relative_time(Some(commit.at), now()), p.dim))
            .test_support()
            .into_any_element()
    };
    detail.commits.iter().map(row).collect()
}

fn checks(detail: &PullDetail, cx: &App) -> Vec<AnyElement> {
    let mark = |state| match state {
        CheckState::Pass => ("check", ThemeColor::Ansi2),
        CheckState::Fail => ("x", ThemeColor::Ansi1),
        CheckState::Pending => ("minus", ThemeColor::Ansi3),
    };
    let rows = detail.checks.iter().enumerate().map(|(at, check)| {
        let (glyph, tone) = mark(check.state);
        list_row(format!("pull-check-{at}"))
            .child(icon(glyph, INLINE_ICON).text_color(themed(tone, palette(cx))))
            .child(div().flex_1().min_w_0().truncate().child(check.name.clone()))
            .test_support()
            .into_any_element()
    });
    rows.collect()
}

fn review(at: usize, review: &PullReview, cx: &App) -> AnyElement {
    let p = palette(cx);
    v_flex()
        .id(("pull-review", at))
        .flex_none()
        .gap(scaled(INLINE_GAP_TIGHT))
        .px(scaled(CONTROL_INSET_X))
        .py(scaled(CARD_INSET_Y))
        .child(
            h_flex()
                .gap(scaled(INLINE_GAP))
                .child(
                    div()
                        .font_weight(FontWeight::SEMIBOLD)
                        .child(review.author.clone().unwrap_or("ghost".into())),
                )
                .child(div().text_color(color(p.muted)).child(review.state.clone()))
                .child(
                    div()
                        .text_size(scaled(META))
                        .text_color(color(p.dim))
                        .child(relative_time(review.at, now())),
                ),
        )
        .when(!review.body.trim().is_empty(), |row| {
            row.child(markdown(format!("pull-review-{at}").into(), &review.body))
        })
        .test_support()
        .into_any_element()
}

fn markdown(name: SharedString, text: &str) -> AnyElement {
    TextView::markdown(name, text.to_string())
        .selectable(true)
        .into_any_element()
}
