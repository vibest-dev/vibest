//! Rendering of the "Add project" folder chooser dialog from DESIGN.md.

use std::rc::Rc;

use rune::{Color, Cx, El, LiveRegion, ScrollSpec, Span, Tx, col, el, icon, rich, row, text};
use rune_kit::{
    Button, ButtonVariant, ControlSize, Kit, KitCx as _, Menu, MenuItem, Placement, TextInput, headless, popover,
};
use vibest_kernel::App;
use vibest_state::folder_chooser::{
    Action, ActionVerb, ChooserList, FolderNote, HostOption, InputKind, Row, RowMark, SuggestionsState, TreeLine,
    display_path, repo_name_from_url,
};
use vibest_ui::dialog::{footer as dialog_footer, large};
use vibest_ui::look::for_menu;
use vibest_ui::parts::{faded, icon_button, machine_icon, solid};
use vibest_ui::style::{
    BORDER_LINE, BUTTON_PADDING, BUTTON_SM_PADDING, COMMAND_POPUP_ROUNDED, COMMAND_POPUP_WIDTH, DIALOG_POPUP_PADDING,
    DIALOG_POPUP_TITLE, INLINE_GAP, INPUT_HEIGHT, KBD_HEIGHT, KBD_PADDING, KBD_ROUNDED, KBD_TYPOGRAPHY,
    LIST_ROW_HEIGHT, LIST_ROW_PADDING, OPACITY_TINT_DARK, SIZE_ICON_SM, SIZE_POPOVER, SIZE_TILE_SM, SPACING_0_5,
    SPACING_1, SPACING_1_5, SPACING_2, SPACING_3, SPACING_4, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS, TEXT_XS_MEDIUM,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile::project_tile;
use vibest_ui::{icons, motion, tree};

use super::{
    BACK, CANCEL, CHOOSER, CLONE_URL, Chooser, DIALOG, FIELD, GO, HOST_MENU, HOST_MENU_KEY, HOSTS, LIST, close,
    current_hosts, enter_url_mode, host_el_key, host_projects, leave_url_mode, on_field_change, on_key, press_row,
    project_group_at, row_el_key, select_host, submit,
};
use crate::projects;

const DIALOG_HEIGHT: f32 = 656.0;
const HOST_MAX_WIDTH: f32 = 240.0;
const HOST_MENU_MIN_WIDTH: f32 = 220.0;
const GO_MAX_WIDTH: f32 = 310.0;
const PROGRESS_MAX_WIDTH: f32 = 470.0;

pub(super) fn draw(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(chooser) = app[&CHOOSER].as_ref() else {
        return;
    };
    let k = cx.kit();
    let p = k.ext::<Palette>();
    let (win_w, win_h) = cx.window_size();
    let width = COMMAND_POPUP_WIDTH.min((win_w - 2.0 * SPACING_4).max(320.0));
    let height = DIALOG_HEIGHT.min((win_h - 2.0 * SPACING_4).max(360.0));

    let hosts = current_hosts(app, chooser.story.as_ref());
    let hp = host_projects(app, &chooser.state.host_id, chooser.story.as_ref());
    let listed = chooser.state.list(&chooser.field.text, &hp.dirs, &hp.parents);
    let kind = listed.kind;
    let action = listed.action.clone();

    let sheet = col()
        .w(width)
        .h(height)
        .pt(DIALOG_POPUP_PADDING)
        .on_key_preview(on_key)
        .child(header(app, chooser, &hosts, &k, &p))
        .child(input_line(chooser, kind, &k))
        .child(scroll_body(app, chooser, listed, &k, &p))
        .child(status_line(chooser, action.as_ref(), &p))
        .child(footer(chooser, kind, action.as_ref(), &k, &p));

    let sheet = popover::raised(&k, sheet, COMMAND_POPUP_ROUNDED).transition(motion::sheet());
    headless::Dialog::new(DIALOG)
        .open(true)
        .label("Add project")
        .scrim(el().fill(k.c.scrim).transition(motion::fade()))
        .layer_box(col().center().padding(SPACING_4))
        .on_close(close)
        .content(sheet)
        .build(over);
}

pub(super) fn draw_menu(app: &App, cx: &mut Cx<App>, over: &mut Vec<El>) {
    let Some(chooser) = app[&CHOOSER].as_ref() else {
        return;
    };
    if chooser.cloning.is_some() || !app[&HOST_MENU].is_open() {
        return;
    }
    let hosts = current_hosts(app, chooser.story.as_ref());
    if hosts.len() <= 1 {
        return;
    }
    let mut menu = Menu::new(HOST_MENU_KEY)
        .label("Computer")
        .placement(Placement::BottomEnd)
        .min_width(HOST_MENU_MIN_WIDTH)
        .max_width(SIZE_POPOVER)
        .focus_return(HOSTS);
    for host in hosts {
        let selected = chooser.state.host_id == host.environment_id;
        let item = MenuItem::new(host.label.as_str())
            .key(host_el_key(&host.environment_id))
            .icon(machine_icon(host.kind));
        let item = match host.offline {
            Some(why) => item.shortcut(why).a11y_description(why).disabled(true),
            None => {
                let picked = host.clone();
                item.checked(selected)
                    .on_select_tx(move |app: &mut App, tx: &mut Tx| select_host(app, picked.clone(), tx))
            }
        };
        menu = menu.item(item);
    }
    menu.open_state(&app[&HOST_MENU], |app: &mut App| &mut app[&HOST_MENU])
        .build_overlay(&for_menu(&cx.kit()), over);
}

fn header(app: &App, chooser: &Chooser, hosts: &[HostOption], k: &Kit, p: &Palette) -> El {
    let title = row()
        .h(LIST_ROW_HEIGHT)
        .center_y()
        .child(text("Add project").font(DIALOG_POPUP_TITLE).color(p.foreground));
    let picker = host_picker(app, chooser, hosts, k);
    row()
        .w_full()
        .px(DIALOG_POPUP_PADDING)
        .pb(SPACING_3)
        .gap(SPACING_4)
        .center_y()
        .justify_between()
        .child(title)
        .children(picker)
}

fn host_picker(app: &App, chooser: &Chooser, hosts: &[HostOption], k: &Kit) -> Option<El> {
    if hosts.len() <= 1 {
        return None;
    }
    let current = hosts
        .iter()
        .find(|h| h.environment_id == chooser.state.host_id)
        .or_else(|| hosts.first())?;
    let is_busy = chooser.cloning.is_some();
    let name = current.label.clone();
    let label = format!("Choose computer: {}", current.label);
    let button = Button::new(name.clone())
        .variant(ButtonVariant::GhostMuted)
        .icon(machine_icon(current.kind))
        .trailing_with(|ink| icon(&icons::CHEVRON_DOWN, SIZE_ICON_SM).color(ink))
        .label_with(move |font, ink| text(name).font(font).color(ink).truncate().shrink().min_w(0.0))
        .skin_with(faded)
        .disabled(is_busy)
        .build(k)
        .key(HOSTS)
        .label(label)
        .max_w(HOST_MAX_WIDTH)
        .shrink()
        .min_w(0.0);
    if is_busy {
        return Some(button.mr(-BUTTON_SM_PADDING));
    }
    Some(
        Menu::new(HOST_MENU_KEY)
            .trigger(button)
            .open_state(&app[&HOST_MENU], |app: &mut App| &mut app[&HOST_MENU])
            .build_trigger(k)
            .mr(-BUTTON_SM_PADDING)
            .shrink()
            .min_w(0.0),
    )
}

fn input_line(chooser: &Chooser, kind: InputKind, k: &Kit) -> El {
    let is_cloning = chooser.cloning.is_some();
    let back = (chooser.state.force_url && !is_cloning).then(|| {
        icon_button(&icons::CHEVRON_LEFT, "Back", false)
            .control_size(ControlSize::ExtraLarge)
            .on_press(leave_url_mode)
            .build(k)
            .key(BACK)
    });
    let placeholder = match kind {
        InputKind::Url => "Git URL",
        _ if chooser.state.browse_unsupported().is_some() => "Enter a path or Git URL",
        _ => "Search, or enter a path or Git URL",
    };
    let field = TextInput::new(&chooser.field)
        .label("Repository, path or Git URL")
        .placeholder(placeholder)
        .height(INPUT_HEIGHT)
        .width(None)
        .disabled(is_cloning)
        .on_edit_opt(|app: &mut App| Some(&mut app[&CHOOSER].as_mut()?.field))
        .on_change(on_field_change)
        .autofocus()
        .build(k)
        .key(FIELD);
    row()
        .w_full()
        .px(DIALOG_POPUP_PADDING)
        .gap(INLINE_GAP)
        .center_y()
        .children(back)
        .child(col().grow(1.0).shrink().min_w(0.0).child(field))
}

fn scroll_body(app: &App, chooser: &Chooser, listed: ChooserList, k: &Rc<Kit>, p: &Palette) -> El {
    let body = if let Some(cloning) = &chooser.cloning {
        let headline = match &cloning.target_dir {
            Some(dir) => format!("Cloning into {}…", display_path(dir, chooser.state.home())),
            None => match repo_name_from_url(&cloning.url) {
                Some(name) => format!("Cloning {name}…"),
                None => "Cloning…".to_owned(),
            },
        };
        col().key("chooser-cloning").w_full().px(SPACING_2).pt(SPACING_2).child(
            col()
                .w_full()
                .pl(tree::note_left(0))
                .pr(LIST_ROW_PADDING)
                .py(SPACING_2)
                .gap(SPACING_1)
                .child(text(headline).font(TEXT_SM_MEDIUM).color(p.foreground).wrap().w_full())
                .child(
                    text(cloning.progress.as_str())
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .wrap()
                        .max_w(PROGRESS_MAX_WIDTH),
                ),
        )
    } else if let Some(why) = &chooser.home_error {
        col()
            .key("chooser-home-error")
            .w_full()
            .px(SPACING_2)
            .pt(SPACING_2)
            .child(
                col()
                    .w_full()
                    .pl(tree::note_left(0))
                    .pr(LIST_ROW_PADDING)
                    .py(SPACING_2)
                    .child(
                        text(why.as_str())
                            .font(TEXT_SM)
                            .color(p.destructive_foreground)
                            .wrap()
                            .w_full(),
                    ),
            )
    } else if chooser.state.host_id.is_empty() {
        quiet_note("chooser-disconnected", "Connect to vibest to browse folders.", p)
    } else {
        let unsupported = chooser.state.browse_unsupported_note();
        let show_near = listed.shows_near
            && (unsupported.is_none() || repo_name_from_url(&chooser.field.text).is_none() || !listed.near.is_empty());
        let near = show_near.then(|| near_section(app, chooser, listed.kind, &listed.near, k, p));
        let lower = if let Some(note) = unsupported {
            quiet_note("chooser-browse-unsupported", &note, p)
        } else {
            match listed.kind {
                InputKind::Find => find_section(&chooser.field.text, listed.matches, k, p),
                _ => tree_section(listed.tree, k),
            }
        };
        col().key("chooser-sections").w_full().children(near).child(lower)
    };

    let list = col()
        .key(LIST)
        .role("tree")
        .label("Folders")
        .focusable(true)
        .no_focus_ring()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .scroll(ScrollSpec { stick_bottom: false })
        .child(body);

    col()
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .px(SPACING_2)
        .pt(SPACING_2)
        .child(k.scroll_bar(list).w_full().grow(1.0).shrink().min_h(0.0))
}

fn near_section(app: &App, chooser: &Chooser, kind: InputKind, rows: &[Row], k: &Kit, p: &Palette) -> El {
    let content = match kind {
        InputKind::Url if repo_name_from_url(&chooser.field.text).is_none() => col().w_full().px(SPACING_2).child(
            col()
                .w_full()
                .pl(tree::note_left(0))
                .pr(LIST_ROW_PADDING)
                .py(SPACING_1)
                .child(
                    text("Paste the address of a Git repository, with https or ssh.")
                        .font(TEXT_SM)
                        .color(p.muted_foreground)
                        .wrap()
                        .w_full(),
                ),
        ),
        InputKind::Url => {
            let cap = caption("Clone into, or choose another folder below", p);
            let items = rows.iter().map(|r| chooser_row(app, chooser, r, false, k, p));
            col().w_full().px(SPACING_2).child(cap).children(items)
        }
        _ => {
            let loading = matches!(
                chooser.state.cache().map(|c| &c.suggestions),
                None | Some(SuggestionsState::Loading)
            );
            let cap_text = if !rows.is_empty() || loading {
                "Repositories next to your projects, last used first".to_owned()
            } else {
                format!(
                    "No other repository next to your projects on {}.",
                    chooser.state.there()
                )
            };
            let items = rows.iter().map(|r| chooser_row(app, chooser, r, false, k, p));
            col()
                .w_full()
                .px(SPACING_2)
                .child(caption(&cap_text, p))
                .children(items)
        }
    };
    col().key("chooser-near").w_full().child(content).child(
        el().w_full()
            .pt(SPACING_2)
            .child(el().w_full().h(BORDER_LINE).fill(p.border)),
    )
}

fn quiet_note(key: &str, words: &str, p: &Palette) -> El {
    col().key(key).w_full().px(SPACING_2).pt(SPACING_2).child(
        col()
            .w_full()
            .pl(tree::note_left(0))
            .pr(LIST_ROW_PADDING)
            .py(SPACING_2)
            .child(text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full()),
    )
}

fn caption(words: &str, p: &Palette) -> El {
    row()
        .w_full()
        .pl(tree::note_left(0))
        .pr(LIST_ROW_PADDING)
        .py(SPACING_1)
        .child(
            text(words)
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
}

fn tree_section(lines: Vec<TreeLine>, k: &Rc<Kit>) -> El {
    let count = lines.len();
    let lines = Rc::new(lines);
    let keys = lines.clone();
    let heights = lines.clone();
    let kit = k.clone();
    col().key("chooser-tree").w_full().px(SPACING_2).pt(SPACING_2).child(
        col()
            .key("chooser-tree-rows")
            .w_full()
            .virtual_rows(
                count,
                LIST_ROW_HEIGHT,
                move |_: &App, at| match &keys[at] {
                    TreeLine::Row(r) => row_el_key(&r.key).into(),
                    TreeLine::Note { key, .. } => format!("chooser-note-{key}").into(),
                },
                move |app: &App, at| {
                    let Some(chooser) = app[&CHOOSER].as_ref() else {
                        return el();
                    };
                    let p = kit.ext::<Palette>();
                    match &lines[at] {
                        TreeLine::Row(r) => chooser_row(app, chooser, r, true, &kit, &p),
                        TreeLine::Note { key, depth, note } => folder_note(chooser, key, *depth, note, &p),
                    }
                },
            )
            .virtual_row_heights(move |_: &App, at| match &heights[at] {
                TreeLine::Row(_) => Some(LIST_ROW_HEIGHT),
                TreeLine::Note { .. } => None,
            }),
    )
}

fn find_section(query: &str, hits: Vec<Row>, k: &Rc<Kit>, p: &Palette) -> El {
    let rows_box = if hits.is_empty() {
        col()
            .w_full()
            .pl(tree::note_left(0))
            .pr(LIST_ROW_PADDING)
            .py(SPACING_2)
            .child(
                text(format!("Nothing found for {}.", query.trim()))
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .wrap()
                    .w_full(),
            )
    } else {
        let count = hits.len();
        let hits = Rc::new(hits);
        let keys = hits.clone();
        let kit = k.clone();
        col().key("chooser-find-rows").w_full().virtual_rows(
            count,
            LIST_ROW_HEIGHT,
            move |_: &App, at| row_el_key(&keys[at].key).into(),
            move |app: &App, at| {
                let Some(chooser) = app[&CHOOSER].as_ref() else {
                    return el();
                };
                let p = kit.ext::<Palette>();
                chooser_row(app, chooser, &hits[at], false, &kit, &p)
            },
        )
    };
    let explain = col()
        .w_full()
        .pt(SPACING_2)
        .child(el().w_full().h(BORDER_LINE).fill(p.border))
        .child(
            col()
                .w_full()
                .pl(tree::note_left(0))
                .pr(LIST_ROW_PADDING)
                .py(SPACING_2)
                .child(
                    text("Searched: repositories next to your projects, and folders shown in the tree. Enter a path to reach any other folder.")
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .wrap()
                        .w_full(),
                ),
        );
    col()
        .key("chooser-find")
        .w_full()
        .px(SPACING_2)
        .pt(SPACING_2)
        .child(rows_box)
        .child(explain)
}

fn chooser_row(app: &App, chooser: &Chooser, r: &Row, is_tree_item: bool, k: &Kit, p: &Palette) -> El {
    let selected = chooser.state.mark.as_deref() == Some(r.key.as_str());
    let trailing = row_mark(app, chooser, r, p);
    let key = r.key.clone();
    let el_key = row_el_key(&r.key);
    let help = display_path(&r.path, chooser.state.home());
    tree::draw_row(
        tree::Row {
            key: &el_key,
            name: &r.name,
            sub: r.sub.as_deref(),
            help: Some(&help),
            depth: r.depth,
            expanded: r.expanded,
            selected,
            is_tree_item,
            list_key: LIST,
            trailing,
        },
        k,
        p,
    )
    .on_press(move |app: &mut App, tx: &mut Tx| press_row(app, &key, tx.press_clicks() >= 2, tx))
}

fn row_mark(app: &App, chooser: &Chooser, r: &Row, p: &Palette) -> Option<El> {
    match r.mark {
        RowMark::None => None,
        RowMark::Repository => Some(
            row()
                .size(SIZE_TILE_SM, LIST_ROW_HEIGHT)
                .center()
                .role("img")
                .label("Git repository")
                .help("Git repository")
                .child(
                    icon(&icons::GIT_BRANCH, SIZE_ICON_SM)
                        .color(p.muted_foreground)
                        .a11y_hidden(),
                ),
        ),
        RowMark::Project => {
            let badge = match project_group_at(app, &chooser.state.host_id, &r.path) {
                Some(group) => projects::tile(app, group, SIZE_TILE_SM),
                None => project_tile(app, &r.name, None, None, SIZE_TILE_SM),
            };
            Some(
                row()
                    .size(SIZE_TILE_SM, LIST_ROW_HEIGHT)
                    .center()
                    .role("img")
                    .label("Already a project")
                    .help("Already a project")
                    .child(badge),
            )
        }
    }
}

fn folder_note(chooser: &Chooser, key: &str, depth: u32, note: &FolderNote, p: &Palette) -> El {
    let content = match note {
        FolderNote::Empty => text("No folders in it")
            .font(TEXT_XS)
            .color(p.muted_foreground)
            .wrap()
            .w_full(),
        FolderNote::Reading => {
            let words = if chooser.state.is_local_mac() {
                "Reading… macOS may be asking you whether Vibest may read it."
            } else {
                "Reading…"
            };
            text(words).font(TEXT_XS).color(p.muted_foreground).wrap().w_full()
        }
        FolderNote::Unreadable => {
            let lead = "Vibest may not read this folder.";
            if chooser.state.is_local_mac() {
                let all = format!("{lead} Allow it in System Settings, Privacy & Security, Files and Folders.");
                let span = Span::new(0, lead.len())
                    .color(p.destructive_foreground)
                    .weight(TEXT_XS_MEDIUM.weight);
                rich(all, vec![span])
                    .font(TEXT_XS)
                    .color(p.muted_foreground)
                    .wrap()
                    .w_full()
            } else {
                text(lead)
                    .font(TEXT_XS_MEDIUM)
                    .color(p.destructive_foreground)
                    .wrap()
                    .w_full()
            }
        }
        FolderNote::Error(why) => text(why.as_str())
            .font(TEXT_XS)
            .color(p.destructive_foreground)
            .wrap()
            .w_full(),
    };
    col()
        .key(format!("chooser-note-{key}"))
        .w_full()
        .pl(tree::note_left(depth))
        .pr(LIST_ROW_PADDING)
        .py(SPACING_1_5)
        .child(content)
}

fn status_line(chooser: &Chooser, action: Option<&Action>, p: &Palette) -> El {
    let box_row = row().w_full().gap(SPACING_3).center_y();
    let content = if chooser.cloning.is_some() {
        box_row.h(TEXT_XS.line_height)
    } else if let Some(error) = &chooser.clone_error {
        let path_el = action.filter(|a| !a.path.is_empty()).map(|a| {
            text(display_path(&a.path, chooser.state.home()))
                .font(TEXT_XS)
                .color(p.foreground)
                .truncate_head()
                .w_full()
        });
        let err_el = text(error.as_str())
            .font(TEXT_XS)
            .color(p.destructive_foreground)
            .wrap()
            .w_full()
            .live_region(LiveRegion::Assertive);
        col().w_full().gap(SPACING_0_5).children(path_el).child(err_el)
    } else if let Some(action) = action {
        let note = chooser.state.say.as_deref().or(action.note.as_deref());
        let note_tone = if action.refused || chooser.state.say.is_some() {
            p.destructive_foreground
        } else {
            p.muted_foreground
        };
        let path_el = (!action.path.is_empty()).then(|| {
            text(display_path(&action.path, chooser.state.home()))
                .font(TEXT_XS)
                .color(p.foreground)
                .truncate_head()
                .shrink()
                .min_w(0.0)
        });
        let note_el = note.map(|words| {
            text(words)
                .font(TEXT_XS)
                .color(note_tone)
                .truncate()
                .shrink()
                .min_w(0.0)
        });
        box_row.min_h(TEXT_XS.line_height).children(path_el).children(note_el)
    } else {
        let note = chooser.state.say.as_deref().unwrap_or("");
        box_row.min_h(TEXT_XS.line_height).child(
            text(note)
                .font(TEXT_XS)
                .color(p.muted_foreground)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
    };
    col()
        .w_full()
        .px(DIALOG_POPUP_PADDING)
        .pt(SPACING_2)
        .pb(DIALOG_POPUP_PADDING)
        .child(content)
}

fn footer(chooser: &Chooser, kind: InputKind, action: Option<&Action>, k: &Kit, p: &Palette) -> El {
    let is_cloning = chooser.cloning.is_some();
    let is_adding = chooser.adding.is_some();
    let clone_btn = (kind != InputKind::Url && !is_cloning).then(|| {
        Button::new("Clone from a URL")
            .control_size(ControlSize::ExtraLarge)
            .variant(ButtonVariant::GhostMuted)
            .icon(&icons::LINK)
            .skin_with(faded)
            .on_press(enter_url_mode)
            .build(k)
            .key(CLONE_URL)
            .ml(-BUTTON_PADDING)
    });

    let cancel = large("Cancel")
        .variant(ButtonVariant::Ghost)
        .skin_with(faded)
        .on_press(close)
        .build(k)
        .key(CANCEL);

    let (label, enabled, is_solid, keycap) = match action {
        _ if is_cloning => ("Cloning…".to_owned(), false, true, None),
        _ if is_adding => ("Adding…".to_owned(), false, true, None),
        Some(action) if action.target.is_some() => {
            let label = format!("{} {}", action.verb.as_str(), action.name);
            let cap = if action.enter_acts {
                Some("↵")
            } else if cfg!(target_os = "macos") {
                Some("⌘↵")
            } else {
                Some("Ctrl↵")
            };
            (label, true, action.primary, cap)
        }
        Some(action) => {
            let label = match action.verb {
                ActionVerb::Clone => "Clone".to_owned(),
                ActionVerb::Open => "Open".to_owned(),
                ActionVerb::Add => "Add".to_owned(),
            };
            (label, false, action.primary, None)
        }
        None => {
            let label = if kind == InputKind::Url { "Clone" } else { "Add" };
            (label.to_owned(), false, true, None)
        }
    };

    let go_label = label.clone();
    let cap_palette = p.clone();
    let go = large(label.as_str());
    let go = if is_solid { solid(go) } else { go.skin_with(faded) };
    let go = go
        .disabled(!enabled)
        .label_with(move |font, ink| {
            let words = text(go_label.clone())
                .font(font)
                .color(ink)
                .truncate()
                .shrink()
                .min_w(0.0);
            let cap = keycap.map(|keys| button_keycap(keys, is_solid, ink, &cap_palette));
            row()
                .gap(INLINE_GAP)
                .center_y()
                .shrink()
                .min_w(0.0)
                .child(words)
                .children(cap)
        })
        .on_press(submit)
        .build(k)
        .key(GO)
        .max_w(GO_MAX_WIDTH);

    dialog_footer(clone_btn, [cancel, go], p)
}

fn button_keycap(keys: &str, is_solid: bool, ink: Color, p: &Palette) -> El {
    let (bg, fg) = if is_solid {
        (ink.alpha(OPACITY_TINT_DARK), ink)
    } else {
        (p.accent, p.muted_foreground)
    };
    row()
        .h(KBD_HEIGHT)
        .px(KBD_PADDING)
        .radius(KBD_ROUNDED)
        .center()
        .fill(bg)
        .a11y_hidden()
        .child(text(keys).font(KBD_TYPOGRAPHY).color(fg))
}
