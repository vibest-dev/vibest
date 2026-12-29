//! From the present client, apps/vibest-desktop/crates/app/src/ui/panel/changes/comments.rs at 09dd61352; changed: only
//! what is said and seen of a branch, and the message as one job.
//!
//! The comments on the shown changes, which go to an agent in one message, and the files the person has seen.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde_json::json;
use vibest_api::Target as At;
use vibest_api::types::SessionSendInput;
use vibest_state::changes::{GroupKind, Selection, kept_selection};
use vibest_state::comments::{Comment, Lines, Place, Review, Seen, message, version};
use vibest_state::model::Session;

use super::{ChangesPage, Patches};
use crate::changes::{Read, read};
use crate::store::Store;
use crate::work::Job;

/// The name of the reviews in state.json.
const KEPT: &str = "reviews";

/// By `Read::key`.
pub(super) type Reviews = BTreeMap<String, Review>;
/// The branch a message was about, and the comments in it.
type Sent = (String, Vec<Comment>);

#[derive(Default)]
pub(super) struct Comments {
    /// None until the store said which there were at the last start.
    pub reviews: Option<Reviews>,
    is_unkept: bool,
    /// The one of the review on screen; empty without one.
    branch: String,
    /// Where the lines of its comments are, by number; without those whose lines changed.
    places: HashMap<u64, Place>,
    turn: u64,
    pub sending: Option<Job<Result<Sent, String>>>,
}

impl Comments {
    pub fn load(&mut self, store: &Store) {
        self.reviews.get_or_insert_with(|| store.kept(KEPT).unwrap_or_default());
    }

    fn of(&self, branch: &str) -> Option<&Review> {
        self.reviews.as_ref()?.get(branch)
    }

    pub fn change(&mut self, branch: &str, change: impl FnOnce(&mut Review)) {
        let reviews = self.reviews.get_or_insert_default();
        change(reviews.entry(branch.into()).or_default());
        reviews.retain(|_, review| !review.is_empty());
        self.is_unkept = true;
    }

    fn change_shown(&mut self, change: impl FnOnce(&mut Review)) {
        self.change(&self.branch.clone(), change);
    }

    pub fn leave(&mut self) {
        self.follow(String::new(), &HashMap::new());
    }

    /// Goes to the review of this branch, and finds the lines of its comments in these patches.
    pub fn follow(&mut self, branch: String, patches: &Patches) {
        if self.branch != branch {
            self.branch = branch;
            self.turn += 1;
        }
        let review = self.of(&self.branch).into_iter();
        let places = review.flat_map(Review::all);
        self.places = places
            .filter_map(|comment| Some((comment.id, place(comment, patches)?)))
            .collect();
    }

    /// Whether the review of this branch is about a file that has no patch here.
    pub fn misses(&self, read: &Read, patches: &Patches) -> bool {
        let files = reviewed(self.of(&read.key()), read);
        files.iter().any(|file| !patches.contains_key(file))
    }

    /// Takes the mark from the files that are not what the person saw any more. The same change keeps it in the group it
    /// moved to, as when it is staged. What is not committed is in the folder alone, so a branch that is read without one
    /// tells nothing about it.
    pub fn forget_seen(&mut self, read: &Read, patches: &Patches) {
        let folder = read.branch.reference.is_none();
        let now = |seen: &Seen| {
            let same = |patch: &String| version(patch) == seen.version;
            let told = folder || seen.file.group == GroupKind::Commits;
            if patches.get(&seen.file).filter(|_| told).is_none_or(same) {
                return Some(seen.clone());
            }
            let mut of_file = patches.iter().filter(|(file, _)| file.path == seen.file.path);
            let (file, _) = of_file.find(|(_, patch)| same(patch))?;
            Some(Seen {
                file: file.clone(),
                version: seen.version.clone(),
            })
        };
        let Some(review) = self.of(&self.branch) else { return };
        let seen: Vec<Seen> = review.seen.iter().filter_map(now).collect();
        if seen != review.seen {
            self.change_shown(|review| review.seen = seen);
        }
    }

    /// Puts a comment into the editor. What was being written is kept first.
    fn write(&mut self, comment: Comment) {
        self.keep_writing();
        self.change_shown(|review| review.writing = Some(comment));
        self.turn += 1;
    }

    fn keep_writing(&mut self) {
        if self.of(&self.branch).is_none_or(|review| review.writing.is_none()) {
            return;
        }
        let mut new = None;
        self.change_shown(|review| new = review.keep_writing());
        let place = self.places.remove(&0);
        self.places.extend(new.zip(place));
    }
}

/// The files whose patches a review needs: those that are seen and those with comments, in each group they are in.
pub(super) fn reviewed(review: Option<&Review>, read: &Read) -> HashSet<Selection> {
    let Some(review) = review else {
        return HashSet::new();
    };
    let commented = review.all().map(|comment| &comment.file);
    let about = commented.chain(review.seen.iter().map(|seen| &seen.file));
    let about: HashSet<&str> = about.map(|file| file.path.as_str()).collect();
    let files = read.groups.iter().flat_map(|group| {
        group.files.iter().map(|file| Selection {
            group: group.kind,
            path: file.path.clone(),
        })
    });
    files
        .filter(|file| about.contains(file.path.as_str()))
        .chain(review.seen.iter().map(|seen| seen.file.clone()))
        .collect()
}

fn place(comment: &Comment, patches: &Patches) -> Option<Place> {
    let of_file = patches.iter().filter(|(file, _)| file.path == comment.file.path);
    comment.place(of_file.map(|(file, patch)| (file.group, patch.as_str())).collect())
}

impl ChangesPage {
    /// What is said about the branch on screen, and what was seen of it.
    pub fn review(&self) -> Option<&Review> {
        self.comments.of(&self.comments.branch)
    }

    /// The comment in the editor.
    pub fn writing(&self) -> Option<&Comment> {
        self.review()?.writing.as_ref()
    }

    /// Another number each time the editor gets another comment.
    pub fn turn(&self) -> u64 {
        self.comments.turn
    }

    /// Where the lines of a comment are now. None when they changed.
    pub fn place(&self, comment: &Comment) -> Option<&Place> {
        self.comments.places.get(&comment.id)
    }

    /// How many comments a file has.
    pub fn comments_on(&self, file: &Selection) -> usize {
        let comments = self.review().into_iter().flat_map(|review| &review.comments);
        let group = |comment: &Comment| self.place(comment).map_or(comment.file.group, |place| place.group);
        comments
            .filter(|comment| comment.file.path == file.path && group(comment) == file.group)
            .count()
    }

    pub fn is_seen(&self, file: &Selection) -> bool {
        self.review()
            .is_some_and(|review| review.seen.iter().any(|seen| seen.file == *file))
    }

    /// Marks the file on screen as seen, as it is there, or takes the mark away.
    pub fn toggle_seen(&mut self) {
        let Some(file) = self.shown.clone().filter(|_| !self.patch.is_empty()) else {
            return;
        };
        let (seen, version) = (self.is_seen(&file), version(&self.patch));
        self.comments.change_shown(|review| match seen {
            true => review.seen.retain(|seen| seen.file != file),
            false => review.seen.push(Seen { file, version }),
        });
    }

    /// Opens the editor at these lines of the file on screen.
    pub fn write_on(&mut self, lines: Lines) {
        let comment = self
            .shown
            .clone()
            .and_then(|file| Comment::on(file, lines, &self.patch));
        let Some(comment) = comment else { return };
        let place = Place {
            group: comment.file.group,
            lines: comment.lines,
        };
        self.comments.write(comment);
        self.comments.places.insert(0, place);
    }

    /// Opens the editor with a comment, at its lines.
    pub fn edit_comment(&mut self, store: &Store, number: u64) {
        self.comments.keep_writing();
        if let Some(comment) = self.review().and_then(|review| review.get(number)).cloned() {
            self.comments.write(comment);
            self.show_comment(store, number);
        }
    }

    /// The text in the editor, as far as it is written.
    pub fn keep_words(&mut self, words: &str) {
        if self.writing().is_some_and(|comment| comment.text != words) {
            self.comments.change_shown(|review| {
                if let Some(comment) = &mut review.writing {
                    comment.text = words.into();
                }
            });
        }
    }

    /// Takes the comment out of the editor into the list.
    pub fn keep_writing(&mut self) {
        self.comments.keep_writing();
    }

    pub fn stop_writing(&mut self) {
        self.comments.change_shown(|review| review.writing = None);
    }

    pub fn remove_comment(&mut self, number: u64) {
        self.comments.change_shown(|review| review.remove(number));
    }

    /// Opens the file of a comment.
    pub fn show_comment(&mut self, store: &Store, number: u64) {
        let comment = self.review().and_then(|review| review.get(number));
        let Some((read, comment)) = self.read.as_ref().zip(comment) else {
            return;
        };
        let file = Selection {
            group: self.place(comment).map_or(comment.file.group, |place| place.group),
            path: comment.file.path.clone(),
        };
        let found = kept_selection(&read.groups, Some(&file)).filter(|found| found.path == file.path);
        if found.is_some() && found != self.open {
            self.closed = false;
            self.open = found;
            self.load(store);
        }
    }

    /// The session that gets the comments: the chosen one. When none was ever chosen, one that works in the open worktree,
    /// first the one of the open conversation, and without any the open conversation. None when the chosen one is gone.
    pub fn agent<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        if let Some(chosen) = self.review().and_then(|review| review.agent.as_ref()) {
            let mut sessions = store.group().into_iter().flat_map(|group| &group.sessions);
            return sessions.find(|session| session.key() == *chosen);
        }
        self.worker(store).or(store.session())
    }

    pub fn choose_agent(&mut self, session: vibest_state::identity::RowId) {
        self.comments.change_shown(|review| review.agent = Some(session));
    }

    pub fn is_sending(&self) -> bool {
        self.comments.sending.is_some()
    }

    /// Sends the comments that are new or were edited since the last time.
    pub fn send_comments(&mut self, store: &Store) {
        self.keep_writing();
        let (Some(target), Some(review), Some(agent)) = (self.target.clone(), self.review(), self.agent(store)) else {
            return;
        };
        let (review, went) = (review.clone(), review.unsent());
        if went.is_empty() || self.is_sending() {
            return;
        }
        let (to, session) = (At::environment(agent.environment_id()), agent.id().to_string());
        let (exec, client) = (store.exec().clone(), store.client().clone());
        let branch = self.comments.branch.clone();
        self.comments.sending = Some(store.work().start(async move {
            // Once more, so that the message names the lines as they are now.
            let read = read(&exec, &target).await?;
            if read.key() != branch {
                return Err("Another branch is checked out now".into());
            }
            let patches = read.patches(&exec, reviewed(Some(&review), &read)).await?;
            let placed: Vec<_> = went.iter().map(|comment| (comment, place(comment, &patches))).collect();
            let text = message(&read.branch.name, &read.branch.path, &placed);
            let input = serde_json::from_value::<SessionSendInput>(json!({ "text": text }));
            let input = input.map_err(|error| error.to_string())?;
            let sent = client.session_send(&to, &session, &input).await;
            sent.map_err(|error| error.message())?;
            Ok((branch, went))
        }));
    }

    /// Whether the store does not have what was said and seen since `keep`.
    pub fn is_unkept(&self) -> bool {
        self.comments.is_unkept
    }

    /// Lets the store keep what is said and seen over a restart.
    pub fn keep(&mut self, store: &mut Store) {
        self.comments.is_unkept = false;
        store.keep(KEPT, &self.comments.reviews);
    }
}
