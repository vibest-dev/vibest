//! The view of a live HTML page: macOS hosts the real `WKWebView` under Rune's canvas, while Linux developer-tools builds
//! render a plain stand-in box that reports its loaded files, clickable links, and kept scroll position.

use rune::{Cx, El, col, text};
use rune_kit::Kit;
use vibest_client::settings::files::FILES;
use vibest_client::store::STORE;
use vibest_kernel::App;
use vibest_ui::parts::unread_tone;
use vibest_ui::prose::selectable;
use vibest_ui::style::{EDGE, TEXT_SM};
use vibest_ui::theme::Palette;

use super::{Live, Phase, Problem, WEB, Worn};
use crate::preview::Target;

/// The room the page is in, whose size says what is seen of it.
const ROOM: &str = "page-room";

/// The live page, or a short status line while loading or failed; None when Source or another file is shown.
pub(crate) fn view(app: &App, id: Target, cx: &mut Cx<App>, k: &Kit, p: &Palette) -> Option<El> {
    if !super::is_shown(app, id) {
        return None;
    }
    let inner = match app[&WEB].live.get(&id) {
        None => loading_message(p),
        Some(live) => match &live.phase {
            Phase::Failed(problem) => problem_message(app, live, problem, p),
            Phase::Loading | Phase::Loaded => {
                let worn = Worn {
                    is_dark: k.dark,
                    zoom: app[&FILES].settings().zoom as f32,
                };
                if live.worn.borrow().as_ref() != Some(&worn) {
                    live.page.wear(worn.is_dark, worn.zoom);
                    live.worn.replace(Some(worn));
                }
                let size = cx.layout_size(&id.key(ROOM)).unwrap_or_default();
                col()
                    .key(id.key(ROOM))
                    .role("group")
                    .label("Page")
                    .w_full()
                    .grow(1.0)
                    .shrink()
                    .min_h(0.0)
                    .child(body(id, live, size, p))
            }
        },
    };
    Some(
        col()
            .key("file-page")
            .w_full()
            .h_full()
            .on_mount(move |app: &mut App, _| super::mount(app, id))
            .on_unmount(move |app: &mut App, _| super::unmount(app, id))
            .child(inner),
    )
}

fn loading_message(p: &Palette) -> El {
    col().key("file-message").w_full().padding(EDGE).child(selectable(
        text("Loading file…")
            .font(TEXT_SM)
            .color(p.muted_foreground)
            .wrap()
            .w_full(),
    ))
}

fn problem_message(app: &App, live: &Live, problem: &Problem, p: &Palette) -> El {
    let tone = match problem {
        Problem::Message(_) => p.muted_foreground,
        Problem::Unread(_) => unread_tone(app[&STORE].is_away(live.file.on.as_deref()), p),
    };
    let words = match problem {
        Problem::Message(words) | Problem::Unread(words) => words.as_str(),
    };
    let line = selectable(text(words).font(TEXT_SM).color(tone).wrap().w_full()).key("page-problem");
    col().key("file-message").w_full().padding(EDGE).child(line)
}

#[cfg(target_os = "macos")]
fn body(id: Target, live: &Live, size: [f32; 2], p: &Palette) -> El {
    // Work around Rune's `rune-shell/src/native_view/apple_mask.rs` (`install_shape_layer`): on a newly mounted flipped
    // `ClipView`, `CALayer.contentsAreFlipped` can still be false until AppKit lays out the view, flipping the rounded
    // bottom-corner mask to the top until `clip_frame` changes size and triggers `mask_changed`. Remove this 1 pt height
    // nudge once Rune uses `NSView.isFlipped` or reapplies the mask after layout.
    let short = if live.is_settled { 0.0 } else { 1.0 };
    let host = col()
        .key(id.key("page-host"))
        .absolute(0.0, 0.0)
        .size(size[0], (size[1] - short).max(0.0))
        .native_view_under(&live.slot);
    let loading = (!live.is_settled).then(|| {
        col()
            .key("file-message")
            .absolute(0.0, 0.0)
            .size(size[0], size[1])
            .fill(p.background)
            .padding(EDGE)
            .child(selectable(
                text("Loading file…")
                    .font(TEXT_SM)
                    .color(p.muted_foreground)
                    .wrap()
                    .w_full(),
            ))
    });
    col().w_full().h_full().child(host).children(loading)
}

#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
fn body(id: Target, live: &Live, _size: [f32; 2], p: &Palette) -> El {
    use rune::{WheelEvent, row};
    use vibest_ui::parts::card;
    use vibest_ui::style::{INLINE_GAP, TEXT_XS};

    if !live.is_settled {
        return loading_message(p);
    }
    let snap = live.page.stand_in();
    let heading = snap.title.as_deref().unwrap_or(snap.path.as_str()).to_owned();
    let status = if snap.reloads > 0 {
        format!("Loaded · reloaded {}", snap.reloads)
    } else {
        "Loaded".into()
    };
    let files = format!("Files: {}", snap.files.join(", "));
    let scroll = format!("Scroll: {}, {}", snap.scroll[0] as i32, snap.scroll[1] as i32);
    let status_el = selectable(text(status).font(TEXT_XS).color(p.muted_foreground).wrap().w_full());
    let status_el = if snap.reloads > 0 {
        status_el.key(format!("page-reloaded-{}", snap.reloads))
    } else {
        status_el
    };
    let links = snap.links.into_iter().enumerate().map(|(i, (label, href))| {
        row()
            .key(format!("page-link-{i}"))
            .role("link")
            .label(label.clone())
            .focusable(true)
            .on_press(move |app: &mut App| {
                if let Some(live) = app[&WEB].live.get(&id) {
                    live.page.click_link(&href);
                }
            })
            .child(text(label).font(TEXT_XS).color(p.foreground))
    });
    let box_el = card(p)
        .key("page-standin")
        .role("region")
        .label("Live page stand-in")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_w(0.0)
        .min_h(0.0)
        .gap(INLINE_GAP)
        .on_wheel(move |app: &mut App, event: WheelEvent, _| {
            if let Some(live) = app[&WEB].live.get(&id) {
                live.page.scroll_by(-event.dx, -event.dy);
            }
            true
        })
        .child(
            selectable(text(heading).font(TEXT_SM).color(p.foreground).wrap().w_full())
                .key(format!("page-path-{}", snap.path)),
        )
        .child(status_el)
        .child(selectable(
            text(files).font(TEXT_XS).color(p.muted_foreground).wrap().w_full(),
        ))
        .child(selectable(
            text(scroll).font(TEXT_XS).color(p.muted_foreground).wrap().w_full(),
        ))
        .children(links);
    col().w_full().h_full().padding(EDGE).child(box_el)
}

#[cfg(all(not(target_os = "macos"), not(feature = "tooling")))]
fn body(_id: Target, _live: &Live, _size: [f32; 2], _p: &Palette) -> El {
    col()
}
