use std::collections::BTreeMap;

use vibest_state::comments::{Comment, Line, Lines, Review, Side};

use super::*;

struct FakeStore {
    reviews: BTreeMap<String, Review>,
    turn: u64,
    structure_turn: u64,
    sent_turn: u64,
    watched: Watched,
}

impl Default for FakeStore {
    fn default() -> Self {
        Self {
            reviews: BTreeMap::new(),
            turn: 0,
            structure_turn: 0,
            sent_turn: 0,
            watched: Watched {
                projects: vec![],
                sessions: vec![],
                earlier: Default::default(),
                local_environment_id: None,
                environments: vec![],
                local_kind: None,
                note: String::new(),
                harnesses: vec![],
                issues: vec![],
                replies: vec![],
                lists: Default::default(),
            },
        }
    }
}

impl FakeStore {
    fn start_writing(&mut self, key: &str, text: &str) {
        let patch = "@@ -1,1 +1,1 @@\n-old\n+new\n";
        let mut comment = Comment::on_diff(
            "a.rs".into(),
            Lines {
                start: Line {
                    side: Side::New,
                    number: 1,
                },
                end: Line {
                    side: Side::New,
                    number: 1,
                },
            },
            patch,
        )
        .unwrap();
        comment.text = text.into();
        self.reviews.entry(key.into()).or_default().writing = Some(comment);
        self.turn += 1;
        self.structure_turn += 1;
    }
}

impl ReviewStore for FakeStore {
    fn review(&self, key: &str) -> Option<&Review> {
        self.reviews.get(key)
    }

    fn review_turn(&self) -> u64 {
        self.turn
    }

    fn review_structure_turn(&self) -> u64 {
        self.structure_turn
    }

    fn review_sent_turn(&self) -> u64 {
        self.sent_turn
    }

    fn is_sending_comments(&self, _: &str) -> bool {
        false
    }

    fn keep_comment_words(&mut self, key: &str, words: &str) {
        if let Some(comment) = self.reviews.get_mut(key).and_then(|review| review.writing.as_mut()) {
            comment.text = words.into();
        }
    }

    fn keep_writing_comment(&mut self, key: &str) -> Option<u64> {
        let id = self.reviews.get_mut(key)?.keep_writing();
        self.turn += 1;
        self.structure_turn += 1;
        id
    }

    fn stop_writing_comment(&mut self, key: &str) {
        if let Some(review) = self.reviews.get_mut(key) {
            review.writing = None;
            self.turn += 1;
            self.structure_turn += 1;
        }
    }

    fn remove_comment(&mut self, key: &str, id: u64) {
        if let Some(review) = self.reviews.get_mut(key) {
            review.remove(id);
            self.structure_turn += 1;
        }
    }

    fn choose_comment_agent(&mut self, key: &str, agent: RowId) {
        self.reviews.entry(key.into()).or_default().agent = Some(agent);
        self.structure_turn += 1;
    }

    fn sessions(&self) -> &[Session] {
        &[]
    }

    fn watched(&self) -> &Watched {
        &self.watched
    }

    fn active_session_key(&self) -> Option<RowId> {
        None
    }
}

#[test]
fn reopening_a_review_loads_half_written_text_instead_of_overwriting_it_with_empty() {
    let mut store = FakeStore::default();
    store.start_writing("pull\0acme/shop#31", "Check edge discount");

    // Fresh page (empty field) opens the same pull request again.
    let mut field = CommentBox::default();
    let out = field.poll(&mut store, "pull\0acme/shop#31");
    assert!(out.structure_changed);
    assert!(!out.typed);
    assert_eq!(field.words(), "Check edge discount");
    assert_eq!(
        store
            .review("pull\0acme/shop#31")
            .unwrap()
            .writing
            .as_ref()
            .unwrap()
            .text,
        "Check edge discount"
    );
}

#[test]
fn switching_between_two_kept_documents_preserves_each_half_written_draft() {
    let mut store = FakeStore::default();
    store.start_writing("doc\0\0/a.md", "Draft on A");
    store.start_writing("doc\0\0/b.md", "Draft on B");

    // Single shared field starts on B, user types more into B, then switches back to A.
    let mut field = CommentBox::default();
    field.poll(&mut store, "doc\0\0/b.md");
    assert_eq!(field.words(), "Draft on B");

    field.words.replace_text("Draft on B updated");
    let switched = field.poll(&mut store, "doc\0\0/a.md");
    assert!(switched.structure_changed);
    assert_eq!(field.words(), "Draft on A");
    assert_eq!(
        store.review("doc\0\0/a.md").unwrap().writing.as_ref().unwrap().text,
        "Draft on A"
    );
    assert_eq!(
        store.review("doc\0\0/b.md").unwrap().writing.as_ref().unwrap().text,
        "Draft on B updated"
    );

    // User edits A, then returns to B: both drafts stay intact.
    field.words.replace_text("Draft on A updated");
    field.poll(&mut store, "doc\0\0/b.md");
    assert_eq!(field.words(), "Draft on B updated");
    assert_eq!(
        store.review("doc\0\0/a.md").unwrap().writing.as_ref().unwrap().text,
        "Draft on A updated"
    );
}

#[test]
fn typing_a_letter_does_not_flag_structure_changed() {
    let mut store = FakeStore::default();
    store.start_writing("doc\0\0/a.md", "Hi");
    let mut field = CommentBox::default();
    assert!(field.poll(&mut store, "doc\0\0/a.md").structure_changed);

    field.words.replace_text("Hi!");
    let out = field.poll(&mut store, "doc\0\0/a.md");
    assert!(out.typed);
    assert!(!out.structure_changed);
    assert_eq!(
        store.review("doc\0\0/a.md").unwrap().writing.as_ref().unwrap().text,
        "Hi!"
    );
}

#[test]
fn recipient_lookup_is_skipped_without_comments_and_cached_per_data_change() {
    let mut store = FakeStore::default();
    let mut field = CommentBox::default();
    let mut calls = 0usize;

    field.sync_agent(&store, 1, "doc\0\0/a.md", 0, || {
        calls += 1;
        None
    });
    assert_eq!(calls, 0);

    store.start_writing("doc\0\0/a.md", "Note");
    // Still writing only (no saved comments yet -> bar foot is hidden).
    field.sync_agent(&store, 1, "doc\0\0/a.md", 0, || {
        calls += 1;
        None
    });
    assert_eq!(calls, 0);

    store.keep_writing_comment("doc\0\0/a.md");
    field.sync_agent(&store, 1, "doc\0\0/a.md", 0, || {
        calls += 1;
        None
    });
    assert_eq!(calls, 1);

    // Repeated calls with unchanged store/structure/data versions do not re-query.
    field.sync_agent(&store, 1, "doc\0\0/a.md", 0, || {
        calls += 1;
        None
    });
    assert_eq!(calls, 1);

    // Changing store version re-queries once.
    field.sync_agent(&store, 2, "doc\0\0/a.md", 0, || {
        calls += 1;
        None
    });
    assert_eq!(calls, 2);
}

#[test]
fn two_boxes_on_one_review_never_let_an_unchanged_field_erase_a_draft() {
    static TEST_STORE: Slot<FakeStore> = Slot::new();
    static LIST_BOX: Slot<CommentBox> = Slot::new();
    static KEPT_BOX: Slot<CommentBox> = Slot::new();

    let key = "pull\0acme/shop#31";
    let mut app = App::new(&[|builder| {
        builder.slot(&TEST_STORE).slot(&LIST_BOX).slot(&KEPT_BOX);
    }]);
    app[&TEST_STORE].start_writing(key, "");

    // Both the PR list view and the hidden kept PR tab attach to the same open draft.
    assert!(
        CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&LIST_BOX], |a| &mut a[&LIST_BOX]).structure_changed
    );
    assert!(
        CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&KEPT_BOX], |a| &mut a[&KEPT_BOX]).structure_changed
    );

    // User types in the list view; the hidden kept tab still holds its untouched empty field.
    app[&LIST_BOX].words.replace_text("Check edge discount");
    let list_out = CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&LIST_BOX], |a| &mut a[&LIST_BOX]);
    assert!(list_out.typed);
    assert!(!list_out.structure_changed);

    // Polling the hidden kept tab must not overwrite the draft or bump the store version; it pulls the newer words.
    let before_store = app.version(&TEST_STORE);
    let kept_out = CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&KEPT_BOX], |a| &mut a[&KEPT_BOX]);
    assert_eq!(app.version(&TEST_STORE), before_store);
    assert!(!kept_out.typed);
    assert!(kept_out.pulled);
    assert!(!kept_out.structure_changed);
    assert_eq!(app[&KEPT_BOX].words(), "Check edge discount");
    assert_eq!(
        app[&TEST_STORE].review(key).unwrap().writing.as_ref().unwrap().text,
        "Check edge discount"
    );

    // Even if the kept tab is flushed or switches away while the list has newer edits, the draft stays intact.
    app[&LIST_BOX].words.replace_text("Check edge discount again");
    CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&LIST_BOX], |a| &mut a[&LIST_BOX]);
    let before_switch = app.version(&TEST_STORE);
    CommentBox::flush_in(&mut app, &TEST_STORE, |a| &a[&KEPT_BOX], |a| &mut a[&KEPT_BOX]);
    CommentBox::poll_in(
        &mut app,
        &TEST_STORE,
        "pull\0acme/shop#32",
        |a| &a[&KEPT_BOX],
        |a| &mut a[&KEPT_BOX],
    );
    assert_eq!(app.version(&TEST_STORE), before_switch);
    assert_eq!(
        app[&TEST_STORE].review(key).unwrap().writing.as_ref().unwrap().text,
        "Check edge discount again"
    );
}

#[test]
fn idle_poll_leaves_store_version_and_agent_cache_untouched() {
    static TEST_STORE: Slot<FakeStore> = Slot::new();
    static TEST_BOX: Slot<CommentBox> = Slot::new();

    let key = "doc\0\0/plan.md";
    let mut app = App::new(&[|builder| {
        builder.slot(&TEST_STORE).slot(&TEST_BOX);
    }]);
    app[&TEST_STORE].start_writing(key, "Saved note");
    app[&TEST_STORE].keep_writing_comment(key);
    app[&TEST_STORE].start_writing(key, "In progress");

    let mut lookups = 0usize;
    CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&TEST_BOX], |a| &mut a[&TEST_BOX]);
    CommentBox::sync_agent_in(
        &mut app,
        &TEST_STORE,
        key,
        1,
        |a| &a[&TEST_BOX],
        |a| &mut a[&TEST_BOX],
        |_| {
            lookups += 1;
            None
        },
    );
    assert_eq!(lookups, 1);

    let store_version = app.version(&TEST_STORE);
    let box_version = app.version(&TEST_BOX);
    for _ in 0..3 {
        let out = CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&TEST_BOX], |a| &mut a[&TEST_BOX]);
        assert!(!out.any());
        CommentBox::flush_in(&mut app, &TEST_STORE, |a| &a[&TEST_BOX], |a| &mut a[&TEST_BOX]);
        CommentBox::sync_agent_in(
            &mut app,
            &TEST_STORE,
            key,
            1,
            |a| &a[&TEST_BOX],
            |a| &mut a[&TEST_BOX],
            |_| {
                lookups += 1;
                None
            },
        );
    }
    assert_eq!(app.version(&TEST_STORE), store_version);
    assert_eq!(app.version(&TEST_BOX), box_version);
    assert_eq!(lookups, 1);

    // Editing the field does write once; the next idle poll again leaves the store version alone.
    app[&TEST_BOX].words.replace_text("In progress!");
    let edited = CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&TEST_BOX], |a| &mut a[&TEST_BOX]);
    assert!(edited.typed);
    let after_edit = app.version(&TEST_STORE);
    assert!(after_edit > store_version);
    assert!(!CommentBox::poll_in(&mut app, &TEST_STORE, key, |a| &a[&TEST_BOX], |a| &mut a[&TEST_BOX]).any());
    assert_eq!(app.version(&TEST_STORE), after_edit);
}

#[test]
fn throttled_poll_matches_draft_cadence_and_flushes_immediately_on_switch() {
    static TEST_STORE: Slot<FakeStore> = Slot::new();
    static TEST_BOX: Slot<CommentBox> = Slot::new();

    let key_a = "doc\0\0/a.html";
    let key_b = "doc\0\0/b.html";
    let mut app = App::new(&[|builder| {
        builder.slot(&TEST_STORE).slot(&TEST_BOX);
    }]);
    app[&TEST_STORE].start_writing(key_a, "");
    app[&TEST_STORE].start_writing(key_b, "");

    let mut tx = Tx::default();
    let never = |_: &App, _: Duration| -> Box<dyn Fn() -> bool> { Box::new(|| false) };

    // Initial load attaches to key_a cleanly.
    let init = CommentBox::poll_throttled_in(
        &mut app,
        &TEST_STORE,
        key_a,
        1.0,
        &mut tx,
        never,
        |a| &a[&TEST_BOX],
        |a| &mut a[&TEST_BOX],
    );
    assert!(init.structure_changed);
    assert!(app[&TEST_BOX].is_settled(&app[&TEST_STORE]));

    // Typing does not touch Store before SAVE_DELAY (0.6 s).
    let version = app.version(&TEST_STORE);
    app[&TEST_BOX].words.replace_text("Short");
    let first = CommentBox::poll_throttled_in(
        &mut app,
        &TEST_STORE,
        key_a,
        1.0,
        &mut tx,
        never,
        |a| &a[&TEST_BOX],
        |a| &mut a[&TEST_BOX],
    );
    assert!(!first.any());
    assert_eq!(app.version(&TEST_STORE), version);
    assert!(!app[&TEST_BOX].is_settled(&app[&TEST_STORE]));
    assert_eq!(
        app[&TEST_STORE].review(key_a).unwrap().writing.as_ref().unwrap().text,
        ""
    );

    // More typing before 1.6 s still leaves Store untouched.
    app[&TEST_BOX].words.replace_text("Shorter headline.");
    let mid = CommentBox::poll_throttled_in(
        &mut app,
        &TEST_STORE,
        key_a,
        1.5,
        &mut tx,
        never,
        |a| &a[&TEST_BOX],
        |a| &mut a[&TEST_BOX],
    );
    assert!(!mid.any());
    assert_eq!(app.version(&TEST_STORE), version);

    // At t = 1.6 s (SAVE_DELAY reached), words flush once.
    let flushed = CommentBox::poll_throttled_in(
        &mut app,
        &TEST_STORE,
        key_a,
        1.6,
        &mut tx,
        never,
        |a| &a[&TEST_BOX],
        |a| &mut a[&TEST_BOX],
    );
    assert!(flushed.typed);
    assert!(app[&TEST_BOX].is_settled(&app[&TEST_STORE]));
    assert_eq!(
        app[&TEST_STORE].review(key_a).unwrap().writing.as_ref().unwrap().text,
        "Shorter headline."
    );

    // Next edit waits for SAVE_INTERVAL (1.0 s since last flush at 1.6 -> due 2.6 s, not 2.3 s).
    let after_first_flush = app.version(&TEST_STORE);
    app[&TEST_BOX].words.replace_text("Shorter headline!");
    CommentBox::poll_throttled_in(
        &mut app,
        &TEST_STORE,
        key_a,
        1.7,
        &mut tx,
        never,
        |a| &a[&TEST_BOX],
        |a| &mut a[&TEST_BOX],
    );
    CommentBox::poll_throttled_in(
        &mut app,
        &TEST_STORE,
        key_a,
        2.3,
        &mut tx,
        never,
        |a| &a[&TEST_BOX],
        |a| &mut a[&TEST_BOX],
    );
    assert_eq!(app.version(&TEST_STORE), after_first_flush);

    // Switching to key_b flushes key_a immediately without waiting for 2.6 s.
    let switched = CommentBox::poll_throttled_in(
        &mut app,
        &TEST_STORE,
        key_b,
        2.4,
        &mut tx,
        never,
        |a| &a[&TEST_BOX],
        |a| &mut a[&TEST_BOX],
    );
    assert!(switched.structure_changed);
    assert_eq!(
        app[&TEST_STORE].review(key_a).unwrap().writing.as_ref().unwrap().text,
        "Shorter headline!"
    );
    assert!(app[&TEST_BOX].is_settled(&app[&TEST_STORE]));
}
