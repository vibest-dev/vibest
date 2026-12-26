//! The store over a vibestd played from memory, for the tests of what the window shows.

use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use tokio::runtime::Handle;
use tokio::sync::Notify;
use vibest_client::cores::Cores;
use vibest_client::exec::Exec;
use vibest_client::fake::FakeVibestd;
use vibest_client::live::Live;
use vibest_client::store::Store;
use vibest_client::work::Work;

/// What the jobs of a window run on, and what they wake.
pub fn work() -> (Work, Arc<Notify>) {
    let woken = Arc::new(Notify::new());
    let wake = woken.clone();
    (Work::new(Handle::current(), Arc::new(move || wake.notify_one())), woken)
}

/// Ticks as the window does, each time something wakes it, until `tick` says that it is done.
pub async fn until(woken: &Notify, mut tick: impl FnMut() -> bool) {
    let ticks = async {
        while !tick() {
            woken.notified().await;
        }
    };
    tokio::time::timeout(Duration::from_secs(5), ticks)
        .await
        .expect("it never came");
}

/// The store over a played vibestd and what runs programs, once its projects and sessions are there, and what wakes it.
pub async fn store_running(vibestd: &FakeVibestd, exec: Exec) -> (Store, Arc<Notify>) {
    vibestd.data().otherwise = Some(json!({ "_tag": "NoAnswer", "message": "" }));
    let (work, woken) = work();
    let (live, snapshots) = Live::new(vibestd.client(), Duration::from_secs(3600), Arc::default());
    let news = live.news();
    tokio::spawn(live.run());
    let cores = Cores::new(|_| None);
    let mut store = Store::new(snapshots, vibestd.client(), cores, exec, work);
    store.follow_news(news);
    until(&woken, || {
        if store.has_news() {
            store.poll();
        }
        // The projects can come before the sessions; the word on the connection goes when both are there.
        !store.groups().is_empty() && store.snapshot().state.note.is_empty()
    })
    .await;
    (store, woken)
}
