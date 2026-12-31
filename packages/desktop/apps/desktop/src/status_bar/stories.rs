//! Stories for the menu bar panel across its four states: three questions, eight, none, and no usage.

use rune::{Cx, El, Key, KeyEvent, Mods, Tx, col, text};
use rune_kit::KitCx as _;
use vibest_kernel::{App, Slot};
use vibest_state::menu_bar::{ClaudeUsage, MenuBarPanel, RowTarget, WaitingRow, step_selection};
use vibest_ui::stories::{self, Story};
use vibest_ui::style::{SPACING_2, SPACING_6, TEXT_XS};
use vibest_ui::theme::Palette;

use super::view;

#[derive(Default)]
pub(crate) struct PanelStory {
    active: bool,
    panel: MenuBarPanel,
    selected: Option<usize>,
    activated: Option<String>,
}

pub(crate) static PANEL_STORY: Slot<PanelStory> = Slot::new();

pub const STORIES: &[Story] = &[
    ("menu-bar-three", |app| open(app, three_questions())),
    ("menu-bar-eight", |app| open(app, eight_questions())),
    ("menu-bar-empty", |app| open(app, empty_panel())),
    ("menu-bar-no-usage", |app| open(app, no_usage_panel())),
];

fn open(app: &mut App, panel: MenuBarPanel) {
    app[&PANEL_STORY] = PanelStory {
        active: true,
        panel,
        selected: None,
        activated: None,
    };
    stories::show(app, draw);
}

fn draw(app: &App, cx: &mut Cx<App>, _: &mut Vec<El>) -> El {
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let state = &app[&PANEL_STORY];
    let card = view::card(&state.panel, state.selected, &k, activate);
    let note = state.activated.as_deref().map(|chosen| {
        text(chosen)
            .key("menu-bar-story-chosen")
            .font(TEXT_XS)
            .color(p.muted_foreground)
    });
    col()
        .w_full()
        .h_full()
        .padding(SPACING_6)
        .gap(SPACING_2)
        .items_start()
        .child(card)
        .children(note)
}

fn activate(app: &mut App, target: RowTarget, _: &mut Tx) {
    let label = match target {
        RowTarget::Ask((_, id)) => format!("opened:{id}"),
        RowTarget::ShowAll => "opened:all".into(),
    };
    app[&PANEL_STORY].activated = Some(label);
}

pub(crate) fn on_key(app: &mut App, event: &KeyEvent, tx: &mut Tx) -> bool {
    if !app[&PANEL_STORY].active || event.mods != Mods::default() {
        return false;
    }
    match event.key {
        Key::Down => {
            let count = app[&PANEL_STORY].panel.action_count();
            app[&PANEL_STORY].selected = step_selection(app[&PANEL_STORY].selected, 1, count);
            true
        }
        Key::Up => {
            let count = app[&PANEL_STORY].panel.action_count();
            app[&PANEL_STORY].selected = step_selection(app[&PANEL_STORY].selected, -1, count);
            true
        }
        Key::Enter => {
            let index = app[&PANEL_STORY]
                .selected
                .or_else(|| (app[&PANEL_STORY].panel.action_count() > 0).then_some(0));
            if let Some(index) = index
                && let Some(target) = app[&PANEL_STORY].panel.row_target(index)
            {
                activate(app, target, tx);
                return true;
            }
            false
        }
        Key::Escape => {
            app[&PANEL_STORY].selected = None;
            true
        }
        _ => false,
    }
}

fn row(id: &str, summary: &str, project: &str, age: &str) -> WaitingRow {
    WaitingRow {
        key: ("env-1".into(), id.into()),
        summary: summary.into(),
        project: project.into(),
        age: age.into(),
    }
}

fn seven_day_usage() -> ClaudeUsage {
    ClaudeUsage {
        label: "Claude, 7 days".into(),
        percent: 62,
        fraction: 0.62,
        resets: Some("Resets Jan 4".into()),
    }
}

fn five_hour_usage() -> ClaudeUsage {
    ClaudeUsage {
        label: "Claude, 5 hours".into(),
        percent: 85,
        fraction: 0.85,
        resets: Some("Resets 18:00".into()),
    }
}

fn three_questions() -> MenuBarPanel {
    MenuBarPanel {
        rows: vec![
            row("att-1", "Menu bar icon: build it as drawn?", "vibest", "2 min ago"),
            row("att-2", "Delete the two old backups?", "vibest", "1 h ago"),
            row("att-3", "Which colour for the header?", "website", "3 h ago"),
        ],
        total: 3,
        usage: Some(seven_day_usage()),
    }
}

fn eight_questions() -> MenuBarPanel {
    MenuBarPanel {
        rows: vec![
            row(
                "att-1",
                "Menu bar icon: build it as drawn with a long title that cuts cleanly with an ellipsis?",
                "vibest",
                "2 min ago",
            ),
            row("att-2", "Delete the two old backups?", "vibest", "1 h ago"),
            row("att-3", "Which colour for the header?", "website", "3 h ago"),
            row(
                "att-4",
                "Keep the macOS menu bar switch on by default?",
                "vibest",
                "5 h ago",
            ),
            row(
                "att-5",
                "Ship the phone pairing screen before TestFlight?",
                "mobile",
                "1 d ago",
            ),
        ],
        total: 8,
        usage: Some(five_hour_usage()),
    }
}

fn empty_panel() -> MenuBarPanel {
    MenuBarPanel {
        rows: vec![],
        total: 0,
        usage: Some(seven_day_usage()),
    }
}

fn no_usage_panel() -> MenuBarPanel {
    MenuBarPanel {
        rows: three_questions().rows,
        total: 3,
        usage: None,
    }
}
