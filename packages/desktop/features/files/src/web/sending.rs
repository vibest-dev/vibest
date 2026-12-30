//! Sending unsent comments for any open file (text, Markdown, or live HTML page), waiting for any in-flight page
//! screenshots, checking the shared 25 MB attachment limit, and forwarding one ordinary message through `ReviewStore`.

use std::sync::Arc;

use vibest_client::preview::{Content, read_file};
use vibest_client::store::{STORE, doc_review_key};
use vibest_client::work::Watcher;
use vibest_kernel::App;
use vibest_state::comments::{Comment, PageElement, PageRect, Place, document_message};
use vibest_state::composer::{Attached, FILES_LIMIT, Letter, attach};
use vibest_ui::comments::{self, ReviewStore};

use super::bar;
use super::marks::{self, PictureSnapshot, PictureState};
use crate::preview::Target;

struct PageSendInfo {
    is_gone: bool,
    rx: Option<Watcher<PictureSnapshot>>,
}

struct SettledPage {
    about: Option<PageElement>,
    picture: PictureState,
    is_gone: bool,
}

/// Sends all unsent comments for `target`'s open file to the resolved/chosen agent as one ordinary message.
///
/// Waits for any page screenshots still being captured; screenshots that could not be taken are omitted cleanly from
/// both attachments and message headers. If the combined screenshots exceed 25 MB, refuses with the same message as
/// the conversation composer and keeps all comments unsent.
pub(crate) fn send_comments(app: &mut App, target: Target) {
    let Some(file) = target.file(app).cloned() else {
        return;
    };
    let key = doc_review_key(&file);
    if app[&STORE].is_sending_comments(&key) || app[&STORE].review(&key).is_some_and(|review| review.writing.is_some())
    {
        return;
    }
    let Some(agent) = target.agent(app).cloned() else {
        return;
    };
    let went = app[&STORE].review(&key).map_or(vec![], |review| review.unsent());
    if went.is_empty() {
        return;
    }
    let loaded = match target.preview(app).content() {
        Content::Text { text, document } => Some((text.clone(), document.clone())),
        _ => None,
    };
    let page_infos: Vec<Option<PageSendInfo>> = went
        .iter()
        .map(|comment| {
            let page = comment.page()?;
            Some(PageSendInfo {
                is_gone: marks::is_gone(app, page.mark_id),
                rx: marks::subscribe(app, page.mark_id),
            })
        })
        .collect();
    let exec = app[&STORE].exec().clone();
    let agent_name = {
        let store = &app[&STORE];
        comments::agent_name(store.sessions_for_session(&agent), store.watched(), &agent).0
    };
    bar::note_sending(app, key.clone(), agent_name);

    app[&STORE].send_comments_with_files(key, &agent, async move {
        let mut settled: Vec<Option<SettledPage>> = Vec::with_capacity(went.len());
        for info in page_infos {
            match info {
                None => settled.push(None),
                Some(PageSendInfo { is_gone, rx }) => {
                    let snap = match rx {
                        Some(mut rx) => {
                            rx.wait_until(|snap| !matches!(snap.picture, PictureState::Pending))
                                .await
                        }
                        None => None,
                    };
                    match snap {
                        Some(snap) => settled.push(Some(SettledPage {
                            about: snap.about,
                            picture: snap.picture,
                            is_gone,
                        })),
                        None => settled.push(Some(SettledPage {
                            about: None,
                            picture: PictureState::Failed,
                            is_gone,
                        })),
                    }
                }
            }
        }

        let (body, doc) = match read_file(&exec, &file).await {
            Content::Text { text, document } => (text, document),
            Content::Unread(why) => return Err(why),
            _ => loaded.unwrap_or_default(),
        };

        let mut comments = went;
        let (files, picture_names) = collect_pictures(&mut comments, &settled)?;

        let places: Vec<Option<Place>> = comments
            .iter()
            .zip(&settled)
            .map(|(comment, info)| match info {
                Some(SettledPage { is_gone: false, .. }) => Some(Place::Page(PageRect::default())),
                Some(SettledPage { is_gone: true, .. }) => None,
                None => comment.place_in_text(&body, doc.as_deref()),
            })
            .collect();

        let entries: Vec<_> = comments
            .iter()
            .zip(places.iter().map(Option::as_ref))
            .zip(picture_names.iter().map(Option::as_deref))
            .map(|((comment, place), picture)| (comment, place, picture))
            .collect();
        let text = document_message(&file.path, &body, &entries);
        Ok((comments, Letter { text, files }))
    });
}

fn collect_pictures(
    comments: &mut [Comment],
    settled: &[Option<SettledPage>],
) -> Result<(Vec<Attached>, Vec<Option<String>>), String> {
    let mut files = Vec::new();
    let mut names = Vec::with_capacity(comments.len());
    for (comment, info) in comments.iter_mut().zip(settled) {
        let Some(SettledPage { about, picture, .. }) = info else {
            names.push(None);
            continue;
        };
        if let Some(page) = comment.page_mut()
            && page.about.is_none()
            && let Some(about) = about.clone()
        {
            page.about = Some(about);
        }
        match picture {
            PictureState::Ready(bytes) => {
                let name = format!("comment-{}.png", comment.id);
                attach_picture(&mut files, name.clone(), Arc::clone(bytes))?;
                names.push(Some(name));
            }
            PictureState::Pending | PictureState::Failed => names.push(None),
        }
    }
    Ok((files, names))
}

fn attach_picture(files: &mut Vec<Attached>, name: String, bytes: Arc<[u8]>) -> Result<(), String> {
    if bytes.len() > FILES_LIMIT {
        return Err(format!("{name} is larger than 25 MB"));
    }
    attach(
        files,
        Attached {
            name,
            bytes,
            path: None,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pictures_enforce_the_same_25_mb_limit_as_the_conversation_field() {
        let mut files = vec![];
        let half: Arc<[u8]> = vec![0u8; FILES_LIMIT / 2].into();
        assert_eq!(attach_picture(&mut files, "comment-1.png".into(), half.clone()), Ok(()));
        assert_eq!(attach_picture(&mut files, "comment-2.png".into(), half), Ok(()));
        assert_eq!(
            attach_picture(&mut files, "comment-3.png".into(), vec![0u8; 1].into()),
            Err("With comment-3.png the files are larger than 25 MB together".into())
        );

        let mut single = vec![];
        assert_eq!(
            attach_picture(&mut single, "comment-1.png".into(), vec![0u8; FILES_LIMIT + 1].into()),
            Err("comment-1.png is larger than 25 MB".into())
        );
    }
}
