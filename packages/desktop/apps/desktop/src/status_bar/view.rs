//! Rune view for the menu bar panel, shared by the live macOS overlay and desktop stories.

use rune::{Cursor, El, Tx, col, el, row, spacer, text};
use rune_kit::Kit;
use vibest_state::menu_bar::{ClaudeUsage, MenuBarPanel, RowTarget, WaitingRow};
use vibest_ui::parts::ringed;
use vibest_ui::style::{
    BORDER_LINE, PANE_ROUNDED, RADIUS_MD, RADIUS_XS, SPACING_0_5, SPACING_1, SPACING_1_5, SPACING_2, TEXT_SM, TEXT_XS,
    TEXT_XS_MEDIUM, shadow_float,
};
#[cfg(target_os = "macos")]
use vibest_ui::style::{SPACING_4, SPACING_6};
use vibest_ui::theme::Palette;

pub const PANEL_WIDTH: f32 = 310.0;
#[cfg(target_os = "macos")]
pub const SHADOW_TOP: f32 = SPACING_1;
#[cfg(target_os = "macos")]
pub const SHADOW_X: f32 = SPACING_4;
#[cfg(target_os = "macos")]
pub const SHADOW_BOTTOM: f32 = SPACING_6;
#[cfg(target_os = "macos")]
pub const PANEL_SURFACE_WIDTH: f32 = PANEL_WIDTH + 2.0 * SHADOW_X;

const BAR_HEIGHT: f32 = 4.0;

pub fn card<S: 'static>(
    panel: &MenuBarPanel,
    selected: Option<usize>,
    k: &Kit,
    on_activate: impl Fn(&mut S, RowTarget, &mut Tx) + Clone + 'static,
) -> El {
    let p = k.ext::<Palette>();
    let header = row()
        .w_full()
        .px(SPACING_2)
        .py(SPACING_1)
        .child(text("Waiting for you").font(TEXT_XS_MEDIUM).color(p.muted_foreground));

    let body = if panel.rows.is_empty() {
        col().w_full().child(
            row()
                .w_full()
                .px(SPACING_2)
                .py(SPACING_2)
                .child(text("Nothing waits for you").font(TEXT_SM).color(p.muted_foreground)),
        )
    } else {
        let mut items = Vec::with_capacity(panel.rows.len() * 2 + 2);
        for (index, item) in panel.rows.iter().enumerate() {
            if index > 0 {
                items.push(divider(&p));
            }
            items.push(question_row(
                item,
                index,
                selected == Some(index),
                &p,
                on_activate.clone(),
            ));
        }
        if panel.has_more() {
            let index = panel.rows.len();
            items.push(divider(&p));
            items.push(show_all_row(panel.total, selected == Some(index), &p, on_activate));
        }
        col().w_full().children(items)
    };

    let foot = panel.usage.as_ref().map(|usage| usage_foot(usage, &p));

    let inner = col()
        .key("menu-bar-panel")
        .w(PANEL_WIDTH)
        .px(SPACING_1)
        .py(SPACING_2)
        .fill(p.card)
        .border(BORDER_LINE, p.border)
        .radius(PANE_ROUNDED)
        .child(header)
        .child(body)
        .children(foot);
    k.elevate(inner, &shadow_float())
}

#[cfg(target_os = "macos")]
pub fn overlay_surface<S: 'static>(
    panel: &MenuBarPanel,
    selected: Option<usize>,
    k: &Kit,
    on_activate: impl Fn(&mut S, RowTarget, &mut Tx) + Clone + 'static,
) -> El {
    col()
        .w(PANEL_SURFACE_WIDTH)
        .pt(SHADOW_TOP)
        .px(SHADOW_X)
        .pb(SHADOW_BOTTOM)
        .child(card(panel, selected, k, on_activate))
}

fn divider(p: &Palette) -> El {
    row()
        .w_full()
        .px(SPACING_2)
        .child(el().w_full().h(BORDER_LINE).fill(p.border))
}

fn question_row<S: 'static>(
    item: &WaitingRow,
    index: usize,
    is_selected: bool,
    p: &Palette,
    on_activate: impl Fn(&mut S, RowTarget, &mut Tx) + 'static,
) -> El {
    let key = item.key.clone();
    let sub = format!("{}, {}", item.project, item.age);
    let label = format!("{}, {sub}", item.summary);
    let base = ringed(
        col()
            .key(format!("menu-bar-row-{index}"))
            .role("button")
            .label(label)
            .w_full()
            .px(SPACING_2)
            .py(SPACING_1_5)
            .gap(SPACING_0_5)
            .radius(RADIUS_MD)
            .cursor(Cursor::Pointer)
            .focusable(true)
            .focus_selected(is_selected)
            .a11y_selected(is_selected)
            .child(
                text(&item.summary)
                    .font(TEXT_SM)
                    .color(p.foreground)
                    .truncate()
                    .w_full(),
            )
            .child(text(sub).font(TEXT_XS).color(p.muted_foreground).truncate().w_full())
            .on_press(move |state: &mut S, tx: &mut Tx| on_activate(state, RowTarget::Ask(key.clone()), tx)),
        p,
    );
    match is_selected {
        true => base.fill(p.selected),
        false => base.hover_fill(p.accent),
    }
}

fn show_all_row<S: 'static>(
    total: usize,
    is_selected: bool,
    p: &Palette,
    on_activate: impl Fn(&mut S, RowTarget, &mut Tx) + 'static,
) -> El {
    let label = format!("Show all {total}");
    let ink = if is_selected { p.foreground } else { p.muted_foreground };
    let base = ringed(
        row()
            .key("menu-bar-show-all")
            .role("button")
            .label(&label)
            .w_full()
            .px(SPACING_2)
            .py(SPACING_1_5)
            .radius(RADIUS_MD)
            .cursor(Cursor::Pointer)
            .focusable(true)
            .focus_selected(is_selected)
            .a11y_selected(is_selected)
            .child(text(label).font(TEXT_SM).color(ink).truncate().w_full())
            .on_press(move |state: &mut S, tx: &mut Tx| on_activate(state, RowTarget::ShowAll, tx)),
        p,
    );
    match is_selected {
        true => base.fill(p.selected),
        false => base.hover_fill(p.accent),
    }
}

fn usage_foot(usage: &ClaudeUsage, p: &Palette) -> El {
    let pct_text = format!("{}% used", usage.percent);
    let head = row()
        .w_full()
        .gap(SPACING_2)
        .center_y()
        .child(
            text(&usage.label)
                .font(TEXT_XS_MEDIUM)
                .color(p.muted_foreground)
                .truncate()
                .shrink()
                .min_w(0.0),
        )
        .child(spacer())
        .child(text(pct_text).font(TEXT_XS_MEDIUM).color(p.muted_foreground));

    let fill = (usage.fraction > 0.0).then(|| {
        el().grow(usage.fraction)
            .min_w(0.0)
            .h_full()
            .radius(RADIUS_XS)
            .fill(p.primary)
    });
    let rest = (usage.fraction < 1.0).then(|| el().grow(1.0 - usage.fraction).min_w(0.0).h_full());
    let meter = row()
        .key("menu-bar-usage-bar")
        .w_full()
        .h(BAR_HEIGHT)
        .radius(RADIUS_XS)
        .fill(p.input)
        .clip_rounded(RADIUS_XS)
        .children(fill)
        .children(rest);

    let resets = usage
        .resets
        .as_deref()
        .map(|line| text(line).font(TEXT_XS).color(p.muted_foreground).truncate().w_full());

    col()
        .key("menu-bar-usage")
        .w_full()
        .pt(SPACING_1)
        .child(divider(p))
        .child(
            col()
                .w_full()
                .px(SPACING_2)
                .pt(SPACING_2)
                .pb(SPACING_1)
                .gap(SPACING_1_5)
                .child(head)
                .child(meter)
                .children(resets),
        )
}
