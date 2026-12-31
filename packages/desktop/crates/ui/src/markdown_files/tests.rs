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
    use vibest_state::github_links::{FaviconImage, FaviconKind, GitHubIssueState};
    use vibest_state::markdown_files::LinkFileState;
    use vibest_state::pulls::PullState;

    use crate::link_tiles::TileSpec;
    use crate::things;

    let mut sessions = HashMap::new();
    sessions.insert("ses_abc".to_owned(), "claude".to_owned());
    let fav = FaviconImage {
        kind: FaviconKind::Svg,
        bytes: Arc::from(b"<svg viewBox=\"0 0 16 16\"/>".as_slice()),
        opaque: true,
        hash: 42,
    };
    let resolve = |url: &str, fstate: LinkFileState| {
        resolve_tile(
            url,
            &sessions,
            fstate,
            |_, num| match num {
                218 => Some(PullState::Open),
                219 => Some(PullState::Draft),
                211 => Some(PullState::Merged),
                207 => Some(PullState::Closed),
                _ => None,
            },
            |_, num| (num == 88).then_some(GitHubIssueState::Closed),
            |origin| (origin == "https://linear.app").then(|| fav.clone()),
        )
    };

    assert_eq!(
        resolve("ses_abc", LinkFileState::Unknown),
        Some(TileSpec::Thing(&things::CLAUDE))
    );
    assert_eq!(resolve("ses_unknown", LinkFileState::Unknown), None);
    assert_eq!(
        resolve("I-31", LinkFileState::Unknown),
        Some(TileSpec::Thing(&things::ISSUE))
    );
    assert_eq!(
        resolve("https://github.com/acme/shop/pull/218", LinkFileState::Unknown),
        Some(TileSpec::Thing(&things::PULL_REQUEST_OPEN))
    );
    assert_eq!(
        resolve("https://github.com/acme/shop/pull/219", LinkFileState::Unknown),
        Some(TileSpec::Thing(&things::PULL_REQUEST_DRAFT))
    );
    assert_eq!(
        resolve("https://github.com/acme/shop/pull/211", LinkFileState::Unknown),
        Some(TileSpec::Thing(&things::PULL_REQUEST_MERGED))
    );
    assert_eq!(
        resolve("https://github.com/acme/shop/pull/207", LinkFileState::Unknown),
        Some(TileSpec::Thing(&things::PULL_REQUEST_CLOSED))
    );
    assert_eq!(
        resolve("https://github.com/acme/shop/issues/96", LinkFileState::Unknown),
        Some(TileSpec::Thing(&things::GITHUB_ISSUE_OPEN))
    );
    assert_eq!(
        resolve("https://github.com/acme/shop/issues/88", LinkFileState::Unknown),
        Some(TileSpec::Thing(&things::GITHUB_ISSUE_CLOSED))
    );
    assert_eq!(
        resolve("https://linear.app/docs", LinkFileState::Unknown),
        Some(TileSpec::Favicon(fav.clone()))
    );
    assert_eq!(
        resolve("https://example.com/docs", LinkFileState::Unknown),
        Some(TileSpec::Globe)
    );
    assert_eq!(
        resolve("https://github.com/acme/shop", LinkFileState::Unknown),
        Some(TileSpec::Globe)
    );
    assert_eq!(
        resolve("src/hero.tsx:42", LinkFileState::File),
        Some(TileSpec::Thing(&things::TYPESCRIPT))
    );
    assert_eq!(
        resolve("artifacts/sheets", LinkFileState::Folder),
        Some(TileSpec::Thing(&things::FOLDER))
    );
    assert_eq!(
        resolve("old-notes.md", LinkFileState::Missing),
        Some(TileSpec::GoneFile)
    );
    assert_eq!(
        resolve("contract.pdf", LinkFileState::File),
        Some(TileSpec::Thing(&things::FILE))
    );
    assert_eq!(resolve("#section", LinkFileState::Unknown), None);
}

#[test]
fn offscreen_web_links_do_not_request_favicons_until_visible() {
    use rune::{Cx, Env, Runtime, ScrollSpec, col};
    use rune_kit::KitCx as _;

    static REQUESTED: Slot<RefCell<Vec<String>>> = Slot::new();
    static VIS_DOC: Slot<String> = Slot::new();

    fn noop_image(_: &App, _: &Scope, _: &str, _: &str) -> ImageFile {
        ImageFile::Missing
    }
    fn noop_paths(_: &App, _: &Scope, _: &[String]) -> HashSet<String> {
        HashSet::new()
    }
    fn noop_link_files(_: &App, _: &Scope, _: &[String]) -> HashMap<String, LinkFileState> {
        HashMap::new()
    }
    fn noop_cached_file(_: &App, _: &Scope, _: &str) -> LinkFileState {
        LinkFileState::Unknown
    }
    fn noop_sessions(_: &App, _: &Scope) -> HashMap<String, String> {
        HashMap::new()
    }

    let mut doc = String::from("Visible site [visible.example](https://visible.example/page).\n\n");
    for idx in 0..40 {
        doc.push_str(&format!(
            "Filler paragraph {idx} pushing the next link well below the viewport.\n\n"
        ));
    }
    doc.push_str("Hidden site [hidden.example](https://hidden.example/page).\n");

    fn register_requested(b: &mut vibest_kernel::Builder) {
        b.slot(&REQUESTED).slot(&VIS_DOC);
    }

    let mut app = App::new(&[crate::register, register_requested]);
    app[&VIS_DOC] = doc;
    join(
        &mut app,
        Hooks {
            image: noop_image,
            code_paths: noop_paths,
            link_files: noop_link_files,
            cached_link_file: noop_cached_file,
            open_picture: |_, _, _| {},
            open_file_link: |_, _, _| {},
            open_pull: |_, _| false,
            known_sessions: noop_sessions,
            open_session: |_, _, _| {},
            pull_state: |_, _, _| None,
            is_pull_requested: |_, _, _| true,
            request_pull_state: |_, _, _, _| false,
            github_issue_state: |_, _, _| None,
            is_issue_requested: |_, _, _| true,
            request_github_issue: |_, _, _, _| false,
            favicon: |_, _| None,
            is_favicon_requested: |app, origin| app[&REQUESTED].borrow().iter().any(|o| o == origin),
            request_favicon: |app, origin| {
                let mut list = app[&REQUESTED].borrow_mut();
                if list.iter().any(|o| o == origin) {
                    return false;
                }
                list.push(origin.to_owned());
                true
            },
            links_version: |app| app[&REQUESTED].borrow().len() as u64,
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
    let requested = rt.state[&REQUESTED].borrow().clone();
    assert_eq!(requested, vec!["https://visible.example"]);
}
