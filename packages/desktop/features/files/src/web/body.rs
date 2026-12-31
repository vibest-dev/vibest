//! The live page itself: the native web view, or the stand-in that tests and plays draw where there is none.

#[cfg(any(target_os = "macos", feature = "tooling"))]
use rune::text;
use rune::{El, col};
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
use vibest_kernel::App;
#[cfg(any(target_os = "macos", feature = "tooling"))]
use vibest_ui::prose::selectable;
#[cfg(any(target_os = "macos", feature = "tooling"))]
use vibest_ui::style::{EDGE, TEXT_SM};
use vibest_ui::theme::Palette;

#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
use super::WEB;
use super::page::Live;
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
use super::page::loading_message;
#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
use super::remote;
use crate::preview::Target;

#[cfg(target_os = "macos")]
pub(super) fn body(id: Target, live: &Live, size: [f32; 2], held: bool, p: &Palette) -> El {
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
    // Under the picture from before, the page stays still and out of reach.
    let host = if live.pointing || held { host.inert() } else { host };
    let loading = (!live.is_settled).then(|| {
        let words = if live.is_web() {
            "Loading page…"
        } else {
            "Loading file…"
        };
        col()
            .key("file-message")
            .absolute(0.0, 0.0)
            .size(size[0], size[1])
            .fill(p.background)
            .padding(EDGE)
            .child(selectable(
                text(words).font(TEXT_SM).color(p.muted_foreground).wrap().w_full(),
            ))
    });
    col().w_full().h_full().child(host).children(loading)
}

#[cfg(all(not(target_os = "macos"), feature = "tooling"))]
pub(super) fn body(id: Target, live: &Live, _size: [f32; 2], held: bool, p: &Palette) -> El {
    use rune::{WheelEvent, row};
    use vibest_ui::parts::card;
    use vibest_ui::style::{INLINE_GAP, TEXT_XS};

    if live.is_web() {
        return remote::stand_in_body(id, live, p);
    }
    if !live.is_settled {
        return loading_message(false, p);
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
    let files_el = selectable(text(files).font(TEXT_XS).color(p.muted_foreground).wrap().w_full());
    let files_el = if snap.pictures > 0 {
        files_el.key(format!("page-pictured-{}", snap.pictures))
    } else {
        files_el
    };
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
        .child(files_el)
        .child(selectable(
            text(scroll).font(TEXT_XS).color(p.muted_foreground).wrap().w_full(),
        ))
        .children(links);
    let box_el = if held { box_el.inert() } else { box_el };
    col().w_full().h_full().padding(EDGE).child(box_el)
}

#[cfg(all(not(target_os = "macos"), not(feature = "tooling")))]
pub(super) fn body(_id: Target, _live: &Live, _size: [f32; 2], _held: bool, _p: &Palette) -> El {
    col()
}
