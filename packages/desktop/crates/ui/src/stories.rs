//! The design system on pages of its own, with made-up state: `cargo run -- --scene buttons --theme dark`. The scripts
//! draw every story, light and dark.

use rune::{Cx, El, ScrollSpec, TextEdit, Tx, col, el, icon, row, text};
use rune_kit::{
    Button, ButtonVariant, Checkbox, ControlSize, Kit, KitCx as _, Loader, Menu, MenuItem, SegmentedControl, Select,
    SelectAppearance, Switch, TextArea, TextInput,
};
use vibest_api::types::{EnvironmentInfoKind, IssueStatus};
use vibest_kernel::{App, Slot};
use vibest_state::model::AgentStatus;
use vibest_state::split_layout::Side;

use crate::apps::{self, Badge, PROGRAMS, ROWS, row_of};
use crate::choose::{Choice, Choices, choose};
use crate::feedback::copy_button;
use crate::look::for_list;
use crate::messages::{self, Kind, MESSAGES, Message};
use crate::parts::{
    card, chevron, danger, empty_state, file_badge, file_glyph, icon_button, issue_badge, machine_icon, menu_note,
    pane, pill, section_label, segmented, solid, status_icon, status_word, writing_mark,
};
use crate::split::shade;
use crate::style::{
    INLINE_GAP, INPUT_HEIGHT, LIST_ROW_HEIGHT, LIST_ROW_PADDING, SIZE_ICON, SIZE_ICON_SM, SIZE_TILE_LG, SIZE_TILE_SM,
    SPACING_6, TEXT_BASE_SEMIBOLD, TEXT_LG_SEMIBOLD, TEXT_SM, TEXT_SM_MEDIUM, TEXT_SM_MONO, TEXT_SM_PROSE,
    TEXT_XL_SEMIBOLD, TEXT_XS, TEXT_XS_MEDIUM,
};
use crate::theme::Palette;
use crate::tile::bot_face;
use crate::{dialog, icons};

/// A page of a story. What it opens over the page, such as a menu, goes to the list.
pub type Page = fn(&App, &mut Cx<App>, &mut Vec<El>) -> El;

/// A name for `--scene`, and what puts the app in the state to look at. A story of a feature changes the feature's state;
/// one of a part of it also [`show`]s a page.
pub type Story = (&'static str, fn(&mut App));

/// What the stories of this crate change.
#[derive(Default)]
pub(crate) struct Shown {
    page: Option<Page>,
    name: TextEdit,
    on: bool,
    view: usize,
}

pub(crate) static SHOWN: Slot<Shown> = Slot::new();

/// Shows a page in place of the window's.
pub fn show(app: &mut App, page: Page) {
    app[&SHOWN].page = Some(page);
}

/// The page to draw in place of the window's.
pub fn shown(app: &App) -> Option<Page> {
    app[&SHOWN].page
}

pub const STORIES: &[Story] = &[
    ("buttons", |app| show(app, buttons)),
    ("fields", |app| show(app, fields)),
    ("choices", |app| {
        app[&SHOWN].on = true;
        show(app, choices);
    }),
    ("menu", |app| show(app, menu)),
    ("drop", |app| show(app, dropped)),
    ("list", |app| show(app, list)),
    ("marks", |app| show(app, marks)),
    ("apps", |app| show(app, app_icons)),
    ("text", |app| show(app, words)),
    ("empty", |app| {
        show(app, |_, cx, _| {
            empty_state(
                "No pull requests",
                "The pull requests of this project show here.",
                &cx.kit().ext::<Palette>(),
            )
        })
    }),
    ("messages", |app| {
        show(app, list);
        let stopped = Message::new(Kind::Failed, "Could not stop the session").text("herdr-core does not answer.");
        let login = Message::new(Kind::Warning, "mac-mini needs a login")
            .text("Run this command on it:")
            .more(|app, cx| {
                let k = cx.kit();
                let p = k.ext::<Palette>();
                let command = text("vibest login").font(TEXT_SM_MONO).color(p.foreground);
                let copy = copy_button(app, "copy-login", "Copy", "vibest login".into(), &k);
                row().gap(INLINE_GAP).center_y().child(command).child(copy)
            });
        for message in [Message::new(Kind::Done, "Branch copied"), stopped, login] {
            drop(app[&MESSAGES].step(message.stays().shown(0.0)));
        }
    }),
    ("question", |app| {
        show(app, list);
        let words = "The agent in it is working. What it has not saved is lost.";
        dialog::confirm(app, "Stop this session?", words, "Stop", |_, _| {});
    }),
    ("rename", |app| {
        show(app, list);
        dialog::rename(app, "Rename tab", "Window frame", |_, _, _| {});
    }),
    ("choose", |app| {
        show(app, list);
        let row = |machine: &'static str, name: &'static str| {
            let choice = Choice::new(name, name, move |app, tx| {
                messages::done(app, format!("{name} was chosen"), tx)
            });
            choice
                .words(machine)
                .here(name == "Pi")
                .lead(|_, k| icon(&icons::TERMINAL, SIZE_ICON).color(k.ext::<Palette>().muted_foreground))
                .end(move |_, k| text(machine).font(TEXT_XS).color(k.ext::<Palette>().muted_foreground))
        };
        let machines = [("This machine", ["Terminal", "Pi"]), ("mac-mini", ["Shell", "Claude"])];
        let sections = machines.map(|(machine, rows)| {
            let rows = rows.map(|name| row(machine, name));
            (machine.to_string(), Vec::from(rows))
        });
        let choices = Choices {
            own: "choose",
            asks: "Open a terminal or an agent beside this pane",
            sections: Vec::from(sections),
        };
        choose(app, choices);
    }),
];

/// A story's page: its groups under each other.
fn page(groups: Vec<El>) -> El {
    col()
        .w_full()
        .h_full()
        .padding(SPACING_6)
        .gap(SPACING_6)
        .items_start()
        .children(groups)
}

fn group(label: &str, k: &Kit, parts: Vec<El>) -> El {
    let label = text(label).font(TEXT_XS_MEDIUM).color(k.c.text_muted);
    col()
        .gap(INLINE_GAP)
        .items_start()
        .child(label)
        .child(row().gap(INLINE_GAP).center_y().children(parts))
}

fn buttons(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let sizes = [
        ("Mini", ControlSize::Mini),
        ("Small", ControlSize::Small),
        ("Regular", ControlSize::Regular),
        ("Large", ControlSize::Large),
        ("Extra large", ControlSize::ExtraLarge),
    ];
    page(vec![
        group(
            "Kinds",
            &k,
            vec![
                Button::new("Outlined").build(&k),
                solid(Button::new("Solid")).build(&k),
                danger(Button::new("Delete"), &k).build(&k),
                Button::new("Ghost").variant(ButtonVariant::Ghost).build(&k),
                Button::new("Ghost muted").variant(ButtonVariant::GhostMuted).build(&k),
                Button::new("With an icon").icon(&icons::PLUS).build(&k),
                pill("Off", false).disabled(true).build(&k),
                pill("Off, solid", true).disabled(true).build(&k),
            ],
        ),
        group(
            "Sizes",
            &k,
            sizes
                .map(|(label, size)| Button::new(label).control_size(size).build(&k))
                .into(),
        ),
        group(
            "Beside other things",
            &k,
            vec![pill("Send back", false).build(&k), pill("Merge", true).build(&k)],
        ),
        group(
            "Icons, with a tooltip",
            &k,
            vec![
                icon_button(&icons::PLUS, "New tab", false).build(&k),
                icon_button(&icons::PANEL_LEFT, "Hide the sidebar", true).build(&k),
                icon_button(&icons::X, "Close", false).disabled(true).build(&k),
                copy_button(app, "copy-branch", "Copy the branch", "desktop/rune".into(), &k),
            ],
        ),
    ])
}

fn fields(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let name = &app[&SHOWN].name;
    let field = || TextInput::new(name).on_edit(|app: &mut App| &mut app[&SHOWN].name);
    page(vec![
        group("Empty", &k, vec![field().placeholder("Name").build(&k).key("empty")]),
        group(
            "With an icon",
            &k,
            vec![
                field()
                    .placeholder("Search")
                    .leading_icon(&icons::SEARCH)
                    .build(&k)
                    .key("search"),
            ],
        ),
        group(
            "Not right",
            &k,
            vec![
                TextInput::new(&TextEdit::new("two words"))
                    .label("Not right")
                    .invalid(true)
                    .build(&k)
                    .key("wrong"),
            ],
        ),
        group(
            "Large",
            &k,
            vec![
                TextInput::new(&TextEdit::new("Window frame"))
                    .label("Large")
                    .large()
                    .build(&k)
                    .key("large"),
            ],
        ),
        group(
            "Several lines",
            &k,
            vec![
                TextArea::new(&TextEdit::new("The first line\nand the second"))
                    .label("Several lines")
                    .width(Some(320.0))
                    .rows(3)
                    .build(&k)
                    .key("area"),
            ],
        ),
    ])
}

fn choices(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) -> El {
    let k = cx.kit();
    let on = app[&SHOWN].on;
    let turn = |app: &mut App| app[&SHOWN].on ^= true;
    let switch = |on: bool, label: &str| Switch::new(on).label(label).on_toggle(turn).build(&k);
    let checkbox = |on: bool, label: &str| Checkbox::new(on).label(label).on_toggle(turn).build(&k);
    let select = Select::new("font", &["Geist Mono", "Menlo", "Monaco"])
        .label("Font")
        .appearance(SelectAppearance::Field)
        .control_size(ControlSize::ExtraLarge)
        .width(200.0)
        .match_trigger_width()
        .current(Some("Geist Mono"))
        .open(on)
        .on_toggle(turn)
        .on_close(turn);
    let view = SegmentedControl::new(&["Light", "Dark"], Some(app[&SHOWN].view))
        .label("Look")
        .fit()
        .on_pick(|app: &mut App, at, _: &mut Tx| app[&SHOWN].view = at);
    page(vec![
        group("Switch", &k, vec![switch(on, "Sound"), switch(!on, "Vibration")]),
        group(
            "Checkbox",
            &k,
            vec![checkbox(on, "Viewed"), checkbox(!on, "Hide whitespace")],
        ),
        group("One of two", &k, vec![segmented(view, &k)]),
        group("Select", &k, vec![select.build(&for_list(&k), over).h(INPUT_HEIGHT)]),
    ])
}

/// What is shaded while something is dragged over a pane: the half it would get, or all of it.
fn dropped(_: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let size = (360.0, 200.0);
    let under = |side, words| pane(&k, col().child(shade(side, words, size, &p))).size(size.0, size.1);
    page(vec![
        group("On a side", &k, vec![under(Some(Side::Right), "Open here")]),
        group("In the middle", &k, vec![under(None, "Change places")]),
    ])
}

fn menu(_: &App, cx: &mut Cx<App>, over: &mut Vec<El>) -> El {
    let k = cx.kit();
    let menu = Menu::new("tab-menu")
        .trigger(pill("Tab", false).expanded(true).build(&k))
        .min_width(220.0)
        .item(MenuItem::new("Rename…"))
        .item(MenuItem::new("Keep on top").checked(true))
        .item(MenuItem::new("Split right").icon(&icons::PANEL_RIGHT))
        .item(MenuItem::new("Move to a new window").disabled(true))
        .item(menu_note("Checking harnesses…"))
        .separator()
        .item(MenuItem::new("Close").danger(true))
        .open(true)
        .build(&k, over);
    page(vec![menu, rows(&k, 6)])
}

fn rows(k: &Kit, count: usize) -> El {
    let p = k.ext::<Palette>();
    let issue = |at: usize| {
        row()
            .key(format!("row-{at}"))
            .w_full()
            .h(LIST_ROW_HEIGHT)
            .px(LIST_ROW_PADDING)
            .gap(INLINE_GAP)
            .center_y()
            .hover(p.accent)
            .child(status_icon(IssueStatus::InProgress, SIZE_ICON, &p))
            .child(
                text(format!("Issue number {at} of this list"))
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .truncate(),
            )
    };
    col().w(320.0).children((1..=count).map(issue))
}

/// What scrolls: a heading, rows, and Rune's bar beside them.
fn list(_: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let list = col()
        .key("list")
        .w(340.0)
        .h(400.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(section_label("In progress", p.muted_foreground))
        .child(rows(&k, 40));
    page(vec![pane(&k, k.scroll_bar(list)).size(340., 400.)])
}

fn marks(_: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let statuses = [
        AgentStatus::Working,
        AgentStatus::Blocked,
        AgentStatus::Error,
        AgentStatus::Done,
        AgentStatus::Idle,
        AgentStatus::Unknown,
    ];
    let issues = [
        IssueStatus::Backlog,
        IssueStatus::Todo,
        IssueStatus::InProgress,
        IssueStatus::InReview,
        IssueStatus::Blocked,
        IssueStatus::Done,
        IssueStatus::Canceled,
    ];
    let machines = [
        EnvironmentInfoKind::Server,
        EnvironmentInfoKind::Desktop,
        EnvironmentInfoKind::Linux,
        EnvironmentInfoKind::Cloud,
        EnvironmentInfoKind::Laptop,
        EnvironmentInfoKind::MacMini,
        EnvironmentInfoKind::MacStudio,
    ];
    let files = ["main.rs", "index.ts", "README.md", "logo.png", "Cargo.toml", "LICENSE"];
    // The widest letters reach out of their place, into the edge of a row.
    let glyphs = files.map(|path| file_glyph(path, &p));
    let glyphs = row().px(LIST_ROW_PADDING).gap(INLINE_GAP).center_y().children(glyphs);
    let machine = |kind| icon(machine_icon(kind), SIZE_ICON).color(p.muted_foreground);
    let bots = [SIZE_TILE_SM, SIZE_TILE_LG].map(|size| ["Juno", "Nora", "Max"].map(|name| bot_face(name, size)));
    let bots = bots.into_iter().flatten();
    let statuses = statuses.into_iter().filter_map(|status| status_word(status, &p));
    page(vec![
        group("Agents", &k, statuses.collect()),
        group(
            "Issues",
            &k,
            issues.map(|status| status_icon(status, SIZE_ICON, &p)).into(),
        ),
        group("Issues", &k, issues.map(|status| issue_badge(status, &k)).into()),
        group("Machines", &k, machines.map(machine).into()),
        group("Files", &k, vec![glyphs]),
        group("Changed files", &k, files.map(|path| file_badge(path, &k)).into()),
        group("Folds", &k, vec![chevron(false, &p), chevron(true, &p)]),
        group("Waiting", &k, vec![Loader::new().build(&k)]),
        group("Bots", &k, bots.chain([writing_mark(&p)]).collect()),
    ])
}

fn app_icons(_: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let badge = |state, waits| {
        Some(Badge {
            state,
            ring: p.background,
            waits,
        })
    };
    let stack = |names: &[&str], badge| {
        let cards: Vec<apps::Card> = names.iter().map(|name| (name.to_string(), row_of(name))).collect();
        apps::stack(&cards, 32.0, badge, &k)
    };
    let programs = PROGRAMS.chunks(18).map(|part| {
        let tiles = part.iter().map(|app| apps::tile(app, 24.0, None, &k));
        row().gap(INLINE_GAP).children(tiles)
    });
    page(vec![
        group(
            "Harnesses",
            &k,
            ROWS.iter().map(|app| apps::tile(app, 32.0, None, &k)).collect(),
        ),
        group("Programs", &k, vec![col().gap(INLINE_GAP).children(programs)]),
        group(
            "The programs of a tab, and its state",
            &k,
            vec![
                stack(&["claude"], badge(p.working, false)),
                stack(&["claude", "vim"], badge(p.blocked, true)),
                stack(&["vite", "shell", "claude", "psql"], None),
            ],
        ),
        group(
            "In a row",
            &k,
            vec![apps::tile(row_of("codex"), SIZE_ICON_SM, None, &k)],
        ),
    ])
}

fn words(_: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let styles = [
        ("Question", TEXT_XL_SEMIBOLD),
        ("Reading", TEXT_SM_PROSE),
        ("Title", TEXT_LG_SEMIBOLD),
        ("Heading", TEXT_BASE_SEMIBOLD),
        ("Body", TEXT_SM),
        ("Body medium", TEXT_SM_MEDIUM),
        ("Small", TEXT_XS),
        ("Small medium", TEXT_XS_MEDIUM),
        ("let code = 0;", TEXT_SM_MONO),
    ];
    let tones = [
        ("Text", p.foreground),
        ("Muted", p.muted_foreground),
        ("Dim", p.dim),
        ("Link", p.link),
        ("Working", p.working),
        ("Blocked", p.blocked),
        ("Done", p.done),
    ];
    let ansi = p.ansi.map(|tone| el().size(24.0, 24.0).fill(tone));
    page(vec![
        group(
            "Sizes",
            &k,
            styles
                .map(|(words, style)| text(words).font(style).color(p.foreground))
                .into(),
        ),
        group(
            "Colours",
            &k,
            tones.map(|(words, tone)| text(words).font(TEXT_SM).color(tone)).into(),
        ),
        group("Terminal", &k, ansi.into()),
        card(&p).child(text("A card on its pane").font(TEXT_SM).color(p.foreground)),
    ])
}
