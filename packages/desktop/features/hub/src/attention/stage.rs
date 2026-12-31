//! The stage while a link or issue is open in place: the viewer filling the area below the agent line, the 56x40
//! thumbnail switcher for two or more links, and the floating question card over its foot (folded to one line or
//! unfolded up to four fifths of the area).

use rune::{Color, Cx, El, ScrollSpec, SurfaceFit, col, el, icon, row, text};
use rune_kit::{Kit, popover};
use vibest_client::prose_files::{FoundFile, PROSE_FILES, scope_attention};
use vibest_client::store::{AskKey, STORE};
use vibest_kernel::App;
use vibest_state::attention_links::{AttentionLink, AttentionLinkKind, same_attention_link};
use vibest_state::focus::Waiting;
use vibest_state::markdown_files::ImageFile;
use vibest_ui::icons;
use vibest_ui::parts::unread_tone;
use vibest_ui::prose::{readable, selectable};
use vibest_ui::style::{
    BORDER_FOCUS, BORDER_LINE, RADIUS_2XL, RADIUS_MD, RADIUS_XL, SIZE_ICON, SIZE_ICON_SM, SIZE_TILE_SM, SPACING_1,
    SPACING_1_5, SPACING_2, SPACING_4, TEXT_SM, TEXT_SM_MEDIUM, TEXT_XS,
};
use vibest_ui::theme::Palette;
use vibest_ui::tile;

use super::ATTENTION;
use super::comments;
use super::links::{display_name, first_words, in_place_links, kind_icon};
use super::list::row_info;
use super::question;
use super::state::{OpenTarget, OpenThing, Place, context_of, resolve_issue_ref, waiting_key};

const CARD_MAX_W: f32 = 640.0;
const HANDLE_H: f32 = 44.0;
const THUMB_W: f32 = 56.0;
const THUMB_H: f32 = 40.0;
const THUMB_INNER_W: f32 = 52.0;
const THUMB_INNER_H: f32 = 36.0;
/// Switcher stands 8px above the folded card (16 bottom + 44 handle + 8 gap = 68).
const SWITCH_BOTTOM: f32 = 68.0;
/// Bottom scroll padding so the end of the open thing scrolls clear of the floating card (and switcher when shown).
const INSET_CARD: f32 = 76.0;
const INSET_WITH_SWITCH: f32 = 136.0;
/// Minimum vertical room above the floating card before flipping the comment list below the count button.
const MIN_POPOVER_ABOVE: f32 = 104.0;
const NO_GITHUB: &str =
    "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests.";

pub(crate) fn stage_view(
    app: &App,
    cx: &mut Cx<App>,
    place: &Place,
    waiting: &Waiting,
    open: &OpenThing,
    k: &Kit,
) -> El {
    let p = k.ext::<Palette>();
    let key = waiting_key(waiting);
    let [stage_w, stage_h] = cx.layout_size("attention-stage").unwrap_or([640.0, 520.0]);
    let links = in_place_links(app, waiting);
    let among = links.len() >= 2
        && open
            .among_link
            .as_ref()
            .is_some_and(|active| links.iter().any(|link| same_attention_link(active, link)));
    let bottom_inset = if among { INSET_WITH_SWITCH } else { INSET_CARD };

    let seen = col()
        .key("attention-seen")
        .role("region")
        .label(open.target.name())
        .w_full()
        .h_full()
        .min_h(0.0)
        .fill(p.background)
        .child(open_content(app, cx, waiting, &key, &open.target, bottom_inset, &p));

    let comments_open = app[&ATTENTION]
        .scopes
        .get(place)
        .is_some_and(|scope| scope.comments_list_open);
    let switcher = (among && !open.unfolded && !comments_open).then(|| {
        thumbnail_strip(
            app,
            place,
            waiting,
            &key,
            &links,
            open.among_link.as_ref(),
            stage_w,
            k,
            &p,
        )
    });

    let card_w = (stage_w - 2.0 * SPACING_4).clamp(160.0, CARD_MAX_W);
    let card_h = cx.layout_size("attention-card").map_or(HANDLE_H, |[_, h]| h);
    let card_top = (stage_h - SPACING_4 - card_h).max(0.0);
    let room_above = card_top - SPACING_4 - SPACING_2;
    let room_below = card_h - HANDLE_H - SPACING_2;
    let opens_above = !open.unfolded || room_above >= MIN_POPOVER_ABOVE || room_above >= room_below;
    let comments_pop = comments_open
        .then(|| {
            let room = if opens_above { room_above } else { room_below };
            let max_h = room.min(stage_h * 0.5).max(80.0);
            comments::list_popover(app, place, &key, card_w, max_h, k, &p)
        })
        .flatten()
        .map(|list| {
            let inner = row().w(card_w).justify_end().child(list);
            let dock = row()
                .key("attention-comments-dock")
                .w_full()
                .justify_center()
                .paint_order(4)
                .child(inner);
            if opens_above {
                dock.pin(Some(0.0), None, Some(0.0), Some(SPACING_4 + card_h + SPACING_2))
            } else {
                let top = card_top + HANDLE_H + SPACING_1;
                dock.pin(Some(0.0), Some(top), Some(0.0), None)
            }
        });

    let card = floating_card(
        app,
        cx,
        place,
        waiting,
        &key,
        open.unfolded,
        comments_open,
        opens_above,
        card_w,
        stage_h,
        k,
        &p,
    );

    el().key("attention-stage")
        .w_full()
        .grow(1.0)
        .shrink()
        .min_h(0.0)
        .clip_soft(0.0)
        .child(seen)
        .children(switcher)
        .child(card)
        .children(comments_pop)
}

fn open_content(
    app: &App,
    cx: &mut Cx<App>,
    waiting: &Waiting,
    ask: &AskKey,
    target: &OpenTarget,
    bottom_inset: f32,
    p: &Palette,
) -> El {
    let Some(viewers) = app[&ATTENTION].viewers else {
        return col();
    };
    let store = &app[&STORE];
    let (env_id, proj_id, _) = context_of(waiting);
    let away_tone = || {
        let on = waiting
            .group()
            .members
            .iter()
            .find(|m| m.place.environment_id == env_id && m.project.id() == proj_id)
            .and_then(|m| m.place.machine.as_deref());
        unread_tone(store.is_away(on), p)
    };

    match target {
        OpenTarget::Issue(at) => (viewers.view_issue)(app, cx, at, bottom_inset),
        OpenTarget::File(_) | OpenTarget::Web(_) => (viewers.view_file)(app, cx, bottom_inset),
        OpenTarget::Link(link) => match link.kind {
            AttentionLinkKind::Page | AttentionLinkKind::Picture | AttentionLinkKind::Document => {
                let lookup = app[&ATTENTION]
                    .file_lookup
                    .as_ref()
                    .filter(|lookup| lookup.key.0 == *ask && lookup.key.1 == link.target);
                match lookup.and_then(|lookup| lookup.result.as_ref()) {
                    Some(FoundFile::Ready(..)) => (viewers.view_file)(app, cx, bottom_inset),
                    Some(FoundFile::Missing(why) | FoundFile::Folder { why, .. }) => {
                        stage_message(why, p.muted_foreground)
                    }
                    Some(FoundFile::Unavailable(why)) => stage_message(why, away_tone()),
                    None => stage_message("Loading file…", p.muted_foreground),
                }
            }
            AttentionLinkKind::Pull => match store.github_for(waiting.group(), env_id, proj_id) {
                Ok(Some(_)) => (viewers.view_pull)(app, cx, bottom_inset),
                Ok(None) => stage_message(NO_GITHUB, p.muted_foreground),
                Err(why) => stage_message(&why, away_tone()),
            },
            AttentionLinkKind::Issue => match resolve_issue_ref(store, env_id, proj_id, link) {
                Some(at) => (viewers.view_issue)(app, cx, &at, bottom_inset),
                None => stage_message(&format!("Cannot find {}.", link.name), p.muted_foreground),
            },
            AttentionLinkKind::Web => (viewers.view_file)(app, cx, bottom_inset),
        },
    }
}

fn stage_message(words: &str, tone: Color) -> El {
    col()
        .key("attention-stage-message")
        .w_full()
        .padding(SPACING_4)
        .child(selectable(text(words).font(TEXT_SM).color(tone).wrap().w_full()))
}

#[allow(clippy::too_many_arguments)]
fn thumbnail_strip(
    app: &App,
    place: &Place,
    waiting: &Waiting,
    ask: &AskKey,
    links: &[AttentionLink],
    active: Option<&AttentionLink>,
    stage_w: f32,
    k: &Kit,
    p: &Palette,
) -> El {
    let store = &app[&STORE];
    let (env_id, proj_id, session) = context_of(waiting);
    let scope = scope_attention(store, env_id, proj_id, session);
    let rev = format!("att-thumb:{}:{}", ask.0, ask.1);

    let thumbs: Vec<El> = links
        .iter()
        .enumerate()
        .map(|(idx, link)| {
            let is_open = active.is_some_and(|open| same_attention_link(open, link));
            let label = display_name(app, link);
            let inner = if link.kind == AttentionLinkKind::Picture {
                picture_thumb(app, &scope, &rev, &link.target, is_open, p)
            } else {
                let ink = if is_open { p.foreground } else { p.muted_foreground };
                row()
                    .w_full()
                    .h_full()
                    .center()
                    .child(icon(kind_icon(link.kind), SIZE_ICON).color(ink))
            };
            let place = place.clone();
            let ask = ask.clone();
            let clicked = link.clone();
            let (border_w, border_c) = if is_open {
                (BORDER_FOCUS, p.foreground)
            } else {
                (BORDER_LINE, p.border)
            };
            let inner = inner.group_opacity(if is_open { 1.0 } else { 0.5 }, 1.0);
            row()
                .key(format!("attention-thumb-{idx}"))
                .role("button")
                .label(label.clone())
                .help(label)
                .size(THUMB_W, THUMB_H)
                .center()
                .radius(RADIUS_MD)
                .border(border_w, border_c)
                .fill(p.card)
                .clip_rounded(RADIUS_MD)
                .hover_group()
                .focusable(true)
                .focus_selected(is_open)
                .a11y_selected(is_open)
                .on_press(move |app: &mut App| {
                    super::open_target(app, &place, &ask, OpenTarget::Link(clicked.clone()), None)
                })
                .child(inner)
        })
        .collect();

    let strip = popover::raised(
        k,
        row()
            .flex_wrap()
            .justify_center()
            .gap(SPACING_2)
            .padding(SPACING_1_5)
            .max_w((stage_w - 2.0 * SPACING_4).max(80.0))
            .children(thumbs),
        RADIUS_XL,
    )
    .key("attention-switch")
    .role("group")
    .label("Things to look at")
    .hit();

    row()
        .key("attention-switch-dock")
        .w_full()
        .justify_center()
        .pin(Some(0.0), None, Some(0.0), Some(SWITCH_BOTTOM))
        .paint_order(1)
        .child(strip)
}

fn picture_thumb(
    app: &App,
    scope: &vibest_state::markdown_files::Scope,
    rev: &str,
    target: &str,
    is_open: bool,
    p: &Palette,
) -> El {
    let fallback = || {
        let ink = if is_open { p.foreground } else { p.muted_foreground };
        row()
            .w_full()
            .h_full()
            .center()
            .child(icon(&icons::IMAGE, SIZE_ICON).color(ink))
    };
    let ImageFile::Ready { id, bytes, .. } = app[&PROSE_FILES].lookup_image(&app[&STORE], scope, rev, target) else {
        return fallback();
    };
    let image = {
        let mut cache = app[&ATTENTION].thumbnails.borrow_mut();
        if let Some(existing) = cache.get(&id) {
            Some(existing.clone())
        } else if let Some(decoded) = tile::picture(app, bytes) {
            if cache.len() >= 32 {
                cache.clear();
            }
            cache.insert(id, decoded.clone());
            Some(decoded)
        } else {
            None
        }
    };
    let Some(image) = image.filter(|img| img.is_ready() && img.error().is_none()) else {
        return fallback();
    };
    row().w_full().h_full().center().child(
        el().size(THUMB_INNER_W, THUMB_INNER_H)
            .pixels_fit(image.pixels(), SurfaceFit::Fit),
    )
}

#[allow(clippy::too_many_arguments)]
fn floating_card(
    app: &App,
    cx: &Cx<App>,
    place: &Place,
    waiting: &Waiting,
    ask: &AskKey,
    unfolded: bool,
    comments_open: bool,
    opens_above: bool,
    card_w: f32,
    stage_h: f32,
    k: &Kit,
    p: &Palette,
) -> El {
    let info = row_info(app, waiting);
    let drafted = app[&ATTENTION].is_text_drafted(ask);
    let kept_comments = comments::count(app, ask);
    let preview = first_words(app, waiting);
    let handle_text = match unfolded {
        true => text(info.asker_name()).font(TEXT_SM_MEDIUM),
        false => text(if preview.is_empty() { info.title() } else { &preview }).font(TEXT_SM),
    };
    let chevron = if unfolded {
        &icons::CHEVRON_DOWN
    } else {
        &icons::CHEVRON_UP
    };
    let fold_left = place.clone();
    let handle_label = if unfolded {
        format!("Fold {}", info.asker_name())
    } else if preview.is_empty() {
        info.title().to_owned()
    } else {
        preview
    };
    let comments_btn = comments::pill_button(place, kept_comments, comments_open, opens_above, p);
    let handle = match comments_btn {
        None => row()
            .key("attention-card-handle")
            .role("button")
            .label(handle_label)
            .w_full()
            .h(HANDLE_H)
            .px(SPACING_4)
            .gap(SPACING_2)
            .center_y()
            .hover_group()
            .focusable(true)
            .expanded(unfolded)
            .child(info.lead(SIZE_TILE_SM, k))
            .child(handle_text.color(p.foreground).truncate().grow(1.0).shrink().min_w(0.0))
            .children(drafted.then(|| text("Draft").font(TEXT_XS).color(p.muted_foreground)))
            .child(
                icon(chevron, SIZE_ICON_SM)
                    .color(p.muted_foreground)
                    .group_color(p.foreground),
            )
            .on_press(move |app: &mut App| super::toggle_card(app, &fold_left)),
        Some(btn) => {
            let fold_right = place.clone();
            let toggle_label = if unfolded { "Fold question" } else { "Unfold question" };
            let lead_trigger = row()
                .key("attention-card-handle")
                .role("button")
                .label(handle_label)
                .grow(1.0)
                .shrink()
                .min_w(0.0)
                .h_full()
                .gap(SPACING_2)
                .center_y()
                .focusable(true)
                .expanded(unfolded)
                .child(info.lead(SIZE_TILE_SM, k))
                .child(handle_text.color(p.foreground).truncate().grow(1.0).shrink().min_w(0.0))
                .on_press(move |app: &mut App| super::toggle_card(app, &fold_left));
            let tail_trigger = row()
                .key("attention-card-toggle")
                .role("button")
                .label(toggle_label)
                .h_full()
                .gap(SPACING_2)
                .center_y()
                .hover_group()
                .focusable(true)
                .expanded(unfolded)
                .children(drafted.then(|| text("Draft").font(TEXT_XS).color(p.muted_foreground)))
                .child(
                    icon(chevron, SIZE_ICON_SM)
                        .color(p.muted_foreground)
                        .group_color(p.foreground),
                )
                .on_press(move |app: &mut App| super::toggle_card(app, &fold_right));
            row()
                .w_full()
                .h(HANDLE_H)
                .px(SPACING_4)
                .gap(SPACING_2)
                .center_y()
                .child(lead_trigger)
                .child(btn)
                .child(tail_trigger)
        }
    };

    let card_max_h = (stage_h * 0.8).max(HANDLE_H);
    let body = unfolded.then(|| {
        let body_max_h = (card_max_h - HANDLE_H).max(80.0);
        let content = readable(
            col()
                .w_full()
                .pt(SPACING_1)
                .px(SPACING_4)
                .pb(SPACING_4)
                .child(question::body_view(app, cx, place, waiting, k)),
        );
        let card_owner = format!("attention-card:{}", ask.0);
        let card_key = format!("attention-card-body-{}", ask.1);
        let scroll = content
            .role("region")
            .label("Question")
            .w_full()
            .max_h(body_max_h)
            .scroll(ScrollSpec { stick_bottom: false });
        k.scroll_bar(vibest_ui::reading::remember(scroll, card_owner.as_str(), &card_key))
    });

    let inner = col()
        .w_full()
        .max_h(card_max_h)
        .clip_rounded(RADIUS_2XL)
        .child(handle)
        .children(body);
    let card = popover::raised(k, col().w(card_w).max_h(card_max_h).child(inner), RADIUS_2XL)
        .key("attention-card")
        .hit();

    row()
        .key("attention-card-dock")
        .w_full()
        .justify_center()
        .pin(Some(0.0), None, Some(0.0), Some(SPACING_4))
        .paint_order(2)
        .child(card)
}
