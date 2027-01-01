//! The comments on the shown changes, which go to an agent in one message, and the files the person has seen.
//! Reviews themselves live in `Store` (`"reviews"` in state.json), shared with pull requests and documents.

use std::collections::{HashMap, HashSet};

use vibest_state::changes::{GroupKind, Selection, kept_selection};
use vibest_state::comments::{Comment, Lines, Place, Review, Seen, Subject, message, version};
use vibest_state::identity::RowId;
use vibest_state::model::Session;

use super::{ChangesPage, Patches};
use crate::changes::{Read, read};
use crate::store::Store;

#[derive(Default)]
pub(super) struct Comments {
    /// The `Read::key` of the review on screen; empty without one.
    pub(super) branch: String,
    /// Where the lines of its comments are, by number; without those whose lines changed.
    pub(super) places: HashMap<u64, Place>,
    pub(super) sent_turn: u64,
}

impl Comments {
    pub fn leave(&mut self) {
        self.branch.clear();
        self.places.clear();
    }

    /// Goes to the review of this branch, and finds the lines of its comments in these patches.
    pub fn follow(&mut self, store: &Store, branch: String, patches: &Patches) {
        self.branch = branch;
        let review = store.review(&self.branch).into_iter();
        let places = review.flat_map(Review::all);
        self.places = places
            .filter_map(|comment| Some((comment.id, place(comment, patches)?)))
            .collect();
    }

    /// Whether the review of this branch is about a file that has no patch here.
    pub fn misses(&self, store: &Store, read: &Read, patches: &Patches) -> bool {
        let files = reviewed(store.review(&read.key()), read);
        files.iter().any(|file| !patches.contains_key(file))
    }

    /// Takes the mark from the files that are not what the person saw any more, and drops sent comments without unsent
    /// edits once their file is in none of the groups that were just read. The same change keeps a seen mark in the
    /// group it moved to, as when it is staged. What is not committed is in the folder alone, so a branch that is read
    /// without one tells nothing about it.
    pub fn forget_seen(&self, store: &mut Store, read: &Read, patches: &Patches) {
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
        let Some(review) = store.review(&self.branch) else {
            return;
        };
        let seen: Vec<Seen> = review.seen.iter().filter_map(now).collect();
        let files: HashSet<&str> = read
            .groups
            .iter()
            .flat_map(|group| &group.files)
            .map(|file| file.path.as_str())
            .collect();
        let gone: Vec<u64> = review
            .comments
            .iter()
            .filter(|comment| {
                !comment.is_unsent()
                    && review.writing.as_ref().is_none_or(|writing| writing.id != comment.id)
                    && comment.line_anchor().is_some_and(|line| {
                        let told = folder || line.group == Some(GroupKind::Commits);
                        told && !files.contains(line.path.as_str())
                    })
            })
            .map(|comment| comment.id)
            .collect();
        if seen != review.seen {
            store.change_review(&self.branch, |review| review.seen = seen);
        }
        for id in gone {
            store.remove_comment(&self.branch, id);
        }
    }

    pub(super) fn keep_writing(&mut self, store: &mut Store) {
        let new = store.keep_writing_comment(&self.branch);
        if let Some(place) = self.places.remove(&0)
            && let Some(id) = new
        {
            self.places.insert(id, place);
        }
    }
}

/// The files whose patches a review needs: those that are seen and those with comments, in each group they are in.
pub(super) fn reviewed(review: Option<&Review>, read: &Read) -> HashSet<Selection> {
    let Some(review) = review else {
        return HashSet::new();
    };
    let commented = review
        .all()
        .filter_map(|comment| comment.line_anchor())
        .map(|line| line.path.as_str());
    let about: HashSet<&str> = commented
        .chain(review.seen.iter().map(|seen| seen.file.path.as_str()))
        .collect();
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
    let of_file = patches.iter().filter(|(file, _)| file.path == comment.path());
    comment.place(of_file.map(|(file, patch)| (file.group, patch.as_str())).collect())
}

impl ChangesPage {
    /// The review key of the shown branch.
    pub fn review_key(&self) -> &str {
        &self.comments.branch
    }

    /// What is said about the branch on screen, and what was seen of it.
    pub fn review<'a>(&self, store: &'a Store) -> Option<&'a Review> {
        store.review(&self.comments.branch)
    }

    /// The comment in the editor.
    pub fn writing<'a>(&self, store: &'a Store) -> Option<&'a Comment> {
        self.review(store)?.writing.as_ref()
    }

    /// Where the lines of a comment are now. None when they changed.
    pub fn place(&self, comment: &Comment) -> Option<&Place> {
        self.comments.places.get(&comment.id)
    }

    pub fn places(&self) -> &HashMap<u64, Place> {
        &self.comments.places
    }

    /// How many unsent comments a file has.
    pub fn comments_on(&self, store: &Store, file: &Selection) -> usize {
        let comments = self.review(store).into_iter().flat_map(|review| &review.comments);
        let group = |comment: &Comment| {
            self.place(comment)
                .and_then(Place::lines)
                .and_then(|(group, _)| group)
                .or_else(|| comment.line_anchor().and_then(|line| line.group))
        };
        comments
            .filter(|comment| comment.path() == file.path && comment.is_unsent() && group(comment) == Some(file.group))
            .count()
    }

    pub fn is_seen(&self, store: &Store, file: &Selection) -> bool {
        self.review(store)
            .is_some_and(|review| review.seen.iter().any(|seen| seen.file == *file))
    }

    /// Marks the file on screen as seen, as it is there, or takes the mark away.
    pub fn toggle_seen(&mut self, store: &mut Store) {
        let Some(file) = self.shown.clone().filter(|_| !self.patch.is_empty()) else {
            return;
        };
        let (seen, version) = (self.is_seen(store, &file), version(&self.patch));
        store.change_review(&self.comments.branch, |review| match seen {
            true => review.seen.retain(|seen| seen.file != file),
            false => review.seen.push(Seen { file, version }),
        });
    }

    /// Opens the editor at these lines of the file on screen.
    pub fn write_on(&mut self, store: &mut Store, lines: Lines) {
        let comment = self
            .shown
            .clone()
            .and_then(|file| Comment::on(file, lines, &self.patch));
        let Some(comment) = comment else { return };
        let Some(anchor) = comment.line_anchor() else { return };
        let place = Place::Lines {
            group: anchor.group,
            lines: anchor.lines,
        };
        self.comments.keep_writing(store);
        let session = self.agent(store).map(Session::key);
        store.write_comment(&self.comments.branch, comment);
        store.note_comment_session(&self.comments.branch, session);
        self.comments.places.insert(0, place);
    }

    /// Opens the editor with a comment, at its lines.
    pub fn edit_comment(&mut self, store: &mut Store, number: u64) {
        self.comments.keep_writing(store);
        store.edit_comment(&self.comments.branch, number);
        self.show_comment(store, number);
    }

    /// The text in the editor, as far as it is written.
    pub fn keep_words(&self, store: &mut Store, words: &str) {
        store.keep_comment_words(&self.comments.branch, words);
    }

    /// Takes the comment out of the editor into the list.
    pub fn keep_writing(&mut self, store: &mut Store) {
        self.comments.keep_writing(store);
    }

    pub fn stop_writing(&self, store: &mut Store) {
        store.stop_writing_comment(&self.comments.branch);
    }

    pub fn remove_comment(&self, store: &mut Store, number: u64) {
        store.remove_comment(&self.comments.branch, number);
    }

    /// Opens the file of a comment.
    pub fn show_comment(&mut self, store: &Store, number: u64) {
        let comment = self.review(store).and_then(|review| review.get(number));
        let Some((read, comment)) = self.read.as_ref().zip(comment) else {
            return;
        };
        let Some(anchor) = comment.line_anchor() else { return };
        let group = self
            .place(comment)
            .and_then(Place::lines)
            .and_then(|(group, _)| group)
            .or(anchor.group)
            .unwrap_or(GroupKind::Unstaged);
        let file = Selection {
            group,
            path: anchor.path.clone(),
        };
        let found = kept_selection(&read.groups, Some(&file)).filter(|found| found.path == file.path);
        if found.is_some() && found != self.open {
            self.open = found;
            self.load(store);
        }
    }

    /// The session that gets the comments: the chosen one, else the worker of the open worktree, else the open conversation.
    pub fn agent<'a>(&self, store: &'a Store) -> Option<&'a Session> {
        store.comment_agent(&self.comments.branch, self.worker(store).or(store.session()))
    }

    pub fn choose_agent(&self, store: &mut Store, session: RowId) {
        store.choose_comment_agent(&self.comments.branch, session);
    }

    pub fn is_sending(&self, store: &Store) -> bool {
        store.is_sending_comments(&self.comments.branch)
    }

    /// Sends the comments that are new or were edited since the last time.
    /// Refuses to send while another comment is still open in the editor.
    pub fn send_comments(&mut self, store: &mut Store) {
        let (Some(target), Some(review), Some(agent)) = (
            self.target.clone(),
            self.review(store).cloned(),
            self.agent(store).cloned(),
        ) else {
            return;
        };
        if review.writing.is_some() {
            return;
        }
        let went = review.unsent();
        if went.is_empty() || self.is_sending(store) {
            return;
        }
        let exec = store.exec().clone();
        let branch = self.comments.branch.clone();
        let send_branch = branch.clone();
        store.send_comments(branch, &agent, async move {
            // Once more, so that the message names the lines as they are now.
            let read = read(&exec, &target).await?;
            if read.key() != send_branch {
                return Err("Another branch is checked out now".into());
            }
            let patches = read.patches(&exec, reviewed(Some(&review), &read)).await?;
            let placed: Vec<_> = went.iter().map(|comment| place(comment, &patches)).collect();
            let refs: Vec<_> = went.iter().zip(placed.iter().map(Option::as_ref)).collect();
            let text = message(
                Subject::Branch {
                    branch: &read.branch.name,
                    folder: &read.branch.path,
                },
                &refs,
            );
            Ok((went, text))
        });
    }
}
