//! A live page beside an opened picture.

use rune::Runtime;
use vibest_kernel::App;

use super::WEB;
use super::tests::{focus_fixture, open_html_tab};

#[tokio::test]
async fn a_live_page_is_off_the_window_while_a_picture_is_open() {
    let vibestd = focus_fixture();
    let (mut rt, _woken, _file, id) = open_html_tab(&vibestd).await;
    let place = |rt: &mut Runtime<App>| {
        rt.elements()
            .into_iter()
            .find(|el| el.key.as_deref() == Some("page-standin"))
            .map(|el| el.rect)
    };
    rt.frame(1.0);
    let before = place(&mut rt);
    assert!(before.is_some());

    let image = vibest_ui::tile::rgba_image(&rt.state, 1, 1, 1, vec![255; 4].into()).expect("image");
    vibest_ui::picture::open(&mut rt.state, image);
    rt.frame(1.1);
    assert!(place(&mut rt).is_none());

    vibest_ui::picture::close(&mut rt.state);
    rt.frame(1.2);
    assert_eq!(place(&mut rt), before);
    assert_eq!(rt.state[&WEB].live[&id].page.stand_in().reloads, 0);
}
