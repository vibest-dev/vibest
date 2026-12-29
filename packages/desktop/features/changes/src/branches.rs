//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes/mod.rs at c1ba40413; changed: the menu of
//! Rune's kit.
//!
//! The menu of worktrees and branches.

use rune::{Cx, El, icon, row, text};
use rune_kit::{Kit, KitCx as _, Menu, MenuItem, MenuState};
use vibest_client::changes_page::ChangesPage;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::start::branch_task;
use vibest_ui::icons;
use vibest_ui::look::for_menu;
use vibest_ui::parts::{icon_place, menu_note};
use vibest_ui::style::{
    BUTTON_XS_HEIGHT, BUTTON_XS_PADDING, BUTTON_XS_ROUNDED, INLINE_GAP_TIGHT, SIZE_ICON_SM, SIZE_POPOVER,
    TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;

use crate::{CHANGES, Changes, note, with_page};

const MENU: &str = "changes-branches";
/// So much sooner than the conversation its branch gives way.
const BRANCH_SHRINK: f32 = 1000.0;

/// Says which branch is on screen, and opens the menu if it has anything else to do.
pub fn button(changes: &Changes, k: &Kit, p: &Palette) -> El {
    let key = changes.page.read().map(|read| read.branch.key.as_str());
    let options = changes.page.options();
    let shown = options.iter().find(|option| Some(option.key.as_str()) == key);
    let title = shown.map_or("Branch", |option| option.title.as_deref().unwrap_or(&option.name));
    let name = shown.filter(|option| option.title.is_some()).map(|option| {
        let name = text(option.name.as_str()).font(TEXT_XS).color(p.muted_foreground);
        name.truncate().shrink_by(BRANCH_SHRINK).min_w(0.0)
    });
    let title_text = text(title).font(TEXT_SM_MEDIUM).color(p.foreground);
    let line = row()
        .key("changes-branch")
        .h(BUTTON_XS_HEIGHT)
        .shrink()
        .min_w(0.0)
        .px(BUTTON_XS_PADDING)
        .gap(INLINE_GAP_TIGHT)
        .center_y()
        .child(icon_place(icon(&icons::GIT_BRANCH, SIZE_ICON_SM).color(p.muted_foreground)).mr(INLINE_GAP_TIGHT))
        .child(title_text.truncate().shrink().min_w(0.0))
        .children(name);
    // The branch on screen is the only one, and no agent can be started on it.
    if shown.is_some() && options.len() == 1 && without_worktree(changes).is_none() {
        return line.label(title);
    }
    let button = line
        .label(format!("Choose branch: {title}"))
        .focusable(true)
        .radius(BUTTON_XS_ROUNDED)
        .hover_fill(p.accent)
        .child(icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(p.muted_foreground));
    Menu::new(MENU)
        .trigger(button)
        .open(changes.branches.is_open())
        .on_toggle(|app: &mut App| {
            let opens = !app[&CHANGES].branches.is_open();
            app[&CHANGES].branches = MenuState::with_open(opens);
            if opens {
                with_page(app, ChangesPage::ask_owners);
            }
        })
        .build_trigger(k)
        .shrink()
        .min_w(0.0)
}

/// The worktrees and branches that can be shown.
pub(crate) fn menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let changes = &app[&CHANGES];
    let (true, Some(target)) = (changes.branches.is_open(), changes.page.target()) else {
        return;
    };
    let shown = changes.page.read().map(|read| &read.branch.key);
    let mut menu = Menu::new(MENU).min_width(SIZE_POPOVER).max_width(SIZE_POPOVER);
    let options = changes.page.options();
    if options.is_empty() {
        menu = menu.item(menu_note(&note(app).0));
    }
    for option in options {
        let (project, key) = (target.place.project.clone(), option.key.clone());
        let item = MenuItem::new(option.title.as_deref().unwrap_or(&option.name))
            .key(format!("changes-branch-{}", option.key))
            .selected(shown == Some(&option.key))
            .on_select(move |app: &mut App| app[&STORE].pick_branch(project.clone(), key.clone()));
        menu = menu.item(match option.title {
            Some(_) => item.description(option.name),
            None => item,
        });
    }
    if let Some(branch) = without_worktree(changes) {
        let started = branch.to_string();
        let start = MenuItem::new(format!("Start an agent on {branch}…")).key("changes-start-agent");
        let start = start.icon(&icons::PLUS);
        menu = menu
            .separator()
            .item(start.on_select(move |app: &mut App| start_agent(app, &started)));
    }
    menu.open_state(&changes.branches, |app: &mut App| &mut app[&CHANGES].branches)
        .build_overlay(&for_menu(&cx.kit()), over);
}

/// The branch on screen, if it has no worktree. One with a worktree has an agent there, or is the person's own.
pub(crate) fn without_worktree(changes: &Changes) -> Option<&str> {
    changes.page.read()?.branch.reference.as_deref()
}

/// Opens the start page for an agent on this branch.
pub(crate) fn start_agent(app: &mut App, branch: &str) {
    app[&STORE].open_start_with(branch.into(), branch_task(branch), None);
}
