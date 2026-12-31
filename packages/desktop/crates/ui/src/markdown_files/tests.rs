use super::*;

#[test]
fn table_image_token_uses_no_searchable_ascii() {
    for slot in [0, 1, 42, TABLE_SLOT_LIMIT - 1] {
        let Some(token) = table_token(slot) else {
            panic!("expected token for slot {slot}");
        };
        assert!(token.chars().all(|ch| !ch.is_ascii()));
        let rest = token.strip_prefix(TABLE_MARKER);
        assert_eq!(rest.and_then(decode_table_slot).map(|(s, _)| s), Some(slot));
    }
    assert!(table_token(TABLE_SLOT_LIMIT).is_none());
}

#[test]
fn search_skips_drawn_pictures_keeps_missing_and_tracks_table_picture_load() {
    let doc = concat!(
        "![Deck art](deck.svg)\n\n",
        "Missing: ![Missing deck](missing.png)\n\n",
        "A **deck** of cards.\n\n",
        "| Item | Preview |\n",
        "| --- | --- |\n",
        "| Logo | ![Deck badge](badge.svg) |\n",
    );
    let refs = index(doc).images;
    let drawn_block = vec![refs[0].range.clone()];

    // Before badge.svg loads: deck.svg is drawn (skipped), missing.png is rewritten to plain alt text (matched),
    // visible "deck" matches, and unloaded badge.svg alt text matches.
    let mut before_edits = Vec::new();
    push_missing_edits(&mut before_edits, &refs[1]);
    let before_md = Markdown::new(doc)
        .dialect(prose::markdown_dialect())
        .input_transform(edits_transform(doc.len(), before_edits));
    let before_search = DocumentSearch::from_markdown(&before_md, drawn_block.clone());
    let before_hits = before_search.find(doc, "deck");
    let before_texts: Vec<String> = before_hits
        .iter()
        .map(|ranges| ranges.iter().map(|r| &doc[r.clone()]).collect())
        .collect();
    assert_eq!(before_texts, ["deck", "deck", "Deck"]);
    assert!(before_hits[0][0].start >= refs[1].alt_range.start && before_hits[0][0].end <= refs[1].alt_range.end);

    // Once badge.svg loads: replaced by PUA token, so its alt text disappears from hits.
    let mut after_edits = Vec::new();
    push_missing_edits(&mut after_edits, &refs[1]);
    after_edits.push(InputEdit::new(
        refs[2].range.clone(),
        table_token(0).unwrap_or_default(),
    ));
    let after_md = Markdown::new(doc)
        .dialect(prose::markdown_dialect())
        .input_transform(edits_transform(doc.len(), after_edits));
    let after_search = DocumentSearch::from_markdown(&after_md, drawn_block);
    let after_hits = after_search.find(doc, "deck");
    let after_texts: Vec<String> = after_hits
        .iter()
        .map(|ranges| ranges.iter().map(|r| &doc[r.clone()]).collect())
        .collect();
    assert_eq!(after_texts, ["deck", "deck"]);
}

#[test]
fn search_renews_when_math_fence_finishes_rendering_and_stays_stable_after() {
    let doc = "```math\n\\mathrm{uniqueformula} = x + 1\n```\n\nBody mentions uniqueformula once.\n";
    let app = vibest_kernel::App::new(&[crate::register]);
    let kit = Kit::neutral(false);
    let md_key = "test-math-search-doc";
    let layout = Layout {
        text_width: 600.0,
        pane_height: 400.0,
        image_key: "test-math-img".into(),
        revision: "test-math#1".into(),
        is_live: false,
    };
    let mut search = DocumentSearch::default();
    let attach = |search: &mut DocumentSearch| {
        let drawn = prose::markdown(&app, md_key, doc, &kit).windowed(false);
        attach_with_search(&app, drawn, md_key, doc, Scope::default(), layout.clone(), &kit, search)
    };

    let words = attach(&mut search);
    let sig_before = search.signature();
    assert_eq!(search.find(doc, "uniqueformula").len(), 2);
    let _ = prose::collect_math(md_key, doc, || words.build(&kit));

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while prose::math_version(md_key, doc) == 0 {
        let _ = app[&prose::MATH].changed();
        assert!(std::time::Instant::now() < deadline, "math render timed out");
        std::thread::sleep(std::time::Duration::from_millis(10));
    }

    let words = attach(&mut search);
    let sig_after = search.signature();
    assert_ne!(sig_after, sig_before);
    assert_eq!(search.find(doc, "uniqueformula").len(), 1);
    let _ = prose::collect_math(md_key, doc, || words.build(&kit));

    let _ = attach(&mut search);
    assert_eq!(search.signature(), sig_after);
}

#[test]
fn tile_precedence_covers_agents_issues_github_favicons_and_files() {
    use rune::ImageCache;
    use vibest_state::github_links::{FaviconImage, GitHubIssueState};
    use vibest_state::markdown_files::LinkFileState;
    use vibest_state::pulls::PullState;

    let mut sessions = HashMap::new();
    sessions.insert("ses_abc".to_owned(), "claude".to_owned());
    let fav_img = FaviconImage {
        id: 7,
        width: 1,
        height: 1,
        rgba: Arc::from([0u8, 0, 0, 255].as_slice()),
        opaque: true,
    };
    let waker: rune::Waker = Arc::new(|| {});
    let cache = ImageCache::new(waker);
    let decoded = cache.rgba(1, 1, vec![0, 0, 0, 255]);
    let lookup = |key: &LinkMetaKey| match key {
        LinkMetaKey::Pull(_, 218) => LinkMeta::Pull(PullState::Open),
        LinkMetaKey::Pull(_, 219) => LinkMeta::Pull(PullState::Draft),
        LinkMetaKey::Pull(_, 211) => LinkMeta::Pull(PullState::Merged),
        LinkMetaKey::Pull(_, 207) => LinkMeta::Pull(PullState::Closed),
        LinkMetaKey::Pull(_, 220) => LinkMeta::Unasked,
        LinkMetaKey::GitHubIssue(_, 96) => LinkMeta::GitHubIssue(GitHubIssueState::Open),
        LinkMetaKey::GitHubIssue(_, 88) => LinkMeta::GitHubIssue(GitHubIssueState::Closed),
        LinkMetaKey::GitHubIssue(_, 97) => LinkMeta::Unasked,
        LinkMetaKey::Favicon(origin) if origin == "https://linear.app" => LinkMeta::Favicon(fav_img.clone()),
        _ => LinkMeta::Pending,
    };
    let cases: &[(&str, LinkFileState, Option<&str>)] = &[
        ("ses_abc", LinkFileState::Unknown, Some("claude")),
        ("ses_unknown", LinkFileState::Unknown, None),
        ("I-31", LinkFileState::Unknown, Some("issue")),
        (
            "https://github.com/acme/shop/pull/218",
            LinkFileState::Unknown,
            Some("pull-request-open"),
        ),
        (
            "https://github.com/acme/shop/pull/219",
            LinkFileState::Unknown,
            Some("pull-request-draft"),
        ),
        (
            "https://github.com/acme/shop/pull/211",
            LinkFileState::Unknown,
            Some("pull-request-merged"),
        ),
        (
            "https://github.com/acme/shop/pull/207",
            LinkFileState::Unknown,
            Some("pull-request-closed"),
        ),
        (
            "https://github.com/acme/shop/pull/220",
            LinkFileState::Unknown,
            Some("pull-request-unknown"),
        ),
        (
            "https://github.com/acme/shop/pull/221",
            LinkFileState::Unknown,
            Some("pull-request-unknown"),
        ),
        (
            "https://github.com/acme/shop/issues/96",
            LinkFileState::Unknown,
            Some("github-issue-open"),
        ),
        (
            "https://github.com/acme/shop/issues/88",
            LinkFileState::Unknown,
            Some("github-issue-closed"),
        ),
        (
            "https://github.com/acme/shop/issues/97",
            LinkFileState::Unknown,
            Some("github-issue-unknown"),
        ),
        (
            "https://github.com/acme/shop/issues/98",
            LinkFileState::Unknown,
            Some("github-issue-unknown"),
        ),
        ("https://linear.app/docs", LinkFileState::Unknown, Some("favicon")),
        ("https://example.com/docs", LinkFileState::Unknown, Some("globe")),
        ("https://github.com/acme/shop", LinkFileState::Unknown, Some("globe")),
        ("src/hero.tsx:42", LinkFileState::File, Some("typescript")),
        ("artifacts/sheets", LinkFileState::Folder, Some("folder")),
        ("old-notes.md", LinkFileState::Missing, Some("gone-file")),
        ("contract.pdf", LinkFileState::File, Some("file")),
        ("#section", LinkFileState::Unknown, None),
    ];
    for &(url, state, expected) in cases {
        let got =
            links::decide_link(url, &sessions, state, lookup, |_| Some(decoded.clone())).map(|d| d.tile.kind_id());
        assert_eq!(got, expected, "url={url}");
    }
}

#[test]
fn offscreen_web_links_do_not_request_favicons_until_visible() {
    use rune::{Cx, Env, Runtime, ScrollSpec, col};
    use rune_kit::KitCx as _;

    static REQUESTED: Slot<RefCell<Vec<String>>> = Slot::new();
    static VIS_DOC: Slot<String> = Slot::new();

    let mut doc = String::from("Visible site [visible.example](https://visible.example/page).\n\n");
    for idx in 0..40 {
        doc.push_str(&format!(
            "Filler paragraph {idx} pushing the next link well below the viewport.\n\n"
        ));
    }
    doc.push_str("Hidden site [hidden.example](https://hidden.example/page).\n");

    fn register_test(b: &mut vibest_kernel::Builder) {
        b.slot(&REQUESTED).slot(&VIS_DOC);
    }

    let mut app = App::new(&[crate::register, register_test]);
    app[&VIS_DOC] = doc;
    join(
        &mut app,
        Hooks {
            image: |_, _, _, _| ImageFile::Missing,
            code_paths: |_, _, _, _| HashSet::new(),
            link_files: |_, _, _, _| HashMap::new(),
            cached_link_file: |_, _, _| LinkFileState::Unknown,
            open_picture: |_, _, _| {},
            open_file_link: |_, _, _| {},
            open_pull: |_, _| false,
            known_sessions: |_, _| HashMap::new(),
            open_session: |_, _, _| {},
            lookup_meta: |app, key| match key {
                LinkMetaKey::Favicon(origin) if app[&REQUESTED].borrow().iter().any(|o| o == origin) => {
                    LinkMeta::Pending
                }
                LinkMetaKey::Favicon(_) => LinkMeta::Unasked,
                _ => LinkMeta::Pending,
            },
            request_meta: |app, _, key| {
                let LinkMetaKey::Favicon(origin) = key else {
                    return false;
                };
                let mut list = app[&REQUESTED].borrow_mut();
                if list.iter().any(|o| o == origin) {
                    return false;
                }
                list.push(origin.clone());
                true
            },
        },
    );
    app.start(Arc::new(|| {}));

    fn view(app: &App, cx: &mut Cx<App>) -> El {
        crate::look::wear(app, cx, |cx| {
            let k = cx.kit();
            let doc = &app[&VIS_DOC];
            let drawn = prose::markdown(app, "vis-test", doc, &k).windowed(false);
            let drawn = attach(
                app,
                drawn,
                "vis-test",
                doc,
                Scope::default(),
                Layout {
                    text_width: 360.0,
                    pane_height: 200.0,
                    image_key: "vis-img".into(),
                    revision: "vis#1".into(),
                    is_live: false,
                },
                &k,
            )
            .build(&k);
            col()
                .size(400.0, 200.0)
                .scroll(ScrollSpec { stick_bottom: false })
                .child(drawn)
        })
    }

    let mut rt = Runtime::new(app, view, (400.0, 200.0), Env::new(false, 1.0));
    rt.frame(0.0);
    rt.frame(0.016);
    assert_eq!(*rt.state[&REQUESTED].borrow(), vec!["https://visible.example"]);
}

#[test]
fn missing_file_link_still_opens_when_pressed() {
    use rune::{Cx, Env, Runtime, col};
    use rune_kit::KitCx as _;

    static OPENED: Slot<RefCell<Vec<String>>> = Slot::new();
    const GEIST: &[u8] = include_bytes!("../../../../apps/desktop/assets/fonts/Geist-Regular.ttf");

    fn register_test(b: &mut vibest_kernel::Builder) {
        b.slot(&OPENED);
    }

    let mut app = App::new(&[crate::register, register_test]);
    join(
        &mut app,
        Hooks {
            image: |_, _, _, _| ImageFile::Missing,
            code_paths: |_, _, _, _| HashSet::new(),
            link_files: |_, _, _, urls| urls.iter().map(|u| (u.clone(), LinkFileState::Missing)).collect(),
            cached_link_file: |_, _, _| LinkFileState::Missing,
            open_picture: |_, _, _| {},
            open_file_link: |app, _, link| app[&OPENED].borrow_mut().push(link.to_owned()),
            open_pull: |_, _| false,
            known_sessions: |_, _| HashMap::new(),
            open_session: |_, _, _| {},
            lookup_meta: |_, _| LinkMeta::Pending,
            request_meta: |_, _, _| false,
        },
    );
    app.start(Arc::new(|| {}));

    fn view(app: &App, cx: &mut Cx<App>) -> El {
        crate::look::wear(app, cx, |cx| {
            let k = cx.kit();
            let doc = "See [old-notes.md](docs/old-notes.md).";
            let drawn = prose::markdown(app, "gone-press", doc, &k).windowed(false);
            let drawn = attach(
                app,
                drawn,
                "gone-press",
                doc,
                Scope::default(),
                Layout {
                    text_width: 360.0,
                    pane_height: 200.0,
                    image_key: "gone-img".into(),
                    revision: "gone#1".into(),
                    is_live: false,
                },
                &k,
            )
            .build(&k);
            col().size(400.0, 200.0).child(drawn)
        })
    }

    let mut rt = Runtime::new(app, view, (400.0, 200.0), Env::new(false, 1.0));
    rt.add_static_font(GEIST);
    rt.set_font_families(crate::look::SANS, crate::look::MONO);
    rt.frame(0.0);
    rt.click("docs/old-notes.md");
    assert_eq!(*rt.state[&OPENED].borrow(), vec!["docs/old-notes.md"]);
}
