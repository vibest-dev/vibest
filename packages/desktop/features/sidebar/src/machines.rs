//! From the present client, apps/vibest-desktop/crates/app/src/ui/sidebar/machines.rs at 281337fb5; changed: Rune's
//! elements.
//!
//! The machines in the sidebar that need something before their projects are here.

use rune::{El, Tx, col, icon, row, text};
use rune_kit::Kit;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_state::machine_links::MachineLinkRow;
use vibest_ui::feedback::copy_button;
use vibest_ui::parts::{machine_icon, pill};
use vibest_ui::style::{INLINE_GAP, LIST_ROW_TWO_LINES, SIZE_ICON_SM, TEXT_XS};
use vibest_ui::theme::Palette;

use super::{PAD, SIDE};

/// Which list a machine could not say, and why.
pub fn unread_row(line: String, k: &Kit) -> El {
    text(line)
        .font(TEXT_XS)
        .color(k.ext::<Palette>().muted_foreground)
        .wrap()
        .mx(SIDE)
        .px(PAD)
        .py(SIDE)
}

/// A machine that is not connected: what it needs, and a button that runs the command for that in a terminal, beside
/// one that copies it.
pub fn machine_row(app: &App, link: MachineLinkRow, k: &Kit) -> El {
    let p = k.ext::<Palette>();
    let help = link.help();
    let about = match &help {
        Some(help) => format!("{} · {}: {}", link.name, link.note, help.line),
        None if link.why.is_empty() => format!("{} · {}", link.name, link.note),
        None => format!("{} · {}", link.name, link.why),
    };
    let buttons = help.map(|help| {
        let line = help.line.clone();
        let run = pill(help.label, false)
            .on_press(move |app: &mut App, _: &mut Tx| app[&STORE].run_line(line.clone()))
            .build(k)
            .key("run");
        let copy = format!("copy-{}", link.environment_id);
        row().pt(SIDE).gap(INLINE_GAP).center_y().child(run).child(copy_button(
            app,
            &copy,
            "Copy command",
            help.line,
            k,
        ))
    });
    let kind = app[&STORE].machine_kind(&link.environment_id);
    row()
        .key(format!("machine-{}", link.environment_id))
        .min_h(LIST_ROW_TWO_LINES)
        .py(SIDE)
        .mx(SIDE)
        .px(PAD)
        .gap(INLINE_GAP)
        .center_y()
        .help(about)
        .child(icon(machine_icon(kind), SIZE_ICON_SM).color(p.muted_foreground))
        .child(
            col()
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .child(
                    text(link.name)
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .truncate()
                        .w_full(),
                )
                .child(
                    text(link.note)
                        .font(TEXT_XS)
                        .color(p.muted_foreground)
                        .truncate()
                        .w_full(),
                )
                .children(buttons),
        )
}
