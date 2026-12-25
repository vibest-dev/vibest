//! From the present client, apps/vibest-desktop/crates/app/src/ui/workspace/pane_head.rs at 03220b032; changed: Rune's
//! elements, and the branches are a job that a tick takes the answer of. The drag of the line is in split.rs.
//!
//! The line over each pane of a split tab: what runs there, its folder and branch, and what can be done with the pane. A
//! drag on it moves the pane.

use std::collections::HashMap;

use rune::{Cursor, El, PointerPress, Tx, WakeKey, row, text};
use rune_kit::Kit;
use vibest_client::store::{Beside, STORE};
use vibest_client::work::Job;
use vibest_kernel::App;
use vibest_state::branch::short_folder;
use vibest_state::groups::ProjectGroup;
use vibest_state::project_tabs::TabEntry;
use vibest_state::split_layout::{Side, SplitLayout, environment_of};
use vibest_ui::parts::{icon_button, status_word};
use vibest_ui::style::{CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, INLINE_ICON, META, RADIUS_SMALL, ROW_HEIGHT};
use vibest_ui::theme::Palette;
use vibest_ui::{apps, icons};

use crate::{MenuOf, PANES, opens, split, switch, tabs};

/// Seconds between two questions to git.
const REFRESH: f64 = 10.0;
const WAKE: WakeKey = WakeKey::new(0x7669_6265_6272_6368);

/// A narrower pane has no room for "Terminal | Chat" beside its name, and shows one button for it.
const SWITCH_FROM: f32 = 280.0;

/// A narrower pane has no room for five buttons: "Split right" is in its menu alone.
const SPLIT_RIGHT_FROM: f32 = 150.0;

/// A folder, and its machine as herdr-core knows it.
type Folder = (String, Option<String>);

/// The branches of the folders that the panes on screen are in.
#[derive(Default)]
pub struct Branches {
    shown: Vec<Folder>,
    known: HashMap<Folder, String>,
    reading: Option<Job<Vec<(Folder, String)>>>,
    /// When git is asked again.
    due: f64,
}

impl Branches {
    /// The branch of a folder; None until git named one.
    fn of(&self, folder: &Folder) -> Option<&str> {
        let branch = self.known.get(folder).map(String::as_str);
        branch.filter(|branch| !branch.is_empty())
    }
}

/// Asks git every few seconds while the split tab is on screen, and at once about another folder.
pub fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let store = &app[&STORE];
    let layout = split::layout(app).filter(|_| store.visible());
    let panes = layout.iter().flat_map(SplitLayout::shown);
    let mut shown: Vec<Folder> = panes.filter_map(|(pane, _)| store.folder_of(pane)).collect();
    shown.sort();
    shown.dedup();
    let branches = &app[&PANES].branches;
    let is_answered = branches.reading.as_ref().is_some_and(Job::is_ready);
    let is_new = branches.shown != shown;
    let is_due = !shown.is_empty() && branches.reading.is_none() && now >= branches.due;
    if is_new || is_due {
        let (exec, folders) = (store.exec().clone(), shown.clone());
        let job = store.work().start(async move {
            let mut known = vec![];
            for folder in folders {
                let (path, on) = &folder;
                let branch = exec.git(on.as_deref(), path, &["branch", "--show-current"]).await;
                known.push((folder, branch.unwrap_or_default().trim().to_string()));
            }
            known
        });
        let branches = &mut app[&PANES].branches;
        branches.shown = shown;
        branches.reading = Some(job);
        return false;
    }
    if is_answered {
        let branches = &mut app[&PANES].branches;
        let answer = branches.reading.take().and_then(|mut job| job.take());
        branches.known.extend(answer.unwrap_or_default());
        branches.due = now + REFRESH;
        tx.wake_at_key(WAKE, branches.due);
    }
    is_answered
}

/// The pane a line is over, and what it is drawn from.
pub struct Head<'a> {
    pub group: &'a ProjectGroup,
    pub tab: &'a TabEntry,
    pub layout: &'a SplitLayout,
    pub pane: &'a str,
    /// It is dragged now.
    pub is_held: bool,
}

pub fn view(app: &App, head: &Head, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let (store, pane) = (&app[&STORE], head.pane);
    let is_zoomed = head.layout.zoomed().is_some();
    let title = store.pane_title(head.layout, pane);
    let name = text(title).font(META).color(p.muted);
    let name = name.key(format!("pane-name-{pane}")).truncate().shrink().min_w(0.0);
    let ended = store.has_ended(pane).then(|| text("Ended").font(META).color(p.dim));
    let status = store.status_of(pane).and_then(|status| status_word(status, &p));
    let clicked = pane.to_string();
    // In a narrow pane these end where the buttons begin.
    let words = row()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .gap(INLINE_GAP)
        .center_y()
        .clip_soft(0.0)
        .child(apps::tile(tabs::app_of(store, head.group, pane), INLINE_ICON, None, k))
        .child(name)
        .children(is_zoomed.then(|| zoom_chip(head, &p)))
        .child(place(app, head, &p))
        .children(status)
        .children(ended);
    let line = row()
        .key(format!("pane-head-{pane}"))
        .label(title)
        .w_full()
        .h(ROW_HEIGHT)
        .pl(CONTROL_INSET_X)
        .gap(INLINE_GAP)
        .center_y()
        .opacity(if head.is_held { 0.6 } else { 1.0 })
        .child(words)
        .child(buttons(app, head, k))
        .on_secondary_press(move |app: &mut App, at: PointerPress, _: &mut Tx| {
            app[&PANES].open_menu(MenuOf::Pane(clicked.clone(), at.x, at.y));
        });
    match (is_zoomed, head.is_held) {
        (true, _) => line,
        (false, true) => line.cursor(Cursor::Grabbing),
        (false, false) => line.cursor(Cursor::Grab),
    }
}

/// Says that the other panes are behind this one. A click shows them again.
fn zoom_chip(head: &Head, p: &Palette) -> El {
    let pane = head.pane.to_string();
    let words = format!("Zoomed · {} panes", head.layout.panes().len());
    row()
        .key("pane-zoomed")
        .role("button")
        .label("Show all panes")
        .help("Show all panes")
        .focusable(true)
        .px(INLINE_GAP_TIGHT)
        .radius(RADIUS_SMALL)
        .fill(p.hover)
        .hover_fill(p.selected)
        .child(text(words).font(META).color(p.muted))
        .on_press(move |app: &mut App, tx: &mut Tx| split::zoom(app, &pane, tx))
}

/// The folder and its branch. The pointer over them tells the whole path.
fn place(app: &App, head: &Head, p: &Palette) -> El {
    let store = &app[&STORE];
    let Some(folder) = store.folder_of(head.pane) else {
        return row().grow(1.0);
    };
    let mut members = head.group.members.iter();
    let member = members.find(|member| Some(member.place.environment_id.as_str()) == environment_of(head.pane));
    let root = member.map_or("", |member| member.project.project.directory.as_str());
    let short = short_folder(&folder.0, root);
    let words = match app[&PANES].branches.of(&folder) {
        Some(branch) => format!("{short} · {branch}"),
        None => short,
    };
    let words = text(words).font(META).color(p.dim).truncate();
    let words = words.key(format!("pane-place-{}", head.pane)).help(folder.0);
    words.grow(1.0).shrink().min_w(0.0)
}

/// "Terminal | Chat" as one button, which shows the other of the two; None where there is no session.
fn small_switch(app: &App, pane: &str, k: &Kit) -> Option<El> {
    let store = &app[&STORE];
    let is_chat = store.is_chat(pane);
    let (glyph, label, name) = match is_chat {
        true => (&icons::TERMINAL, "Show terminal", "pane-terminal"),
        false => (&icons::MESSAGE_SQUARE, "Show chat", "pane-chat"),
    };
    let shown = pane.to_string();
    let button =
        icon_button(glyph, label, false).on_press(move |app: &mut App| app[&STORE].switch_chat(&shown, !is_chat));
    store
        .has_chat(pane)
        .then(|| button.build(k).key(format!("{name}-{pane}")))
}

/// They stay on the pane with the keyboard, and show under the pointer on another one.
fn buttons(app: &App, head: &Head, k: &Kit) -> El {
    let pane = head.pane;
    let beside = |glyph, label: &str, name: &str, side: Side| {
        let to = Beside {
            project: head.group.key.clone(),
            tab: head.tab.key(),
            pane: pane.into(),
            side,
        };
        let button = icon_button(glyph, label, false).build(k);
        opens(app, MenuOf::Beside(to), button.key(format!("{name}-{pane}")), k)
    };
    let (glyph, label) = match head.layout.zoomed() {
        Some(_) => (&icons::UNZOOM, "Show all panes"),
        None => (&icons::ZOOM, "Zoom pane"),
    };
    let zoomed = pane.to_string();
    let zoom = icon_button(glyph, label, false)
        .on_press(move |app: &mut App, tx: &mut Tx| split::zoom(app, &zoomed, tx))
        .build(k)
        .key(format!("pane-zoom-{pane}"));
    let closes = head.tab.closes(pane).then(|| {
        let closed = pane.to_string();
        let button = icon_button(&icons::X, "Close pane", false)
            .on_press(move |app: &mut App| split::close_pane(app, Some(&closed)));
        button.build(k).key(format!("pane-close-{pane}"))
    });
    let area = head.layout.shown().into_iter().find(|(shown, _)| *shown == pane);
    let width = area.map_or(0.0, |(_, area)| area.width * app[&PANES].room.0);
    let switch = match width >= SWITCH_FROM {
        true => switch(app, pane, k).map(|switch| row().pr(INLINE_GAP_TIGHT).child(switch)),
        false => small_switch(app, pane, k),
    };
    let split_right = (width >= SPLIT_RIGHT_FROM || switch.is_none())
        .then(|| beside(&icons::SPLIT_RIGHT, "Split right", "pane-split-right", Side::Right));
    let buttons = row()
        .center_y()
        .children(switch)
        .children(split_right)
        .child(beside(&icons::SPLIT_DOWN, "Split down", "pane-split-down", Side::Down))
        .child(zoom)
        .children(closes);
    if head.layout.focused() == pane {
        return buttons;
    }
    // Then they lie over the end of the line, which has all its room for the name until then.
    let buttons = buttons.pin(None, Some(0.0), Some(0.0), Some(0.0));
    let fill = k.ext::<Palette>().background;
    buttons.fill(fill).group_opacity(0.0, 1.0)
}
