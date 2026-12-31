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
