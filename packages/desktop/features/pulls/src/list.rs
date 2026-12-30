//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/pulls/list.rs at c1ba40413; changed: Rune's
//! elements, a list that builds the rows on screen, and the menu in a file of its own.
//!
//! The list of pull requests: the search, and a group for each state.

use std::rc::Rc;

use rune::{El, GrowthSpec, ScrollSpec, Tx, col, row, text};
use rune_kit::{IconButton, Kit, TextInput};
use vibest_client::files_page::no_folder;
use vibest_client::pulls_page::{ProjectPulls, PullsPage};
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FilePull, PanelFile, PanelTab};
use vibest_state::pulls::{PullList, PullRow, PullState, pull_groups, searched_note};
use vibest_ui::beside::open_list_item;
use vibest_ui::changed::{line_counts, pull_icon};
use vibest_ui::clock;
use vibest_ui::icons;
use vibest_ui::parts::{chevron, counted_label, empty_state, icon_button, icon_place, list_row};
use vibest_ui::style::{
    CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, LIST_ROW_HEIGHT, LIST_ROW_TWO_LINES, SIZE_LIST, SIZE_TOOLBAR,
    SPACING_1_5, TEXT_SM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::{PULLS, PageId, filter, list_notice_tone, note, page, with_page};

/// The room of the age, so that the counts stand in one line.
pub(crate) const AGE: f32 = 36.0;

enum Row {
    Group {
        state: PullState,
        count: String,
        folded: bool,
    },
    Pull(PullRow),
}

impl Row {
    fn key(&self) -> String {
        match self {
            Row::Group { state, .. } => format!("prs-group-{}", state.label()),
            Row::Pull(pull) => format!("pull-{}", pull.url),
        }
    }
}

fn rows(list: &PullList, pulls: &ProjectPulls) -> Vec<Row> {
    let mut rows = vec![];
    for group in pull_groups(list, &pulls.filter, &pulls.folds) {
        rows.push(Row::Group {
            state: group.state,
            count: group.count,
            folded: group.folded,
        });
        if !group.folded {
            rows.extend(group.rows.into_iter().cloned().map(Row::Pull));
        }
    }
    rows
}

/// Shows a pull request inside PRs, or in a kept tab of its own on double-click.
fn open(app: &mut App, id: PageId, pull: &PullRow, tx: &mut Tx) {
    let page = &app[&PULLS][id].page;
    let file = PanelFile {
        path: pull.url.clone(),
        on: page.project().and_then(|(_, github)| github.on.clone()),
        pull: Some(Box::new(FilePull::new(pull.number, pull.state))),
        ..PanelFile::default()
    };
    let url = pull.url.clone();
    open_list_item(app, PanelTab::Prs, file, tx, move |app, file, tx| {
        let section = app[&PULLS][id]
            .page
            .pull()
            .filter(|shown| shown.url == url)
            .and_then(|_| app[&PULLS][id].page.page())
            .map(|page| page.section)
            .unwrap_or_default();
        app[&STORE].open_item(PanelItem::File(file), false);
        if tx.by_keys() {
            tx.focus_when_shown_in(page::scope(&url), page::section_key(section), true);
        }
    });
}

/// `many` says that the project has more than one repository, whose names tell the rows apart.
pub fn view(app: &App, id: PageId, many: bool, wide_rows: bool, k: &Rc<Kit>, p: &Palette) -> El {
    let Some(pulls) = app[&PULLS][id].page.list() else {
        return note("Loading pull requests…", p.muted_foreground);
    };
    let notice = pulls.list.notice.as_str();
    let Some(list) = pulls.list.value.as_ref().filter(|list| !list.rows.is_empty()) else {
        return match (pulls.list.at, notice.is_empty()) {
            (_, false) => row()
                .w_full()
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .child(
                    note(notice, list_notice_tone(app, id, notice, p))
                        .grow(1.0)
                        .shrink()
                        .min_w(0.0),
                )
                .child(refresh(id).build(k).key("prs-refresh")),
            (None, _) => note(
                &no_folder(&app[&STORE]).unwrap_or_else(|| "Loading pull requests…".into()),
                p.muted_foreground,
            ),
            (Some(_), _) => empty_state(
                "No pull requests yet",
                "Pull requests opened on GitHub for this project show up here.",
                p,
            ),
        };
    };
    let rows = rows(list, pulls);
    let searched = pulls.filter.filtering().then(|| searched_note(&list.totals)).flatten();
    let open = app[&STORE]
        .panel()
        .lists
        .open(PanelTab::Prs)
        .map(|file| file.path.clone());
    let shown = match rows.is_empty() {
        true => {
            let none = text("No matching pull requests")
                .font(TEXT_SM)
                .color(p.muted_foreground);
            col().w_full().grow(1.0).px(CONTROL_INSET_X).child(none.key("prs-none"))
        }
        false => scrolled(app, id, rows, many, open, wide_rows, k),
    };
    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .gap(INLINE_GAP_TIGHT)
        .child(toolbar(app, id, pulls, k))
        .children(
            (!notice.is_empty()).then(|| page::line(notice, list_notice_tone(app, id, notice, p)).key("prs-notice")),
        )
        .child(shown)
        .children(searched.map(|searched| page::cut(&searched, p.muted_foreground)))
}

fn refresh(id: PageId) -> IconButton {
    icon_button(&icons::REFRESH_CW, "Refresh", false)
        .on_press(move |app: &mut App| with_page(app, id, PullsPage::refresh_list))
}

fn toolbar(app: &App, id: PageId, pulls: &ProjectPulls, k: &Kit) -> El {
    let search = TextInput::new(&app[&PULLS][id].search)
        .placeholder("Search pull requests")
        .label("Search pull requests")
        .leading_icon(&icons::SEARCH)
        .width(None)
        .on_edit(move |app: &mut App| &mut app[&PULLS][id].search)
        .on_change(move |app: &mut App, _: &mut Tx| {
            let words = app[&PULLS][id].search.text.clone();
            app[&PULLS][id].page.change_list(|list| list.search(&words));
        });
    let search = search.build(k).key("prs-search");
    row()
        .w_full()
        .h(SIZE_TOOLBAR)
        .center_y()
        .justify_between()
        .gap(INLINE_GAP_TIGHT)
        .child(search.grow(1.0).shrink().min_w(0.0).max_w(SIZE_LIST))
        .child(
            row()
                .center_y()
                .gap(INLINE_GAP_TIGHT)
                .child(filter::button(id, &app[&PULLS][id].filter, &pulls.filter, k))
                .child(refresh(id).build(k).key("prs-refresh")),
        )
}

fn scrolled(
    app: &App,
    id: PageId,
    rows: Vec<Row>,
    many: bool,
    open: Option<String>,
    wide_rows: bool,
    k: &Rc<Kit>,
) -> El {
    if wide_rows {
        for row in &rows {
            if let Row::Pull(pull) = row {
                clock::note_relative_time(app, Some(pull.updated_at));
            }
        }
    }
    let (count, bars) = (rows.len(), k.clone());
    let rows = Rc::new(rows);
    let (keys, heights, k) = (rows.clone(), rows.clone(), k.clone());
    let list = col()
        .key("prs-rows")
        .label("Pull requests")
        .role("list")
        .focus_group()
        .w_full()
        .growth(GrowthSpec::default())
        .virtual_rows(
            count,
            LIST_ROW_TWO_LINES,
            move |_: &App, at| keys[at].key().into(),
            move |app: &App, at| {
                draw(
                    app,
                    id,
                    &rows[at],
                    many,
                    open.as_deref(),
                    wide_rows,
                    &k.ext::<Palette>(),
                )
            },
        )
        .virtual_row_heights(move |_: &App, at| match &heights[at] {
            Row::Group { .. } => LIST_ROW_HEIGHT,
            Row::Pull(_) => LIST_ROW_TWO_LINES,
        });
    let list = col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(list);
    bars.scroll_bar(vibest_ui::reading::remember(list, id.key("prs").as_str(), "prs-list"))
}

fn draw(app: &App, id: PageId, drawn: &Row, many: bool, open: Option<&str>, wide_rows: bool, p: &Palette) -> El {
    match drawn {
        Row::Group { state, count, folded } => heading(id, *state, count, *folded, p),
        Row::Pull(pull) => listed(app, id, pull, many, open == Some(pull.url.as_str()), wide_rows, p),
    }
}

fn heading(id: PageId, state: PullState, count: &str, folded: bool, p: &Palette) -> El {
    list_row(false, p)
        .label(state.label())
        .focusable(true)
        .focus_on_press()
        .expanded(!folded)
        .child(icon_place(chevron(!folded, p)))
        .child(icon_place(pull_icon(state, p)))
        .child(counted_label(state.label(), count, p))
        .on_press(move |app: &mut App| app[&PULLS][id].page.change_list(|list| list.fold(state)))
}

fn listed(app: &App, id: PageId, pull: &PullRow, many: bool, is_open: bool, wide_rows: bool, p: &Palette) -> El {
    let is_over = matches!(pull.state, PullState::Merged | PullState::Closed);
    // In a narrow row the repository and the agent give way first, then the last state. The number keeps its room.
    let number = text(format!("#{}", pull.number))
        .font(TEXT_XS)
        .color(p.muted_foreground);
    let gives_way = |words: String| {
        text(words)
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .truncate()
            .shrink_by(20.0)
    };
    let repository = many.then(|| gives_way(pull.repository.clone()));
    let agent = pull.agent.as_ref().map(|agent| gives_way(format!("· {agent}")));
    let blockers = pull
        .blockers
        .iter()
        .map(|blocker| (blocker.label(), p.destructive_foreground));
    let progress = pull.progress.iter().map(|at| {
        let tone = if at.is_done() { p.done } else { p.blocked };
        (at.label(), tone)
    });
    let states = blockers
        .chain(progress)
        .map(|(label, tone)| text(label).font(TEXT_XS).color(tone));
    let mut states: Vec<El> = states.collect();
    let last = states.pop().map(El::truncate);
    let title = text(pull.title.as_str()).font(TEXT_SM).truncate().max_w_full();
    let title = match is_over {
        true => title.color(p.muted_foreground).strike(0, pull.title.len(), None),
        false => title.color(p.foreground),
    };
    let facts = row()
        .w_full()
        .gap(INLINE_GAP)
        .clip_soft(0.0)
        .children(repository)
        .child(number)
        .children(agent)
        .children(states)
        .children(last);
    let words = col().grow(1.0).shrink().min_w(0.0).child(title).child(facts);
    let age = wide_rows.then(|| {
        let age = text(clock::relative_time(app, Some(pull.updated_at)))
            .font(TEXT_XS)
            .color(p.muted_foreground);
        row().min_w(AGE).justify_end().child(age)
    });
    let counts = wide_rows
        .then(|| line_counts(pull.additions, pull.deletions, p))
        .into_iter()
        .flatten();
    let pull_row = pull.clone();
    list_row(is_open, p)
        .h(LIST_ROW_TWO_LINES)
        .py(SPACING_1_5)
        .label(pull.title.as_str())
        .focusable(true)
        .focus_on_press()
        .a11y_selected(is_open)
        .focus_selected(is_open)
        .help(format!("#{} · {}", pull.number, pull.title))
        .child(icon_place(pull_icon(pull.state, p)))
        .child(words)
        .children(counts)
        .children(age)
        .on_press(move |app: &mut App, tx: &mut Tx| open(app, id, &pull_row, tx))
}
