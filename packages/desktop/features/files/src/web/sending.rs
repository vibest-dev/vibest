//! Sending unsent comments for any open file (text, Markdown, or live HTML page), waiting for any in-flight page
//! screenshots, drawing each part's outline and final sequential number at send time, checking the shared 25 MB
//! attachment limit, queueing a second send while one is on its way, and forwarding one ordinary message through
//! `ReviewStore`.

use std::sync::Arc;

use vibest_client::preview::{Content, read_file};
use vibest_client::store::{STORE, doc_review_key};
use vibest_client::work::Watcher;
use vibest_kernel::App;
use vibest_state::comments::{Comment, PageElement, PageRect, Place, document_message};
use vibest_state::composer::{Attached, FILES_LIMIT, Letter, attach};
use vibest_state::model::Session;
use vibest_state::panel_tabs::PanelFile;
use vibest_ui::comments::{self, ReviewStore};
use vibest_ui::marks::{Mark, draw_into_viewport_png};

use super::bar;
use super::marks::{self, BarePicture, PictureSnapshot, PictureState};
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
/// If another message for the same file is already on its way, queues this send to follow as soon as the first one
/// finishes. Waits for any page screenshots still being captured, draws each part's outline and final sequential
/// number onto its bare screenshot at send time, omits failed screenshots cleanly, and enforces the 25 MB limit.
pub(crate) fn send_comments(app: &mut App, target: Target) {
    let Some(file) = target.file(app).cloned() else {
        return;
    };
    let key = doc_review_key(&file);
    if app[&STORE].review(&key).is_some_and(|review| review.writing.is_some()) {
        return;
    }
    let Some(agent) = target.agent(app).cloned() else {
        return;
    };
    let has_unsent = app[&STORE]
        .review(&key)
        .is_some_and(|review| !review.unsent().is_empty());
    if !has_unsent {
        return;
    }
    let loaded = match target.preview(app).content() {
        Content::Text { text, document } => Some((text.clone(), document.clone())),
        _ => None,
    };
    if app[&STORE].is_sending_comments(&key) {
        bar::queue_send(app, key, file, agent.key(), loaded);
        return;
    }
    dispatch_send(app, key, file, agent, loaded);
}

pub(super) fn dispatch_send(
    app: &mut App,
    key: String,
    file: PanelFile,
    agent: Session,
    loaded: Option<(String, Option<String>)>,
) {
    if app[&STORE].is_sending_comments(&key) || app[&STORE].review(&key).is_some_and(|review| review.writing.is_some())
    {
        return;
    }
    let went = app[&STORE].review(&key).map_or(vec![], |review| review.unsent());
    if went.is_empty() {
        return;
    }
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
    for (index, (comment, info)) in comments.iter_mut().zip(settled).enumerate() {
        let number = index + 1;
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
            PictureState::Ready(bare) => {
                let bytes = draw_bare_picture(bare, number);
                let name = format!("comment-{number}.png");
                attach_picture(&mut files, name.clone(), bytes)?;
                names.push(Some(name));
            }
            PictureState::Pending | PictureState::Failed => names.push(None),
        }
    }
    Ok((files, names))
}

fn draw_bare_picture(bare: &BarePicture, number: usize) -> Arc<[u8]> {
    let Some(worn) = &bare.worn else {
        return Arc::clone(&bare.bytes);
    };
    let mark = Mark {
        number,
        rect: bare.rect,
        name: String::new(),
        text: String::new(),
        is_open: false,
        can_widen: false,
    };
    match draw_into_viewport_png(&bare.bytes, worn.size, &mark, &worn.palette, worn.is_dark) {
        Ok(drawn) => Arc::from(drawn),
        Err(_) => Arc::clone(&bare.bytes),
    }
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
    use rune::encode_png_rgba8;
    use vibest_ui::theme::LIGHT;

    use super::*;
    use crate::web::page::Worn;

    fn solid_png(w: u32, h: u32) -> Arc<[u8]> {
        let mut rgba = Vec::with_capacity((w * h * 4) as usize);
        for _ in 0..(w * h) {
            rgba.extend_from_slice(&[250, 250, 250, 255]);
        }
        Arc::from(encode_png_rgba8(w, h, &rgba).expect("encode png"))
    }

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

    #[test]
    fn collect_pictures_draws_sequential_numbers_at_send_time_and_skips_failed() {
        let bare = solid_png(240, 160);
        let worn = Worn {
            palette: LIGHT.clone(),
            is_dark: false,
            zoom: 1.0,
            size: [240.0, 160.0],
        };
        let mut first = Comment::on_page("index.html".into(), 20, [24.0, 24.0]);
        first.id = 2; // Simulates comment #1 having been removed before Send.
        first.text = "Tighter heading".into();
        let mut second = Comment::on_page("index.html".into(), 30, [24.0, 72.0]);
        second.id = 3;
        second.text = "Clarify price".into();
        let mut third = Comment::on_page("index.html".into(), 50, [24.0, 24.0]);
        third.id = 5;
        third.text = "Contrast on button".into();
        let mut comments = vec![first, second, third];

        let settled = vec![
            Some(SettledPage {
                about: None,
                picture: PictureState::Ready(Arc::new(BarePicture {
                    bytes: bare.clone(),
                    rect: [20.0, 20.0, 120.0, 32.0],
                    worn: Some(worn.clone()),
                })),
                is_gone: false,
            }),
            Some(SettledPage {
                about: None,
                picture: PictureState::Failed,
                is_gone: false,
            }),
            Some(SettledPage {
                about: None,
                picture: PictureState::Ready(Arc::new(BarePicture {
                    bytes: bare.clone(),
                    rect: [20.0, 20.0, 120.0, 32.0],
                    worn: Some(worn),
                })),
                is_gone: false,
            }),
        ];

        let (files, names) = collect_pictures(&mut comments, &settled).expect("collect pictures");
        assert_eq!(
            names,
            [Some("comment-1.png".into()), None, Some("comment-3.png".into())]
        );
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].name, "comment-1.png");
        assert_eq!(files[1].name, "comment-3.png");
        assert_ne!(files[0].bytes, bare, "outline and number 1 must be drawn onto bare PNG");
        assert_ne!(files[1].bytes, bare, "outline and number 3 must be drawn onto bare PNG");
        assert_ne!(
            files[0].bytes, files[1].bytes,
            "different final sequential numbers on the same rect must draw distinct badges"
        );
    }
}
