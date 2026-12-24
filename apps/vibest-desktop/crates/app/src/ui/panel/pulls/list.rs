//! The list of pull requests: search, filters, and a group for each state.

use gpui_kit::base::TestSupportExt as _;
use gpui_kit::component::button::{Button, ButtonVariants as _};
use gpui_kit::component::checkbox::Checkbox;
use gpui_kit::component::input::Input;
use gpui_kit::component::popover::Popover;
use gpui_kit::component::{Selectable as _, Sizable as _, h_flex, v_flex};
use gpui_kit::prelude::FluentBuilder as _;
use gpui_kit::{
    Anchor, AnyElement, App, ClickEvent, Context, Div, FontWeight, InteractiveElement as _, IntoElement, KeyDownEvent,
    ParentElement as _, SharedString, StatefulInteractiveElement as _, Styled as _, Window, div,
};
use vibest_state::panel_state::PanelItem;
use vibest_state::panel_tabs::{FilePull, PanelFile};
use vibest_state::pulls::{
    BLOCKERS, Blocker, PULL_STATES, PullFilter, PullGroup, PullRow, PullState, pull_agents, pull_groups, searched_note,
};

use super::super::cursor::Pressed;
use super::super::no_folder;
use super::{ProjectPulls, Pulls, line_counts, pull_icon, toggle};
use crate::live::now;
use crate::style::{
    BODY, CARD_INSET_Y, CARD_STACK_GAP, CHROME_ICON, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META,
    PANEL_INSET, RADIUS, ROW_HEIGHT, color, palette, scaled,
};
use crate::ui::parts::{empty_state, icon, id, tip};
use vibest_state::model::relative_time;

/// The part of the filter menu that is shown.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Menu {
    All,
    Status,
    Blockers,
    Agents,
}

/// A row of the list.
#[derive(Clone, PartialEq)]
pub enum Row {
    Group(PullState),
    Pull(PanelItem),
}

/// A row of the filter menu.
#[derive(Clone, PartialEq)]
pub enum Entry {
    /// Leads to another part of the menu.
    Menu(Menu),
    Choice(Choice),
}

/// What a click on a choice changes.
#[derive(Clone, PartialEq)]
pub enum Choice {
    State(PullState),
    Blocker(Blocker),
    Agent(String),
}

pub fn note<T: Into<SharedString>>(text: T, cx: &App) -> impl IntoElement + use<T> {
    let text = text.into();
    div()
        .id("prs-note")
        .aria_label(text.clone())
        .p(scaled(PANEL_INSET + CONTROL_INSET_X))
        .text_size(scaled(BODY))
        .text_color(color(palette(cx).muted))
        .child(text)
        .test_support()
}

impl Pulls {
    /// What the search and the filter menu leave.
    fn filter(&self, pulls: &ProjectPulls, cx: &App) -> PullFilter {
        PullFilter {
            query: self.search.read(cx).value().to_string(),
            ..pulls.filter.clone()
        }
    }

    pub(super) fn rows(&self, cx: &App) -> Vec<Row> {
        let Some(pulls) = self.shown_list() else { return vec![] };
        let Some(list) = &pulls.list.value else { return vec![] };
        let mut rows = vec![];
        for group in pull_groups(list, &self.filter(pulls, cx), &pulls.folds) {
            rows.push(Row::Group(group.state));
            if !group.folded {
                rows.extend(group.rows.iter().map(|pull| Row::Pull(self.item(pull))));
            }
        }
        rows
    }

    /// The tab of a pull request.
    fn item(&self, pull: &PullRow) -> PanelItem {
        PanelItem::File(PanelFile {
            path: pull.url.clone(),
            on: self.project.as_ref().and_then(|(_, github)| github.on.clone()),
            pull: Some(FilePull {
                number: pull.number,
                state: pull.state,
            }),
            ..PanelFile::default()
        })
    }

    /// What a click on a row does; the second click of two keeps the tab.
    pub(super) fn choose(&mut self, row: Row, keep: bool, cx: &mut Context<Self>) {
        self.cursor.at = Some(row.clone());
        match row {
            Row::Group(state) => {
                let searching = !self.search.read(cx).value().trim().is_empty();
                if let Some(list) = self.list_mut() {
                    let folds = &mut list.folds;
                    let changed = if searching {
                        &mut folds.search
                    } else {
                        &mut folds.expanded
                    };
                    toggle(changed, state);
                }
                cx.notify();
            }
            Row::Pull(item) => self.store.update(cx, |store, cx| store.open_item(item, keep, cx)),
        }
    }

    pub(super) fn list(&self, many: bool, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let none = ProjectPulls::default();
        let pulls = self.shown_list().unwrap_or(&none);
        let notice = pulls.list.notice.clone();
        let Some(list) = pulls.list.value.as_ref().filter(|list| !list.rows.is_empty()) else {
            return match (pulls.list.at, notice.is_empty()) {
                (_, false) => note(notice, cx).into_any_element(),
                (None, _) => {
                    let why = no_folder(self.store.read(cx));
                    note(why.unwrap_or_else(|| "Loading pull requests…".into()), cx).into_any_element()
                }
                (Some(_), _) => empty_state(
                    "No pull requests yet",
                    "Pull requests opened on GitHub for this project show up here.",
                    cx,
                ),
            };
        };
        let mut rows: Vec<AnyElement> = vec![];
        let filter = self.filter(pulls, cx);
        for group in pull_groups(list, &filter, &pulls.folds) {
            rows.push(self.heading(&group, window, cx).into_any_element());
            if !group.folded {
                rows.extend(
                    group
                        .rows
                        .iter()
                        .map(|pull| self.row(pull, many, window, cx).into_any_element()),
                );
            }
        }
        let searched = filter.filtering().then(|| searched_note(&list.totals)).flatten();
        let p = palette(cx);
        v_flex()
            .id("prs")
            .size_full()
            .min_h_0()
            .p(scaled(PANEL_INSET))
            .gap(scaled(CARD_STACK_GAP))
            .text_size(scaled(BODY))
            .child(self.toolbar(pulls, cx))
            .when(!notice.is_empty(), |page| {
                page.child(
                    div()
                        .px(scaled(CONTROL_INSET_X))
                        .text_size(scaled(META))
                        .text_color(color(p.muted))
                        .child(notice),
                )
            })
            .child(match rows.is_empty() {
                true => div()
                    .flex_1()
                    .px(scaled(CONTROL_INSET_X))
                    .text_color(color(p.muted))
                    .child("No matching pull requests")
                    .into_any_element(),
                false => v_flex()
                    .id("prs-list")
                    .flex_1()
                    .min_h_0()
                    .gap(scaled(2.))
                    .overflow_y_scroll()
                    .track_scroll(&self.cursor.scroll)
                    .children(rows)
                    .into_any_element(),
            })
            .children(searched.map(|searched| {
                div()
                    .px(scaled(CONTROL_INSET_X))
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(searched)
            }))
            .into_any_element()
    }

    fn heading(&self, group: &PullGroup, window: &Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let (state, hover) = (group.state, color(p.selected));
        self.cursor
            .mark(h_flex(), &Row::Group(state), window, cx)
            .id(id(format!("prs-group-{}", state.label())))
            .flex_none()
            .h(scaled(ROW_HEIGHT))
            .px(scaled(CONTROL_INSET_X))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS))
            .bg(color(p.hover))
            .hover(move |row| row.bg(hover))
            .cursor_pointer()
            .on_click(cx.listener(move |this, _, _, cx| this.choose(Row::Group(state), false, cx)))
            .child(
                icon(if group.folded { "chevron-right" } else { "chevron-down" }, INLINE_ICON).text_color(color(p.dim)),
            )
            .child(pull_icon(state, cx))
            .child(div().font_weight(FontWeight::SEMIBOLD).child(state.label()))
            .child(
                div()
                    .text_size(scaled(META))
                    .text_color(color(p.dim))
                    .child(group.count.clone()),
            )
            .test_support()
    }

    fn row(&self, pull: &PullRow, many: bool, window: &Window, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let hover = color(p.hover);
        let done = matches!(pull.state, PullState::Merged | PullState::Closed);
        let number = match many {
            true => format!("{} #{}", pull.repository, pull.number),
            false => format!("#{}", pull.number),
        };
        let about = std::iter::once(number).chain(pull.agent.clone()).collect::<Vec<_>>();
        let states = pull
            .blockers
            .iter()
            .map(|blocker| (blocker.label(), p.ansi[1]))
            .chain(pull.progress.iter().map(|at| {
                let tone = if at.is_done() { p.ansi[2] } else { p.ansi[3] };
                (at.label(), tone)
            }))
            .map(|(label, tone)| div().flex_none().text_color(color(tone)).child(label));
        let chosen = Row::Pull(self.item(pull));
        let row = self
            .cursor
            .mark(h_flex(), &chosen, window, cx)
            .id(id(format!("pull-{}", pull.url)))
            .w_full()
            .flex_none()
            .min_h(scaled(58.))
            .px(scaled(CONTROL_INSET_X))
            .py(scaled(CARD_INSET_Y))
            .gap(scaled(INLINE_GAP))
            .rounded(scaled(RADIUS))
            .cursor_pointer()
            .hover(move |row| row.bg(hover))
            .on_click(cx.listener(move |this, event: &ClickEvent, _, cx| {
                this.choose(chosen.clone(), event.click_count() == 2, cx);
            }))
            .child(
                div()
                    .w(scaled(CHROME_ICON))
                    .flex_none()
                    .child(pull_icon(pull.state, cx)),
            )
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .child(
                        div()
                            .truncate()
                            .when(done, |title| title.text_color(color(p.muted)).line_through())
                            .child(pull.title.clone()),
                    )
                    .child(
                        h_flex()
                            .min_w_0()
                            .gap(scaled(INLINE_GAP))
                            .text_size(scaled(META))
                            .text_color(color(p.dim))
                            .overflow_hidden()
                            .child(div().min_w_0().truncate().child(about.join(" · ")))
                            .children(states),
                    ),
            )
            .child(line_counts(pull.additions, pull.deletions, BODY, cx))
            .child(
                h_flex()
                    .flex_none()
                    .min_w(scaled(36.))
                    .justify_end()
                    .text_color(color(p.dim))
                    .child(relative_time(Some(pull.updated_at), now())),
            );
        tip(row, format!("#{} · {}", pull.number, pull.title)).test_support()
    }

    fn toolbar(&self, pulls: &ProjectPulls, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let filter = &pulls.filter;
        let filtered = !(filter.states.is_empty() && filter.blockers.is_empty() && filter.agents.is_empty());
        let trigger = Button::new("prs-filter-button")
            .ghost()
            .small()
            .selected(filtered)
            .icon(
                icon("mods/vibest-agents/filter.svg", CHROME_ICON).text_color(color(if filtered {
                    p.accent
                } else {
                    p.muted
                })),
            )
            .tooltip("Filter");
        let this = cx.entity();
        h_flex()
            .flex_none()
            .h(scaled(ROW_HEIGHT))
            .justify_between()
            .gap(scaled(INLINE_GAP_TIGHT))
            .child(
                div().flex_1().max_w(scaled(320.)).child(
                    Input::new(&self.search)
                        .id("prs-search")
                        .small()
                        .aria_label("Search pull requests")
                        .prefix(icon("search", INLINE_ICON).text_color(color(p.muted))),
                ),
            )
            .child(
                Popover::new("prs-filter-popover")
                    .anchor(Anchor::TopRight)
                    .open(self.menu.is_some())
                    .on_open_change(cx.listener(|this, open: &bool, _, cx| {
                        this.set_menu(open.then_some(Menu::All), cx);
                    }))
                    .trigger(trigger)
                    .track_focus(&self.menu_cursor.focus)
                    .content(move |_, window, cx| this.update(cx, |this, cx| this.filters(window, cx))),
            )
    }

    fn set_menu(&mut self, menu: Option<Menu>, cx: &mut Context<Self>) {
        self.menu = menu;
        let mut entries = self.entries().into_iter().map(|(entry, _)| entry);
        self.menu_cursor.at = entries.find(|entry| *entry != Entry::Menu(Menu::All));
        cx.notify();
    }

    fn menu_key(&mut self, event: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        let entries: Vec<Entry> = self.entries().into_iter().map(|(entry, _)| entry).collect();
        match self.menu_cursor.press(event, &entries, window) {
            None => return,
            Some(Pressed::Moved(_)) => {}
            Some(Pressed::Chosen(entry)) => self.choose_entry(entry, cx),
        }
        cx.stop_propagation();
        cx.notify();
    }

    /// What a click in the filter menu does.
    fn choose_entry(&mut self, entry: Entry, cx: &mut Context<Self>) {
        let choice = match entry {
            Entry::Menu(menu) => return self.set_menu(Some(menu), cx),
            Entry::Choice(choice) => choice,
        };
        if let Some(list) = self.list_mut() {
            match choice {
                Choice::State(state) => toggle(&mut list.filter.states, state),
                Choice::Blocker(blocker) => toggle(&mut list.filter.blockers, blocker),
                Choice::Agent(agent) => toggle(&mut list.filter.agents, agent),
            }
            cx.notify();
        }
    }

    /// The rows of the shown part of the filter menu; over the choices stands the way back.
    fn entries(&self) -> Vec<(Entry, String)> {
        let choices: Vec<(Choice, String)> = match self.menu {
            None => return vec![],
            Some(Menu::All) => {
                let parts = [
                    (Menu::Status, "Status"),
                    (Menu::Blockers, "Blockers"),
                    (Menu::Agents, "Agent"),
                ];
                return parts.map(|(menu, label)| (Entry::Menu(menu), label.into())).into();
            }
            Some(Menu::Status) => PULL_STATES
                .map(|state| (Choice::State(state), state.label().into()))
                .into(),
            Some(Menu::Blockers) => BLOCKERS
                .map(|blocker| (Choice::Blocker(blocker), blocker.label().into()))
                .into(),
            Some(Menu::Agents) => {
                let list = self.shown_list().and_then(|pulls| pulls.list.value.as_ref());
                let agents = list.map(|list| pull_agents(&list.rows)).unwrap_or_default();
                let choice = |agent: &str| (Choice::Agent(agent.into()), agent.into());
                agents.into_iter().map(choice).collect()
            }
        };
        let back = (Entry::Menu(Menu::All), "Filter".into());
        let choices = choices
            .into_iter()
            .map(|(choice, label)| (Entry::Choice(choice), label));
        std::iter::once(back).chain(choices).collect()
    }

    fn filters(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let entries = self.entries();
        let none = self.menu == Some(Menu::Agents) && entries.len() == 1;
        let muted = color(palette(cx).muted);
        let rows: Vec<AnyElement> = entries
            .into_iter()
            .map(|(entry, label)| {
                let row = self.menu_cursor.mark(h_flex(), &entry, window, cx);
                let row = row.px(scaled(CONTROL_INSET_X)).rounded(scaled(RADIUS));
                match entry {
                    Entry::Menu(menu) => self.section(row, menu, label, cx).into_any_element(),
                    Entry::Choice(choice) => self.choice(row, choice, label, cx).into_any_element(),
                }
            })
            .collect();
        v_flex()
            .id("prs-filter")
            .track_focus(&self.menu_cursor.focus)
            .on_key_down(cx.listener(Self::menu_key))
            .w(scaled(208.))
            .text_size(scaled(BODY))
            .children(rows)
            .when(none, |menu| {
                menu.child(div().px(scaled(CONTROL_INSET_X)).text_color(muted).child("No agents"))
            })
            .into_any_element()
    }

    /// A row that leads to another part of the menu.
    fn section(&self, row: Div, menu: Menu, label: String, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let p = palette(cx);
        let (muted, hover) = (color(p.muted), color(p.hover));
        let filter = self.shown_list().map(|pulls| &pulls.filter);
        let count = filter.map_or(0, |filter| match menu {
            Menu::All => 0,
            Menu::Status => filter.states.len(),
            Menu::Blockers => filter.blockers.len(),
            Menu::Agents => filter.agents.len(),
        });
        let back = menu == Menu::All;
        row.id(id(format!("prs-filter-{label}")))
            .h(scaled(32.))
            .gap(scaled(INLINE_GAP))
            .cursor_pointer()
            .hover(move |row| row.bg(hover))
            .on_click(cx.listener(move |this, _, _, cx| this.set_menu(Some(menu), cx)))
            .when(back, |row| {
                row.text_color(muted).child(icon("chevron-left", INLINE_ICON))
            })
            .child(div().flex_1().child(label))
            .when(count > 0, |row| {
                row.child(div().text_size(scaled(META)).text_color(muted).child(count.to_string()))
            })
            .when(!back, |row| {
                row.child(icon("chevron-right", INLINE_ICON).text_color(muted))
            })
            .test_support()
    }

    fn choice(&self, row: Div, choice: Choice, label: String, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let filter = self.shown_list().map(|pulls| &pulls.filter);
        let on = filter.is_some_and(|filter| match &choice {
            Choice::State(state) => filter.states.contains(state),
            Choice::Blocker(blocker) => filter.blockers.contains(blocker),
            Choice::Agent(agent) => filter.agents.contains(agent),
        });
        row.py(scaled(INLINE_GAP_TIGHT)).child(
            Checkbox::new(id(format!("prs-choice-{label}")))
                .label(label)
                .checked(on)
                .on_click(cx.listener(move |this, _, _, cx| this.choose_entry(Entry::Choice(choice.clone()), cx))),
        )
    }
}
