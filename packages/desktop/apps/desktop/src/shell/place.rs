//! Where the window is: Rune's numbers and those of state.json.

use rune::{Tx, WindowPlacement};
use vibest_client::saved::{FIRST, Place};
use vibest_client::settings::files::FILES;
use vibest_kernel::App;

use super::FRAME;

/// The place of a window that never was anywhere. Rune puts it in the middle of the screen.
pub fn first() -> Place {
    Place {
        x: 0.0,
        y: 0.0,
        width: FIRST.0,
        height: FIRST.1,
        full_screen: false,
        display: None,
    }
}

/// The window as it was. On a display that is gone it keeps its size and comes where a new window would.
pub fn restored(place: &Place) -> WindowPlacement {
    WindowPlacement {
        position: (place.x as i32, place.y as i32),
        content_size: (place.width as u32, place.height as u32),
        // In points, as macOS has the place of a window on any of its displays.
        scale: 1.0,
        full_screen: place.full_screen,
        ..WindowPlacement::default()
    }
}

/// What to keep of the window's place. In full screen it is the place before, where the window goes when it leaves that.
fn kept(now: &WindowPlacement, before: &Place) -> Place {
    if now.full_screen {
        return Place {
            full_screen: true,
            ..before.clone()
        };
    }
    let (x, y) = now.logical_position();
    let (width, height) = now.logical_content_size();
    Place {
        x: x as f32,
        y: y as f32,
        width,
        height,
        full_screen: false,
        display: None,
    }
}

/// Hears where the window is, also right after it opened.
pub fn moved(app: &mut App, now: WindowPlacement, tx: &mut Tx) -> bool {
    let logical = now.logical_content_size();
    eprintln!(
        "trial-placement: phys={}x{} scale={} logical={:.0}x{:.0}",
        now.content_size.0, now.content_size.1, now.scale, logical.0, logical.1
    );
    let frame = &mut app[&FRAME];
    frame.place = kept(&now, &frame.place);
    frame.has_moved = true;
    if std::mem::take(&mut frame.is_first)
        && let Some((_, (width, _))) = now.display
    {
        app[&FILES].choose_first_zoom((f64::from(width) / now.scale) as f32);
    }
    tx.request_poll();
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_comes_back_where_it_was_also_after_full_screen() {
        let place = Place {
            x: -500.0,
            y: 40.0,
            width: 1400.0,
            height: 900.0,
            ..first()
        };
        assert_eq!(kept(&restored(&place), &first()), place);
        let full = Place {
            full_screen: true,
            ..place.clone()
        };
        assert_eq!(kept(&restored(&full), &place), full);
    }
}
