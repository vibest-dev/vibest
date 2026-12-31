//! macOS status bar item (`rune::Tray`) and its Rune-drawn panel (`rune::OverlaySpec`).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use rune::{
    AppHandle, ContentSizing, Cx, DesktopPointerKind, DesktopPointerSubscription, DisplayTarget, El, Key, KeyEvent,
    KeyPolicy, KeyboardDispatch, Mods, OverlayHandle, OverlayInput, OverlayLevel, OverlayOptions, OverlayPlacement,
    OverlaySpec, PointerDispatch, ResolvedPlacement, Tray, TrayEvent, TrayIcon, TraySpec, Tx,
};
use rune_kit::{KitCx as _, KitTheme};
use vibest_kernel::App;
use vibest_state::menu_bar::{MenuBarPanel, RowTarget, panel_origin, step_selection, tray_title};
use vibest_ui::look::{Look, kit_theme, or_mono, wear_theme};
use vibest_ui::style::SPACING_1;

use super::{HostEvent, StatusBarHost};
use crate::status_bar::icon;
use crate::status_bar::view::{PANEL_SURFACE_WIDTH, PANEL_WIDTH, SHADOW_BOTTOM, SHADOW_TOP, SHADOW_X, overlay_surface};

const PANEL_GAP: f32 = SPACING_1;
const MIN_PANEL_HEIGHT: f32 = 40.0;
const MAX_PANEL_HEIGHT: f32 = 640.0;
const INITIAL_PANEL_HEIGHT: f32 = 120.0;
const STATUS_ID: &str = "dev.vibest.desktop.status";

pub struct MacStatusBar {
    window: AppHandle<App>,
    tray: Option<Tray>,
    overlay: Option<OverlayHandle<PanelOverlay>>,
    pointer_sub: Option<DesktopPointerSubscription>,
    events: Arc<Mutex<Vec<HostEvent>>>,
    card_rect: Arc<Mutex<Option<[f32; 4]>>>,
    tray_rect_pt: Arc<Mutex<Option<[f32; 4]>>>,
    in_tray_down: Arc<AtomicBool>,
    count: usize,
}

impl MacStatusBar {
    pub fn new(window: AppHandle<App>) -> Self {
        Self {
            window,
            tray: None,
            overlay: None,
            pointer_sub: None,
            events: Arc::new(Mutex::new(Vec::new())),
            card_rect: Arc::new(Mutex::new(None)),
            tray_rect_pt: Arc::new(Mutex::new(None)),
            in_tray_down: Arc::new(AtomicBool::new(false)),
            count: 0,
        }
    }

    fn ensure_tray(&mut self) {
        if self.tray.is_some() {
            return;
        }
        let icon = TrayIcon::rgba(18, 18, icon::rgba(18))
            .with_rgba(36, 36, icon::rgba(36))
            .point_size(icon::POINT_SIZE, icon::POINT_SIZE)
            .template(true);
        let spec = TraySpec::new(STATUS_ID, "Vibest", icon).tooltip("Vibest");
        let events = self.events.clone();
        let window = self.window.clone();
        if let Ok(tray) = Tray::new(spec, move |event| {
            if matches!(event, TrayEvent::Activate { .. }) {
                push_event(&events, &window, HostEvent::ToggleIcon);
            }
        }) {
            apply_count(&tray, self.count);
            self.tray = Some(tray);
        }
    }

    fn install_outside_watch(&mut self) {
        self.pointer_sub = None;
        self.in_tray_down.store(false, Ordering::Release);
        let events = self.events.clone();
        let window = self.window.clone();
        let card_rect = self.card_rect.clone();
        let tray_rect = self.tray_rect_pt.clone();
        let in_tray_down = self.in_tray_down.clone();
        self.pointer_sub = rune::observe_desktop_pointer(move |ev| match ev.kind {
            DesktopPointerKind::Down(_) => {
                let in_card = card_rect
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .is_some_and(|rect| contains(rect, ev.x, ev.y));
                if in_card {
                    in_tray_down.store(false, Ordering::Release);
                    return;
                }
                let in_tray = tray_rect
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .is_some_and(|rect| contains(rect, ev.x, ev.y));
                if in_tray {
                    in_tray_down.store(true, Ordering::Release);
                    return;
                }
                in_tray_down.store(false, Ordering::Release);
                push_event(&events, &window, HostEvent::Closed);
            }
            DesktopPointerKind::Up(_) => {
                in_tray_down.store(false, Ordering::Release);
            }
            DesktopPointerKind::Move => {}
        })
        .ok();
    }
}

impl Drop for MacStatusBar {
    fn drop(&mut self) {
        self.pointer_sub = None;
        if let Some(overlay) = self.overlay.take() {
            overlay.close();
        }
        self.tray = None;
    }
}

impl StatusBarHost for MacStatusBar {
    fn set_visible(&mut self, visible: bool) {
        if visible {
            self.ensure_tray();
        } else {
            self.close_panel();
            self.tray = None;
        }
    }

    fn set_count(&mut self, count: usize) {
        self.count = count;
        if let Some(tray) = &self.tray {
            apply_count(tray, count);
        }
    }

    fn open_panel(&mut self, panel: MenuBarPanel, look: Look) {
        let Some(tray) = self.tray.as_ref() else { return };
        let (icon_pt, screen_pt, display) = tray_geometry(tray);
        *self.tray_rect_pt.lock().unwrap_or_else(|e| e.into_inner()) = Some(icon_pt);
        let (gx, gy) = panel_origin(icon_pt, screen_pt, PANEL_WIDTH, PANEL_GAP, SHADOW_X, SHADOW_TOP);
        *self.card_rect.lock().unwrap_or_else(|e| e.into_inner()) =
            Some([gx + SHADOW_X, gy + SHADOW_TOP, PANEL_WIDTH, INITIAL_PANEL_HEIGHT]);
        let display_origin = (screen_pt[0], screen_pt[1]);
        let placement = OverlayPlacement::Rect {
            x: gx - display_origin.0,
            y: gy - display_origin.1,
            width: PANEL_SURFACE_WIDTH,
            height: INITIAL_PANEL_HEIGHT,
        };

        let overlay = match &self.overlay {
            Some(overlay) => overlay.clone(),
            None => {
                let events = self.events.clone();
                let window = self.window.clone();
                let card_rect = self.card_rect.clone();
                let in_tray_down = self.in_tray_down.clone();
                let init_panel = panel.clone();
                let init_look = look.clone();
                let init_display = display.clone();
                let handle = self.window.overlay(move || {
                    let state = PanelOverlay::new(
                        init_panel,
                        init_look,
                        display_origin,
                        events,
                        window,
                        card_rect,
                        in_tray_down,
                    );
                    let spec = OverlaySpec::new(
                        "menu-bar-panel",
                        (PANEL_SURFACE_WIDTH, INITIAL_PANEL_HEIGHT),
                        overlay_view,
                    )
                    .options(OverlayOptions {
                        placement: Some(placement),
                        display: init_display,
                        level: OverlayLevel::AboveStatus,
                        keys: KeyPolicy::OnDemand,
                        input: OverlayInput::All,
                        ..OverlayOptions::default()
                    })
                    .sizing(ContentSizing::FitHeight)
                    .min_size((PANEL_SURFACE_WIDTH, MIN_PANEL_HEIGHT))
                    .max_size((PANEL_SURFACE_WIDTH, MAX_PANEL_HEIGHT))
                    .keyboard_dispatch(KeyboardDispatch::Immediate)
                    .pointer_dispatch(PointerDispatch::Immediate)
                    .on_key(overlay_on_key)
                    .on_focus(overlay_on_focus)
                    .on_placement(overlay_on_placement);
                    (spec, state)
                });
                self.overlay = Some(handle.clone());
                handle
            }
        };

        overlay.set_display(display);
        overlay.set_placement(Some(placement));
        overlay.update(move |state, tx| {
            state.open(panel, look, display_origin, tx);
        });
        overlay.show();
        overlay.request_keys();
        tray.set_highlighted(true);
        self.install_outside_watch();
    }

    fn update_panel(&mut self, panel: MenuBarPanel, look: Look) {
        let Some(overlay) = &self.overlay else { return };
        overlay.update(move |state, tx| {
            state.sync(panel, look, tx);
        });
    }

    fn close_panel(&mut self) {
        self.pointer_sub = None;
        self.in_tray_down.store(false, Ordering::Release);
        *self.card_rect.lock().unwrap_or_else(|e| e.into_inner()) = None;
        if let Some(overlay) = &self.overlay {
            overlay.update(|state, _| {
                state.had_focus = false;
                state.selected = None;
            });
            overlay.hide();
        }
        if let Some(tray) = &self.tray {
            tray.set_highlighted(false);
        }
    }

    fn bring_to_front(&mut self) {
        self.window.unhide_app();
        self.window.open();
    }

    fn take_events(&mut self) -> Vec<HostEvent> {
        let mut queue = self.events.lock().unwrap_or_else(|e| e.into_inner());
        std::mem::take(&mut *queue)
    }
}

struct PanelOverlay {
    panel: MenuBarPanel,
    selected: Option<usize>,
    had_focus: bool,
    look: Look,
    theme: KitTheme,
    display_origin: (f32, f32),
    events: Arc<Mutex<Vec<HostEvent>>>,
    window: AppHandle<App>,
    card_rect: Arc<Mutex<Option<[f32; 4]>>>,
    in_tray_down: Arc<AtomicBool>,
}

impl PanelOverlay {
    fn new(
        panel: MenuBarPanel,
        look: Look,
        display_origin: (f32, f32),
        events: Arc<Mutex<Vec<HostEvent>>>,
        window: AppHandle<App>,
        card_rect: Arc<Mutex<Option<[f32; 4]>>>,
        in_tray_down: Arc<AtomicBool>,
    ) -> Self {
        let theme = kit_theme(&look);
        Self {
            panel,
            selected: None,
            had_focus: false,
            look,
            theme,
            display_origin,
            events,
            window,
            card_rect,
            in_tray_down,
        }
    }

    fn open(&mut self, panel: MenuBarPanel, look: Look, display_origin: (f32, f32), tx: &mut Tx) {
        self.selected = None;
        self.had_focus = false;
        self.display_origin = display_origin;
        self.apply_look(look, tx);
        self.panel = panel;
    }

    fn sync(&mut self, panel: MenuBarPanel, look: Look, tx: &mut Tx) {
        let count = panel.action_count();
        self.selected = self.selected.filter(|&index| index < count);
        self.panel = panel;
        if self.look != look {
            self.apply_look(look, tx);
        }
    }

    fn apply_look(&mut self, look: Look, tx: &mut Tx) {
        tx.set_color_scheme(look.mode);
        tx.set_font_families(look.sans.as_str(), or_mono(&look.mono).as_str());
        self.theme = kit_theme(&look);
        self.look = look;
    }

    fn dismiss(&mut self, tx: &mut Tx) {
        self.had_focus = false;
        self.selected = None;
        tx.close_window();
        push_event(&self.events, &self.window, HostEvent::Closed);
    }

    fn activate(&mut self, target: RowTarget, tx: &mut Tx) {
        self.had_focus = false;
        self.selected = None;
        tx.close_window();
        push_event(&self.events, &self.window, HostEvent::Activate(target));
    }
}

fn overlay_view(state: &PanelOverlay, cx: &mut Cx<PanelOverlay>) -> El {
    wear_theme(&state.theme, cx, |cx| {
        cx.keyboard_focus_only();
        cx.no_focus_rescue();
        let k = cx.kit();
        overlay_surface(&state.panel, state.selected, &k, PanelOverlay::activate)
    })
}

fn overlay_on_key(state: &mut PanelOverlay, event: &KeyEvent, tx: &mut Tx) -> bool {
    if event.mods != Mods::default() {
        return false;
    }
    match event.key {
        Key::Escape => {
            state.dismiss(tx);
            true
        }
        Key::Down => {
            state.selected = step_selection(state.selected, 1, state.panel.action_count());
            true
        }
        Key::Up => {
            state.selected = step_selection(state.selected, -1, state.panel.action_count());
            true
        }
        Key::Enter => {
            let index = state.selected.or_else(|| (state.panel.action_count() > 0).then_some(0));
            if let Some(index) = index
                && let Some(target) = state.panel.row_target(index)
            {
                state.activate(target, tx);
                return true;
            }
            false
        }
        _ => false,
    }
}

fn overlay_on_focus(state: &mut PanelOverlay, focused: bool, tx: &mut Tx) {
    if focused {
        state.had_focus = true;
    } else if state.had_focus && !state.in_tray_down.load(Ordering::Acquire) {
        state.dismiss(tx);
    }
}

fn overlay_on_placement(state: &mut PanelOverlay, resolved: ResolvedPlacement, _tx: &mut Tx) {
    let card_h = (resolved.size.1 - SHADOW_TOP - SHADOW_BOTTOM).max(1.0);
    *state.card_rect.lock().unwrap_or_else(|e| e.into_inner()) = Some([
        state.display_origin.0 + resolved.origin.0 + SHADOW_X,
        state.display_origin.1 + resolved.origin.1 + SHADOW_TOP,
        PANEL_WIDTH,
        card_h,
    ]);
}

fn apply_count(tray: &Tray, count: usize) {
    tray.set_title(tray_title(count));
    let label = match count {
        0 => "Vibest".into(),
        1 => "Vibest, 1 waiting for you".into(),
        n => format!("Vibest, {n} waiting for you"),
    };
    tray.set_accessibility_label(label);
}

fn tray_geometry(tray: &Tray) -> ([f32; 4], [f32; 4], DisplayTarget) {
    let all = rune::displays();
    let fallback_scale = rune::primary_display_scale().unwrap_or(2.0) as f64;
    let Some([rx, ry, rw, rh]) = tray.rect() else {
        let display = all.iter().find(|d| d.primary).or_else(|| all.first());
        let bounds = display
            .map(|d| d.native_bounds().map(|v| v as f32))
            .unwrap_or([0.0, 0.0, 1440.0, 900.0]);
        let target = display
            .and_then(|d| d.native_id())
            .map_or(DisplayTarget::Primary, DisplayTarget::Native);
        let icon = [bounds[0] + bounds[2] - 48.0, bounds[1], 28.0, 24.0];
        return (icon, bounds, target);
    };
    let matched = all.iter().find(|d| {
        let scale = if d.scale.is_finite() && d.scale > 0.0 {
            d.scale
        } else {
            1.0
        };
        let cx = (f64::from(rx) + f64::from(rw) * 0.5) / scale;
        let cy = (f64::from(ry) + f64::from(rh) * 0.5) / scale;
        let [dx, dy, dw, dh] = d.native_bounds();
        cx >= dx && cx < dx + dw && cy >= dy && cy < dy + dh
    });
    let display = matched
        .or_else(|| all.iter().find(|d| d.primary))
        .or_else(|| all.first());
    let scale = display
        .map(|d| d.scale)
        .filter(|s| s.is_finite() && *s > 0.0)
        .unwrap_or(fallback_scale) as f32;
    let icon = [
        rx as f32 / scale,
        ry as f32 / scale,
        rw as f32 / scale,
        rh as f32 / scale,
    ];
    let bounds = display.map(|d| d.native_bounds().map(|v| v as f32)).unwrap_or([
        0.0,
        0.0,
        (icon[0] + icon[2] + 16.0).max(1440.0),
        900.0,
    ]);
    let target = display
        .and_then(|d| d.native_id())
        .map_or(DisplayTarget::Primary, DisplayTarget::Native);
    (icon, bounds, target)
}

fn contains(rect: [f32; 4], x: f32, y: f32) -> bool {
    x >= rect[0] && x <= rect[0] + rect[2] && y >= rect[1] && y <= rect[1] + rect[3]
}

fn push_event(events: &Arc<Mutex<Vec<HostEvent>>>, window: &AppHandle<App>, event: HostEvent) {
    events.lock().unwrap_or_else(|e| e.into_inner()).push(event);
    window.wake();
}
