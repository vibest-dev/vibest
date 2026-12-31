use std::sync::Arc;

use super::*;

#[test]
fn stand_in_asks_for_entry_and_assets_then_loads_and_restores_scroll() {
    let slot = NativeView::new();
    let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
    page.open("pricing/index.html");
    assert_eq!(
        page.take_events(),
        [Event::Asked {
            id: 0,
            path: "pricing/index.html".into(),
        }]
    );
    page.answer(
        0,
        Some((
            "pricing/index.html",
            br#"<html><head><title>Pricing</title><link rel="stylesheet" href="../shared.css"><script src="app.js"></script><img src="https://example.com/x.png"></head><body><a href="details.html">Details</a></body></html>"#,
        )),
    );
    assert_eq!(
        page.take_events(),
        [
            Event::Asked {
                id: 1,
                path: "shared.css".into(),
            },
            Event::Asked {
                id: 2,
                path: "pricing/app.js".into(),
            },
        ]
    );
    page.answer(1, Some(("shared.css", b"body{}")));
    assert!(!page.has_events());
    page.answer(2, Some(("pricing/app.js", b"")));
    assert_eq!(page.take_events(), [Event::Loaded]);
    assert_eq!(page.stand_in().title.as_deref(), Some("Pricing"));
    assert_eq!(
        page.stand_in().links,
        [("Details".into(), "vibest-page://page/pricing/details.html".into())]
    );
    assert!(page.stand_in().loaded);

    page.scroll_by(0.0, 140.0);
    assert_eq!(
        page.take_events(),
        [Event::Said(
            r#"{"t":"places","at":[0,140],"view":[640,480],"marks":[]}"#.into()
        )]
    );
    page.click_link("vibest-page://page/pricing/details.html");
    assert_eq!(
        page.take_events(),
        [Event::Said(
            r#"{"t":"link","href":"vibest-page://page/pricing/details.html"}"#.into()
        )]
    );
    page.reload();
    assert_eq!(
        page.take_events(),
        [Event::Asked {
            id: 3,
            path: "pricing/index.html".into(),
        }]
    );
    assert_eq!(page.stand_in().scroll, [0.0, 0.0]);
    page.answer(3, Some(("pricing/index.html", b"<title>Updated</title>")));
    assert_eq!(page.take_events(), [Event::Loaded]);
    page.run("vibest.restore(0, 140)");
    let snap = page.stand_in();
    assert_eq!(snap.title.as_deref(), Some("Updated"));
    assert_eq!(snap.reloads, 1);
    assert_eq!(snap.scroll, [0.0, 140.0]);
}

#[test]
fn stand_in_answers_over_keep_widen_narrow_step_find_forget_and_picture() {
    let slot = NativeView::new();
    let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
    page.set_size([640.0, 480.0]);
    page.open("index.html");
    let _ = page.take_events();
    page.answer(
        0,
        Some((
            "index.html",
            br#"<html><body><section id="wrap" data-rect="10,70,260,100"><article id="team" data-rect="20,80,200,50">Team $10</article></section><p id="lead" data-rect="20,20,200,40">No card needed.</p></body></html>"#,
        )),
    );
    assert_eq!(page.take_events(), [Event::Loaded]);

    page.run("vibest.over(40, 95)");
    assert_eq!(
        page.take_events(),
        [Event::Said(
            r#"{"t":"over","rect":[20,80,200,50],"tag":"article","text":"Team $10","canWiden":true}"#.into()
        )]
    );

    // Clicking empty page reports `missed`.
    page.run("vibest.keep(99, [600, 400])");
    assert_eq!(
        page.take_events(),
        [Event::Said(r#"{"t":"missed","number":99}"#.into())]
    );

    page.run("vibest.keep(7, [40, 95])");
    let events = page.take_events();
    assert_eq!(events.len(), 2);
    assert_eq!(
        events[0],
        Event::Said(
            r##"{"t":"kept","number":7,"about":{"path":"#team","tag":"article","nth":0,"count":1,"text":"Team $10"},"rect":[20,80,200,50],"place":{"side":"right","dx":216,"dy":0},"canWiden":true,"canNarrow":false,"view":[640,480],"snap":{"markup":"article|id=\"team\" data-rect=\"20,80,200,50\"|Team $10","style":"id=\"team\" data-rect=\"20,80,200,50\"","size":[200,50],"vw":640}}"##
                .into()
        )
    );
    assert_eq!(
        events[1],
        Event::Said(
            r##"{"t":"places","at":[0,0],"view":[640,480],"marks":[{"number":7,"rect":[20,80,200,50],"canWiden":true,"snap":{"markup":"article|id=\"team\" data-rect=\"20,80,200,50\"|Team $10","style":"id=\"team\" data-rect=\"20,80,200,50\"","size":[200,50],"vw":640}}]}"##
                .into()
        )
    );

    page.run("vibest.widen(7)");
    let widened = page.take_events();
    assert!(
        matches!(&widened[0], Event::Said(s) if s.contains(r##""t":"changed""##) && s.contains(r##""path":"#wrap""##) && s.contains(r##""canNarrow":true"##))
    );

    page.run("vibest.narrow(7)");
    let narrowed = page.take_events();
    assert!(
        matches!(&narrowed[0], Event::Said(s) if s.contains(r##""t":"changed""##) && s.contains(r##""path":"#team""##) && s.contains(r##""canNarrow":false"##))
    );

    page.run("vibest.step('next')");
    let stepped = page.take_events();
    assert!(matches!(&stepped[0], Event::Said(s) if s.contains(r##""t":"over""##) && s.contains("No card needed.")));

    page.picture();
    let pic = page.take_events();
    assert!(matches!(pic.as_slice(), [Event::Pictured(Some(bytes))] if bytes.starts_with(b"\x89PNG\r\n\x1a\n")));

    page.reload();
    let _ = page.take_events();
    page.answer(
        1,
        Some((
            "index.html",
            br#"<html><body><p id="lead" data-rect="20,20,200,40">No card needed.</p></body></html>"#,
        )),
    );
    assert_eq!(page.take_events(), [Event::Loaded]);
    page.run(r##"vibest.find([{"number":7,"path":"#team"},{"number":8,"path":"#lead"}])"##);
    assert_eq!(
        page.take_events(),
        [Event::Said(
            r##"{"t":"places","at":[0,0],"view":[640,480],"marks":[{"number":7,"rect":null,"canWiden":false,"snap":null},{"number":8,"rect":[20,20,200,40],"canWiden":false,"snap":{"markup":"p|id=\"lead\" data-rect=\"20,20,200,40\"|No card needed.","style":"id=\"lead\" data-rect=\"20,20,200,40\"","size":[200,40],"vw":640}}]}"##
                .into()
        )]
    );

    page.run("vibest.forget(7)");
    assert_eq!(
        page.take_events(),
        [Event::Said(
            r##"{"t":"places","at":[0,0],"view":[640,480],"marks":[{"number":8,"rect":[20,20,200,40],"canWiden":false,"snap":{"markup":"p|id=\"lead\" data-rect=\"20,20,200,40\"|No card needed.","style":"id=\"lead\" data-rect=\"20,20,200,40\"","size":[200,40],"vw":640}}]}"##
                .into()
        )]
    );
}

#[test]
fn stand_in_emits_loaded_on_entry_404_matching_macos_webkit() {
    let slot = NativeView::new();
    let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
    page.open("huge.html");
    assert_eq!(
        page.take_events(),
        [Event::Asked {
            id: 0,
            path: "huge.html".into(),
        }]
    );
    page.answer(0, None);
    assert_eq!(page.take_events(), [Event::Loaded]);
}

#[test]
fn stand_in_reports_failure_marker() {
    let slot = NativeView::new();
    let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
    page.open("broken.html");
    assert_eq!(
        page.take_events(),
        [Event::Asked {
            id: 0,
            path: "broken.html".into(),
        }]
    );
    page.answer(
        0,
        Some((
            "broken.html",
            br#"<meta name="vibest-test-fail" content="The page stopped working. Open it again.">"#,
        )),
    );
    assert_eq!(
        page.take_events(),
        [Event::Failed("The page stopped working. Open it again.".into())]
    );
    assert!(!page.stand_in().loaded);
}

#[test]
fn stand_in_keep_shape_finds_enclosed_element_tip_and_body_fallback() {
    let slot = NativeView::new();
    let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
    page.set_size([640.0, 480.0]);
    page.open("index.html");
    let _ = page.take_events();
    page.answer(
        0,
        Some((
            "index.html",
            br#"<html><body>
              <section id="plans" data-rect="10,10,500,200">
                <article id="starter" data-rect="20,20,200,160">
                  <button id="cta" data-rect="40,120,140,40">Start</button>
                </article>
                <article id="pro" data-rect="260,20,200,160">Pro</article>
              </section>
            </body></html>"#,
        )),
    );
    assert_eq!(page.take_events(), [Event::Loaded]);

    // Loose box around one button inside a card resolves to that single enclosed button.
    page.run(r#"vibest.keepDrawn(1, "box", [34, 114, 152, 52], [62, 166])"#);
    let kept_box = page.take_events();
    assert!(
        matches!(&kept_box[0], Event::Said(s) if s.contains(r##""path":"#cta""##) && s.contains(r#""canWiden":false"#)),
        "expected #cta for box, got {kept_box:?}"
    );

    // Wide box covering both sibling cards stays on #plans.
    page.run(r#"vibest.keepDrawn(2, "box", [15, 15, 450, 170], [43, 185])"#);
    let kept_both = page.take_events();
    assert!(
        matches!(&kept_both[0], Event::Said(s) if s.contains(r##""path":"#plans""##)),
        "expected #plans for box over two cards, got {kept_both:?}"
    );

    // Arrow picks the element at its tip.
    page.run(r#"vibest.keepDrawn(3, "arrow", [100, 100, 220, 40], [320, 100])"#);
    let kept_arrow = page.take_events();
    assert!(
        matches!(&kept_arrow[0], Event::Said(s) if s.contains(r##""path":"#pro""##) && s.contains(r#""canWiden":false"#)),
        "expected #pro at arrow tip, got {kept_arrow:?}"
    );

    // Arrow pointing at empty space falls back to body rather than missed.
    page.run(r#"vibest.keepDrawn(4, "arrow", [540, 300, 60, 60], [600, 360])"#);
    let kept_body = page.take_events();
    assert!(
        matches!(&kept_body[0], Event::Said(s) if s.contains(r#""t":"kept""#) && s.contains(r#""path":"body""#)),
        "expected body fallback for arrow on empty space, got {kept_body:?}"
    );
}

#[test]
fn stand_in_reveal_with_shape_bounds_scrolls_to_drawing_on_tall_part() {
    let slot = NativeView::new();
    let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
    page.set_size([640.0, 480.0]);
    page.open("index.html");
    let _ = page.take_events();
    page.answer(
        0,
        Some((
            "index.html",
            br#"<html><body><section id="long" data-rect="10,20,500,1600">Long</section></body></html>"#,
        )),
    );
    let _ = page.take_events();

    page.run(r##"vibest.find([{"number":1,"path":"#long"},{"number":2,"path":"body"}])"##);
    let _ = page.take_events();

    // Drawing sits at y = 1100 inside #long (top = 1120): reveal brings the drawing itself into view.
    page.run("vibest.reveal(1, [40, 1100, 140, 40])");
    let _ = page.take_events();
    let sy = page.stand_in().scroll[1];
    let top_in_view = 20.0 + 1100.0 - sy;
    assert!(
        (40.0..=360.0).contains(&top_in_view),
        "expected drawing in view, scrollY={sy}, top_in_view={top_in_view}"
    );

    // Clicking again while already in view does not scroll back to the top of #long.
    page.run("vibest.reveal(1, [40, 1100, 140, 40])");
    let _ = page.take_events();
    assert!((page.stand_in().scroll[1] - sy).abs() < 0.5);

    // Body-anchored drawings also reveal their own bounds cleanly.
    page.run("vibest.restore(0, 0)");
    let _ = page.take_events();
    page.run("vibest.reveal(2, [80, 900, 120, 40])");
    let _ = page.take_events();
    let body_top_in_view = 900.0 - page.stand_in().scroll[1];
    assert!(
        (40.0..=360.0).contains(&body_top_in_view),
        "expected body drawing in view, top_in_view={body_top_in_view}"
    );
}

#[test]
fn web_stand_in_opens_navigates_opens_external_and_fails() {
    let slot = NativeView::new();
    let page = Page::new_web(&slot, "", Arc::new(|| {})).expect("stand-in available");
    page.open_url("http://100.64.0.10:8765/pricing");
    assert_eq!(
        page.take_events(),
        [
            Event::Started(Some("http://100.64.0.10:8765/pricing".into())),
            Event::Asked {
                id: 0,
                path: "http://100.64.0.10:8765/pricing".into(),
            },
        ]
    );
    page.answer(
        0,
        Some((
            "http://100.64.0.10:8765/pricing",
            br#"<html><head><title>Pricing</title></head><body><h2 id="team" data-rect="20,40,200,40">Team</h2><a href="/about">About</a><a href="https://example.com/docs" target="_blank">Docs</a><a href="mailto:hi@example.com">Mail</a><a href="file:///etc/passwd">Secret</a></body></html>"#,
        )),
    );
    assert_eq!(
        page.take_events(),
        [
            Event::Navigated {
                url: "http://100.64.0.10:8765/pricing".into(),
                title: Some("Pricing".into()),
            },
            Event::Loaded,
        ]
    );
    let snap = page.stand_in();
    assert_eq!(snap.mode, Mode::Web);
    assert_eq!(snap.title.as_deref(), Some("Pricing"));
    assert_eq!(
        snap.web_links,
        [
            ("About".into(), "http://100.64.0.10:8765/about".into(), false),
            ("Docs".into(), "https://example.com/docs".into(), true),
            ("Mail".into(), "mailto:hi@example.com".into(), false),
            ("Secret".into(), "file:///etc/passwd".into(), false),
        ]
    );

    // A new-window link and mailto are reported as pressed links; file:// is refused.
    let pressed = |href: &str| Event::Said(format!(r#"{{"t":"link","href":"{href}"}}"#));
    page.click_web_link("https://example.com/docs", true);
    assert_eq!(page.take_events(), [pressed("https://example.com/docs")]);
    page.click_web_link("mailto:hi@example.com", false);
    assert_eq!(page.take_events(), [pressed("mailto:hi@example.com")]);
    page.click_web_link("file:///etc/passwd", false);
    assert!(page.take_events().is_empty());

    // Same-window link navigates in place.
    page.click_web_link("http://100.64.0.10:8765/about", false);
    assert_eq!(
        page.take_events(),
        [
            Event::Started(Some("http://100.64.0.10:8765/about".into())),
            Event::Asked {
                id: 1,
                path: "http://100.64.0.10:8765/about".into(),
            },
        ]
    );
    // Answering None in web mode reports failure rather than empty load.
    page.answer(1, None);
    assert_eq!(page.take_events(), [Event::Failed("This page did not open.".into())]);
    assert!(!page.stand_in().loaded);

    // Stop drops pending answers so a late response cannot overwrite timeout failure.
    page.open_url("http://100.64.0.10:8765/slow");
    let _ = page.take_events();
    page.stop();
    page.answer(2, Some(("http://100.64.0.10:8765/slow", b"<title>Late</title>")));
    assert!(page.take_events().is_empty());
}

#[test]
fn stand_in_tracks_bottom_inset_and_resets_on_reload() {
    let slot = NativeView::new();
    let page = Page::new(&slot, "", Arc::new(|| {})).expect("stand-in available");
    page.open("index.html");
    let _ = page.take_events();
    page.answer(0, Some(("index.html", b"<html><body><p>Hello</p></body></html>")));
    assert_eq!(page.take_events(), [Event::Loaded]);
    assert_eq!(page.stand_in().inset, 0.0);

    page.run("vibest.inset(136)");
    assert_eq!(page.stand_in().inset, 136.0);
    assert!(page.take_events().is_empty());

    page.run("vibest.inset(76)");
    assert_eq!(page.stand_in().inset, 76.0);

    page.reload();
    assert_eq!(page.stand_in().inset, 0.0);
}
