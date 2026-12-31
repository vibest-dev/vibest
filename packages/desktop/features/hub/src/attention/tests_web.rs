//! Tests for opening http/https web addresses in place inside Attention: routing, Command-click to browser,
//! head title/host + Open in browser, thumbnails/Left/Right/Esc, fragment-free comments across navigation, and answer
//! formatting.

#![allow(clippy::disallowed_methods, reason = "tests build fixture runtimes")]

use rune::{Key, Mods, PhysicalInput};
use serde_json::json;
use vibest_client::exec::Exec;
use vibest_client::store::{STORE, attention_web_review_key};
use vibest_state::attention_links::{AttentionLink, AttentionLinkKind, attention_links};
use vibest_state::comments::PageShape;

use super::state::{OpenTarget, Place};
use super::tests::{
    HERE, RESOLVE, ask, asking_with_form, focus, focused_key, has_el, make_runtime, page_test_view, press_key,
    step_frames, tap, until,
};
use super::tests_comments::{make_page_comment, wire_stub};
use super::*;

fn has_text(rt: &rune::Runtime<vibest_kernel::App>, needle: &str) -> bool {
    rt.elements()
        .into_iter()
        .any(|el| !el.exiting && el.text.as_deref() == Some(needle))
}

fn tap_with_mods(rt: &mut rune::Runtime<vibest_kernel::App>, key: &str, mods: Mods) {
    let rect = rt
        .elements()
        .into_iter()
        .find(|el| !el.exiting && el.key.as_deref() == Some(key))
        .unwrap_or_else(|| panic!("missing element {key:?}"))
        .rect;
    let (x, y) = (rect[0] + rect[2] / 2.0, rect[1] + rect[3] / 2.0);
    rt.physical_input(PhysicalInput::Modifiers(mods));
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.physical_input(PhysicalInput::Modifiers(Mods::NONE));
    step_frames(rt, 2);
}

#[tokio::test]
async fn web_link_opens_in_place_command_click_opens_browser_and_pr_keeps_its_view() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let lan_url = "http://100.64.0.10:8765/pricing";
    let docs_url = "https://example.com/docs";
    let pr_url = "https://github.com/acme/vibest/pull/218";
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": {}, "components": [
            { "id": "root", "component": "Column", "children": ["body", "send"] },
            { "id": "body", "component": "Text",
              "text": format!("Check [Pricing]({lan_url}), [Docs]({docs_url}), and [PR]({pr_url}).") },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Looks good." } } },
            { "id": "label", "component": "Text", "text": "Approve" }
        ] } });
    let vibestd = focus();
    let (store, woken) = asking_with_form(&vibestd, &json!([ask(id, 10)]), form, Exec::played(&json!([]))).await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    let stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    // Command-click on a web address opens the browser directly without opening the in-place stage.
    tap_with_mods(&mut rt, docs_url, Mods::CMD);
    assert!(!has_el(&rt, "attention-stage"));
    assert_eq!(rt.take_url_requests(), [docs_url.to_owned()]);

    // Ordinary press opens the plain-HTTP address in place; head shows host before <title> arrives.
    tap(&mut rt, lan_url);
    assert!(has_el(&rt, "attention-stage"));
    assert_eq!(stub.lock().unwrap().synced_web(), Some(lan_url));
    assert!(has_text(&rt, "100.64.0.10:8765"));
    assert!(has_el(&rt, "attention-open-external"));
    assert!(has_el(&rt, "attention-close-thing"));
    assert!(has_el(&rt, "attention-thumb-0"));
    assert!(has_el(&rt, "attention-thumb-1"));
    assert!(has_el(&rt, "attention-thumb-2"));

    // Once the page reports its <title>, the head shows the title instead of the host.
    stub.lock().unwrap().web_meta = Some((lan_url.into(), Some("Pricing".into())));
    step_frames(&mut rt, 2);
    assert!(has_text(&rt, "Pricing"));

    // "Open in browser" opens the active URL in the system browser.
    tap(&mut rt, "attention-open-external");
    assert_eq!(rt.take_url_requests(), [lan_url.to_owned()]);

    // Right steps to the second web link, then to the GitHub PR (which clears the web viewer and keeps its PR view).
    press_key(&mut rt, Key::Right);
    assert_eq!(stub.lock().unwrap().synced_web(), Some(docs_url));
    press_key(&mut rt, Key::Right);
    assert_eq!(stub.lock().unwrap().synced_web(), None);
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .map(|o| &o.target),
        Some(&OpenTarget::Link(
            vibest_state::attention_links::attention_link(pr_url).unwrap()
        ))
    );

    // Escape closes the stage and returns focus cleanly.
    press_key(&mut rt, Key::Escape);
    assert!(!has_el(&rt, "attention-stage"));
    assert_eq!(focused_key(&rt).as_deref(), Some(pr_url));
}

#[tokio::test]
async fn web_comments_group_without_fragment_track_navigation_and_format_with_url() {
    let id = "att_000000000002FixtureFixture";
    let key = (HERE.to_owned(), id.to_owned());
    let pricing_frag = "https://example.com/pricing#top";
    let pricing_canon = "https://example.com/pricing";
    let about_url = "https://example.com/about";
    let form = json!({ "version": "v1.0", "createSurface": { "surfaceId": "attention",
        "dataModel": {}, "components": [
            { "id": "root", "component": "Column", "children": ["body", "send"] },
            { "id": "body", "component": "Text",
              "text": format!("Review [Pricing]({pricing_frag}).") },
            { "id": "send", "component": "Button", "child": "label",
              "action": { "event": { "name": "reply", "userMessage": "Ship it." } } },
            { "id": "label", "component": "Text", "text": "Ship it" }
        ] } });
    let vibestd = focus();
    let (store, woken) = asking_with_form(&vibestd, &json!([ask(id, 10)]), form, Exec::played(&json!([]))).await;
    let mut rt = make_runtime(store, &woken, page_test_view, (1000.0, 700.0));
    let stub = wire_stub(&mut rt.state);
    until(&woken, || {
        step_frames(&mut rt, 1);
        matches!(rt.state[&ATTENTION].forms.get(&key), Some(Form::Filled(_)))
    })
    .await;
    step_frames(&mut rt, 2);

    // Open pricing#top; comments use the fragment-free canonical URL as their review key.
    tap(&mut rt, pricing_frag);
    let pricing_key = attention_web_review_key(&key, pricing_frag);
    assert_eq!(
        pricing_key,
        attention_web_review_key(&key, "https://example.com/pricing#team")
    );

    let mut box_comment = make_page_comment(pricing_canon, 1, "Heading", "h2", "#team > h2", "Team", "Clarify seats");
    box_comment.page_mut().unwrap().shape = PageShape::Box;
    let click_comment = make_page_comment(pricing_canon, 2, "Button", "button", "#cta", "Start", "Make primary");
    rt.state[&STORE].write_comment(&pricing_key, box_comment);
    let c1_id = rt.state[&STORE].keep_writing_comment(&pricing_key).unwrap();
    rt.state[&STORE].write_comment(&pricing_key, click_comment);
    rt.state[&STORE].keep_writing_comment(&pricing_key);

    // Walk on to /about inside the web view and keep a third comment there.
    {
        let mut s = stub.lock().unwrap();
        s.synced = Some(vibest_client::store::StandaloneTarget::Web {
            ask: key.clone(),
            url: about_url.into(),
        });
        s.web_meta = Some((about_url.into(), Some("About".into())));
        s.navigated = Some(vibest_client::store::StandaloneNavigated::Web {
            ask: key.clone(),
            url: about_url.into(),
        });
    }
    step_frames(&mut rt, 2);
    assert_eq!(
        rt.state[&ATTENTION]
            .scopes
            .get(&Place::Page)
            .and_then(|s| s.open.as_ref())
            .map(|o| &o.target),
        Some(&OpenTarget::Web(about_url.into()))
    );
    assert!(has_text(&rt, "About"));

    // "Open in browser" uses the navigated URL (/about), not the original /pricing.
    tap(&mut rt, "attention-open-external");
    assert_eq!(rt.take_url_requests(), [about_url.to_owned()]);

    let about_key = attention_web_review_key(&key, about_url);
    let mut arrow_comment = make_page_comment(about_url, 3, "Link", "a", "#contact", "Contact", "Link support");
    arrow_comment.page_mut().unwrap().shape = PageShape::Arrow;
    rt.state[&STORE].write_comment(&about_key, arrow_comment);
    rt.state[&STORE].keep_writing_comment(&about_key);
    step_frames(&mut rt, 2);

    // Comment list shows all 3 comments across both pages and jumping to #1 reopens pricing and reveals it.
    let list = comments::items(&rt.state, &key);
    assert_eq!(list.len(), 3);
    assert_eq!(list[0].subtitle, "example.com/pricing · Box around heading");
    assert_eq!(list[1].subtitle, "example.com/pricing · Button “Start”");
    assert_eq!(list[2].subtitle, "example.com/about · Arrow to link");

    tap(&mut rt, "attention-card-comments");
    tap(&mut rt, "attention-comment-open-1");
    step_frames(&mut rt, 2);
    assert_eq!(stub.lock().unwrap().synced_web(), Some(pricing_canon));
    assert!(stub.lock().unwrap().revealed.contains(&(pricing_key.clone(), c1_id)));

    // Sending formats each web comment with the address (without fragment), no line number, and no picture.
    let collected = comments::collect_for_answer(&mut rt.state, &key);
    let mut shown = Attention::default();
    shown.send(
        &rt.state[&STORE],
        &key,
        "prj_00000000000cFixtureFixture",
        Some("Ship it.".into()),
        collected,
        false,
        "Sent".into(),
        None,
    );
    until(&woken, || shown.sent[0].job.is_ready()).await;
    let sent: Vec<_> = vibestd.asked(RESOLVE).into_iter().map(|asked| asked.body).collect();
    assert_eq!(
        sent,
        [Some(json!({
            "attentionId": id,
            "message": "Ship it.\n\nhttps://example.com/pricing, box around #team > h2:\n> Team\nClarify seats\n\nhttps://example.com/pricing, element #cta:\n> Start\nMake primary\n\nhttps://example.com/about, arrow to #contact:\n> Contact\nLink support"
        }))]
    );
}

#[test]
fn the_exact_address_of_a_link_wins_over_another_anchor_of_its_page() {
    let link = |target: &str| AttentionLink {
        kind: AttentionLinkKind::Web,
        target: target.into(),
        name: String::new(),
        repository: None,
        number: None,
    };
    let links = [link("http://h/guide#setup"), link("http://h/guide#usage")];
    let matched = |url| super::state::matching_question_web_link(&links, url).map(|link| link.target);
    assert_eq!(matched("http://h/guide#usage").as_deref(), Some("http://h/guide#usage"));
    assert_eq!(matched("http://h/guide#other").as_deref(), Some("http://h/guide#setup"));
}

#[test]
fn in_place_links_include_web_addresses_and_keep_order() {
    let links = attention_links([
        "See [v1](artifacts/first-screen.html), [docs](https://example.com/install), [phone](artifacts/phone.png), and [PR](https://github.com/acme/vibest/pull/218).",
    ]);
    assert_eq!(
        links.iter().map(|l| l.kind).collect::<Vec<_>>(),
        [
            AttentionLinkKind::Page,
            AttentionLinkKind::Web,
            AttentionLinkKind::Picture,
            AttentionLinkKind::Pull,
        ]
    );
}
