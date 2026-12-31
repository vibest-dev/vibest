//! Interactive numbered marking overlay for live HTML pages: clicking a part or drawing a box, arrow, or pen stroke.
//!
//! Draws the marking frame, active and kept element outlines (gliding in `FAST`), drawn shapes (`Box`, `Arrow`, `Pen`)
//! with live drag previews, human-readable element name tags, corner number badges (popping in with `MEDIUM`/`POP` and
//! offsetting collisions side by side), and badge hover tooltips in Rune using DESIGN.md tokens, and composites outline
//! or drawn shape + badge into PNG snapshots.

mod bar;
mod draft;
#[cfg(test)]
mod draw_tests;
mod field;
mod geometry;
mod paint;
mod png;
pub(crate) mod story;
mod stroke;
#[cfg(test)]
mod tests;

use std::sync::Arc;

use rune::{Color, Cursor, Cx, Drag, El, Key, KeyEvent, Mods, PointerEvent, Transition, Tx, WheelEvent, el};
use rune_kit::Kit;
use vibest_kernel::App;

pub use self::bar::{
    BarActions, BarState, BarView, ListItem, comment_button, comment_button_compact, floating_bar, preview_button,
};
pub(crate) use self::draft::DRAFTS;
use self::draft::handle_drag;
pub use self::draft::{active_preview, clear_draft, is_drawing};
pub use self::field::{
    FIELD_MIN_HEIGHT, FIELD_OPEN_HEIGHT, FieldActions, FieldAgent, FieldMode, FieldView, field, field_host, field_width,
};
pub use self::geometry::{
    BAR_CLEARANCE, BeforeOverlay, FlashOverlay, HoverTarget, Mark, MarkShape, MarkStage, PenSample, Placement, StepKey,
    Tool, badge_rect_at, badge_rect_for_mark, bottom_clearance, field_place, is_visible, outline_rect, tag_place,
};
pub(crate) use self::geometry::{normalize_rect, rects_intersect, rects_match};
use self::paint::{
    paint_badge, paint_badge_tip, paint_before, paint_flash, paint_frame, paint_outline, paint_shape, paint_tag,
};
pub use self::png::{draw_into_png, draw_into_viewport_png};
pub use self::stroke::{build_outline, outline_bounds};
use crate::motion::{FAST, glide};
use crate::theme::Palette;

pub(crate) type PickFn = Arc<dyn Fn(&mut App, [f32; 2], &mut Tx)>;
pub(crate) type DrawFn = Arc<dyn Fn(&mut App, MarkShape, &mut Tx)>;
pub(crate) type PressFn = Arc<dyn Fn(&mut App, usize, &mut Tx)>;
pub(crate) type BadgeHoverFn = Arc<dyn Fn(&mut App, usize, bool, &mut Tx)>;
pub(crate) type VoidFn = Arc<dyn Fn(&mut App, &mut Tx)>;
pub(crate) type HoverFn = Arc<dyn Fn(&mut App, Option<[f32; 2]>, &mut Tx)>;
type WheelFn = Arc<dyn Fn(&mut App, WheelEvent, &mut Tx) -> bool>;
type StepFn = Arc<dyn Fn(&mut App, StepKey, &mut Tx)>;

/// Overlay element rendering the marking frame, part outlines, drawn shapes, live drag preview, name tag, corner
/// number badges, and badge hover tooltip.
pub struct Layer<'a> {
    key: &'a str,
    draft_key: &'a str,
    marks: &'a [Mark],
    placement: Placement,
    active: bool,
    tool: Tool,
    preview: Option<MarkShape>,
    round_bottom_right: bool,
    bottom_inset: f32,
    hover: Option<&'a HoverTarget>,
    hovered_badge: Option<usize>,
    before: Option<&'a BeforeOverlay>,
    flashes: &'a [FlashOverlay],
    /// Optional open comment whose element is gone (shown with its tag above the centred field).
    gone_open: Option<(usize, String, [f32; 2])>,
    on_pick: Option<PickFn>,
    on_draw: Option<DrawFn>,
    on_press: Option<PressFn>,
    on_badge_hover: Option<BadgeHoverFn>,
    on_widen: Option<VoidFn>,
    on_remove: Option<VoidFn>,
    on_escape: Option<VoidFn>,
    on_hover: Option<HoverFn>,
    on_wheel: Option<WheelFn>,
    on_step: Option<StepFn>,
}

impl<'a> Layer<'a> {
    pub fn new(key: &'a str, marks: &'a [Mark], placement: Placement) -> Self {
        Self {
            key,
            draft_key: key,
            marks,
            placement,
            active: false,
            tool: Tool::Point,
            preview: None,
            round_bottom_right: true,
            bottom_inset: 0.0,
            hover: None,
            hovered_badge: None,
            before: None,
            flashes: &[],
            gone_open: None,
            on_pick: None,
            on_draw: None,
            on_press: None,
            on_badge_hover: None,
            on_widen: None,
            on_remove: None,
            on_escape: None,
            on_hover: None,
            on_wheel: None,
            on_step: None,
        }
    }

    /// Key under which an unfinished drag draft is stored (defaults to `key`; set per file when several pages share
    /// one layer key).
    pub fn draft_key(mut self, draft_key: &'a str) -> Self {
        self.draft_key = draft_key;
        self
    }

    /// Enables marking mode: draws the blue frame round the page and captures pointer clicks and drags.
    pub fn active(mut self, active: bool) -> Self {
        self.active = active;
        self
    }

    /// Active marking tool (`Point` clicks or drags a box; `Arrow` and `Pen` draw with a crosshair cursor).
    pub fn tool(mut self, tool: Tool) -> Self {
        self.tool = tool;
        self
    }

    /// Live preview shape while a drag is in progress (`active_preview(app, key)`).
    pub fn preview(mut self, preview: Option<MarkShape>) -> Self {
        self.preview = preview;
        self
    }

    /// Whether the marking frame rounds its bottom-right corner (`false` when a list stands beside the page).
    pub fn round_bottom_right(mut self, round: bool) -> Self {
        self.round_bottom_right = round;
        self
    }

    /// Extra bottom clearance for floating chrome below badge hover tooltips (such as Attention's floating card).
    pub fn bottom_inset(mut self, bottom_inset: f32) -> Self {
        self.bottom_inset = bottom_inset.max(0.0);
        self
    }

    /// Hovered or keyboard-focused part while marking (drawn with an active gliding outline and name tag).
    pub fn hover(mut self, hover: Option<&'a HoverTarget>) -> Self {
        self.hover = hover;
        self
    }

    /// Number (or `Mark::id`) of the badge currently hovered or focused (activates its outline and shows its tooltip).
    pub fn hovered_badge(mut self, target_id: Option<usize>) -> Self {
        self.hovered_badge = target_id;
        self
    }

    /// Optional saved "Before" snapshot laid over the page beneath outlines, badges, and bar.
    pub fn before(mut self, before: Option<&'a BeforeOverlay>) -> Self {
        self.before = before;
        self
    }

    /// Brief green flash highlights drawn over changed or revealed parts.
    pub fn flashes(mut self, flashes: &'a [FlashOverlay]) -> Self {
        self.flashes = flashes;
        self
    }

    /// Tag metadata `(number, label, card_top_left)` when an open comment's part is gone after a page reload.
    pub fn gone_open(mut self, info: Option<(usize, String, [f32; 2])>) -> Self {
        self.gone_open = info;
        self
    }

    /// Called with the starting point of a click/press in page coordinates ("a press that moves counts where it began").
    pub fn on_pick(mut self, f: impl Fn(&mut App, [f32; 2], &mut Tx) + 'static) -> Self {
        self.on_pick = Some(Arc::new(f));
        self
    }

    /// Called when a drag completes a `Box`, `Arrow`, or `Pen` mark in page coordinates.
    pub fn on_draw(mut self, f: impl Fn(&mut App, MarkShape, &mut Tx) + 'static) -> Self {
        self.on_draw = Some(Arc::new(f));
        self
    }

    /// Called when a kept number badge is clicked.
    pub fn on_press(mut self, f: impl Fn(&mut App, usize, &mut Tx) + 'static) -> Self {
        self.on_press = Some(Arc::new(f));
        self
    }

    /// Called when a badge gains/loses hover or keyboard focus.
    pub fn on_badge_hover(mut self, f: impl Fn(&mut App, usize, bool, &mut Tx) + 'static) -> Self {
        self.on_badge_hover = Some(Arc::new(f));
        self
    }

    /// Called when `"The part around it"` (`↑`) on the open tag is pressed.
    pub fn on_widen(mut self, f: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.on_widen = Some(Arc::new(f));
        self
    }

    /// Called when `"Remove"` (`×`) on the open tag is pressed.
    pub fn on_remove(mut self, f: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.on_remove = Some(Arc::new(f));
        self
    }

    /// Called when Escape is pressed on the marking layer.
    pub fn on_escape(mut self, f: impl Fn(&mut App, &mut Tx) + 'static) -> Self {
        self.on_escape = Some(Arc::new(f));
        self
    }

    /// Called while marking is active with the pointer position in page coordinates, or `None` on leave.
    pub fn on_hover(mut self, f: impl Fn(&mut App, Option<[f32; 2]>, &mut Tx) + 'static) -> Self {
        self.on_hover = Some(Arc::new(f));
        self
    }

    /// Called while marking is active on wheel/trackpad scroll over the layer.
    pub fn on_wheel(mut self, f: impl Fn(&mut App, WheelEvent, &mut Tx) -> bool + 'static) -> Self {
        self.on_wheel = Some(Arc::new(f));
        self
    }

    /// Called when arrow keys or Enter step through parts on the marking layer without a mouse.
    pub fn on_step(mut self, f: impl Fn(&mut App, StepKey, &mut Tx) + 'static) -> Self {
        self.on_step = Some(Arc::new(f));
        self
    }

    pub fn build(self, cx: &Cx<App>, k: &Kit) -> El {
        if !self.placement.is_valid() {
            return el().key(self.key);
        }
        let p = k.ext::<Palette>();
        let [vw, vh] = self.placement.viewport;
        let mut root = el()
            .key(self.key)
            .absolute(0.0, 0.0)
            .size(vw, vh)
            .clip_soft(0.0)
            .occludes(false)
            .child_exit(Transition::none())
            .child(
                // Programmatic focus target when marking is off (after Send or Esc), keeping keyboard focus on the
                // layer instead of the native page without intercepting pointer clicks or entering the Tab ring.
                el().key(format!("{}-rest", self.key))
                    .absolute(0.0, 0.0)
                    .size(1.0, 1.0)
                    .focusable(true)
                    .tab_index(-1)
                    .focus_ring(0.0, 0.0, Color::TRANSPARENT)
                    .occludes(false)
                    .transition(Transition::none()),
            );
        if let Some(on_escape) = self.on_escape.clone() {
            root = root.on_escape(move |app: &mut App, tx: &mut Tx| on_escape(app, tx));
        }

        if let Some(before) = self.before
            && let Some(before_el) = paint_before(self.key, before)
        {
            root = root.child(before_el);
        }

        if self.active {
            root = root.child(paint_frame(self.key, [vw, vh], self.round_bottom_right, &p));
        }

        let is_drawing = self.preview.is_some();

        // Kept, working, answered (on hover), and open outlines / drawn shapes beneath the capture surface.
        let mut open_mark: Option<&Mark> = None;
        for mark in self.marks {
            if mark.is_open {
                open_mark = Some(mark);
                if mark.is_gone {
                    continue;
                }
                let shape_el = match mark.shape {
                    MarkShape::Point => paint_outline(mark.rect, self.placement, true, true, &p, k.dark),
                    _ => paint_shape(&mark.shape, self.placement, true, false, &p, k.dark),
                };
                if let Some(outline) = shape_el {
                    root = root.child(outline.key(format!("{}-open-outline", self.key)));
                }
            } else if !mark.is_gone
                && rects_intersect(self.placement.rect_to_view(mark.anchor_rect()), [0.0, 0.0, vw, vh])
            {
                let active = self.hovered_badge == Some(mark.target_id());
                if matches!(mark.stage, MarkStage::Answered { .. }) && !active {
                    continue;
                }
                let quiet_ink = matches!(mark.stage, MarkStage::Waiting | MarkStage::Working);
                let shape_el = match mark.shape {
                    MarkShape::Point => paint_outline(mark.rect, self.placement, active, false, &p, k.dark),
                    _ => paint_shape(&mark.shape, self.placement, active, quiet_ink, &p, k.dark),
                };
                let outline_key = match &mark.key_id {
                    Some(id) => format!("{}-outline-{id}", self.key),
                    None => format!("{}-outline-{}", self.key, mark.number),
                };
                if let Some(outline) = shape_el {
                    root = root.child(outline.key(outline_key).transition(Transition::none()));
                }
            }
        }

        // Brief green flashes on changed or revealed parts.
        for flash in self.flashes {
            if let Some(flash_el) = paint_flash(flash, self.placement, &p, k.dark) {
                root = root.child(flash_el);
            }
        }

        // Live preview shape while actively dragging a box, arrow, or pen stroke.
        if let Some(preview) = &self.preview
            && let Some(shape_el) = paint_shape(preview, self.placement, true, false, &p, k.dark)
        {
            root = root.child(
                shape_el
                    .key(format!("{}-draft", self.key))
                    .transition(Transition::none()),
            );
        }

        // Hover outline glides from part to part in FAST while marking and no field or drag is active.
        let hover_on_kept = self.hover.is_some_and(|hover| {
            self.marks.iter().any(|mark| {
                !mark.is_open && matches!(mark.shape, MarkShape::Point) && rects_match(mark.rect, hover.rect)
            })
        });
        if self.active
            && !is_drawing
            && open_mark.is_none()
            && self.gone_open.is_none()
            && let Some(hover) = self.hover
            && let Some(outline) = paint_outline(hover.rect, self.placement, true, true, &p, k.dark)
        {
            root = root.child(
                outline
                    .key(format!("{}-hover", self.key))
                    .transition(Transition::opacity())
                    .transition_motion(glide(FAST), glide(FAST)),
            );
        }

        if self.active {
            root = root.child(self.capture_surface(is_drawing));
        }

        // Name tag: open mark (with number, optional widen for clicks, remove), gone open mark, or hover target.
        if let Some(mark) = open_mark {
            if let Some(tag) = paint_tag(
                self.key,
                mark.tag_anchor(),
                self.placement,
                &mark.name,
                Some(mark.number),
                matches!(mark.shape, MarkShape::Point) && mark.can_widen,
                self.on_widen.clone(),
                self.on_remove.clone(),
                &p,
            ) {
                root = root.child(tag);
            }
        } else if let Some((number, name, [cx, cy])) = &self.gone_open {
            let anchor = [
                cx / self.placement.scale + self.placement.offset[0],
                cy / self.placement.scale + self.placement.offset[1],
                0.0,
                0.0,
            ];
            if let Some(tag) = paint_tag(
                self.key,
                anchor,
                self.placement,
                name,
                Some(*number),
                false,
                None,
                self.on_remove.clone(),
                &p,
            ) {
                root = root.child(tag);
            }
        } else if self.active
            && !is_drawing
            && !hover_on_kept
            && let Some(hover) = self.hover
            && let Some(tag) = paint_tag(
                self.key,
                outline_rect(hover.rect),
                self.placement,
                &hover.name,
                None,
                false,
                None,
                None,
                &p,
            )
        {
            root = root.child(tag);
        }

        // Corner badges (hidden while their field is open), with collision offset and hover tooltip.
        let mut occupied = Vec::new();
        let mut tip_target: Option<(&Mark, [f32; 4])> = None;
        for mark in self.marks {
            if mark.is_open {
                continue;
            }
            if let Some((badge, rect)) = paint_badge(
                mark,
                self.placement,
                &mut occupied,
                &p,
                k.dark,
                true,
                self.key,
                self.on_press.clone(),
                self.on_badge_hover.clone(),
            ) {
                if self.hovered_badge == Some(mark.target_id()) && !mark.text.is_empty() {
                    tip_target = Some((mark, rect));
                }
                root = root.child(badge);
            }
        }

        if let Some((mark, rect)) = tip_target {
            let tip_key = format!("{}-tip", self.key);
            let tip_h = cx.layout_size(&tip_key).map(|s| s[1]);
            let tip_clear = if self.active {
                bottom_clearance(self.bottom_inset)
            } else {
                self.bottom_inset.max(BAR_CLEARANCE)
            };
            root = root.child(paint_badge_tip(&tip_key, mark, rect, [vw, vh], tip_clear, tip_h, k));
        }

        root
    }

    fn capture_surface(&self, is_drawing: bool) -> El {
        let [vw, vh] = self.placement.viewport;
        let placement = self.placement;
        let draft_key = self.draft_key.to_owned();
        let tool = self.tool;
        let on_pick = self.on_pick.clone();
        let on_draw = self.on_draw.clone();
        let on_hover_drag = self.on_hover.clone();
        let on_escape_drag = self.on_escape.clone();
        let cursor = if is_drawing || tool != Tool::Point {
            Cursor::Crosshair
        } else {
            Cursor::Default
        };

        let mut surface = el()
            .key(format!("{}-capture", self.key))
            .role("region")
            .label("Mark a part of the page")
            .focusable(true)
            .absolute(0.0, 0.0)
            .size(vw, vh)
            .occludes(false)
            .transition(Transition::none())
            .hit()
            .cursor(cursor)
            .on_drag(move |app: &mut App, drag: &mut Drag, tx: &mut Tx| {
                handle_drag(
                    app,
                    &draft_key,
                    tool,
                    placement,
                    drag,
                    on_pick.as_ref(),
                    on_draw.as_ref(),
                    on_hover_drag.as_ref(),
                    on_escape_drag.as_ref(),
                    tx,
                );
            });

        surface = match self.on_wheel.clone() {
            Some(on_wheel) => surface.on_wheel(move |app: &mut App, ev: WheelEvent, tx: &mut Tx| on_wheel(app, ev, tx)),
            None => surface.wheel_passes_below(),
        };

        if let Some(on_step) = self.on_step.clone() {
            surface = surface.on_key(move |app: &mut App, event: &KeyEvent, tx: &mut Tx| {
                if event.mods != Mods::NONE {
                    return false;
                }
                let step = match event.key {
                    Key::Down | Key::Right => StepKey::Next,
                    Key::Left => StepKey::Prev,
                    Key::Up => StepKey::Up,
                    Key::Enter => StepKey::Keep,
                    _ => return false,
                };
                on_step(app, step, tx);
                true
            });
        }

        if let Some(on_hover) = self.on_hover.clone() {
            let on_leave = on_hover.clone();
            let move_key = self.draft_key.to_owned();
            surface = surface
                .on_pointer_move_local(move |app: &mut App, ev: PointerEvent, tx: &mut Tx| {
                    if draft::is_drawing(app, &move_key) {
                        return;
                    }
                    let pt = placement.view_to_page([ev.x.clamp(0.0, vw), ev.y.clamp(0.0, vh)]);
                    on_hover(app, Some(pt), tx);
                })
                .on_hover_change(move |app: &mut App, inside: bool, tx: &mut Tx| {
                    if !inside {
                        on_leave(app, None, tx);
                    }
                });
        }

        surface
    }
}
