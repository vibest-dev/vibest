//! Work off the window's thread. The window never waits: it starts a job, is woken when the job has ended, and takes what
//! the job found on its next tick.

use std::sync::Arc;
use std::time::Duration;

use tokio::runtime::Handle;
use tokio::sync::{mpsc, oneshot, watch};
use tokio::task::AbortHandle;

/// Wakes the window from any thread. Rune's `Waker` is one.
pub type Wake = Arc<dyn Fn() + Send + Sync>;

/// Cheap to clone. Its jobs run where vibestd is watched.
#[derive(Clone)]
pub struct Work {
    runtime: Handle,
    wake: Wake,
}

impl Work {
    pub fn new(runtime: Handle, wake: Wake) -> Self {
        Self { runtime, wake }
    }

    /// Starts work that ends with what it found, such as a call of `vibest_api::Client` or a program of `Exec`.
    pub fn start<T: Send + 'static>(&self, work: impl Future<Output = T> + Send + 'static) -> Job<T> {
        let (done, answer) = oneshot::channel();
        let wake = self.wake.clone();
        let task = self.runtime.spawn(async move {
            if done.send(work.await).is_ok() {
                wake();
            }
        });
        Job {
            answer,
            task: Some(task.abort_handle()),
        }
    }

    /// Starts a one-shot timer that wakes the window after `delay`.
    pub fn after(&self, delay: Duration) -> Job<()> {
        self.start(async move { tokio::time::sleep(delay).await })
    }

    /// Starts a one-shot timer and returns a read-only readiness probe that aborts the timer when dropped.
    pub fn after_ready(&self, delay: Duration) -> Box<dyn Fn() -> bool> {
        let job = self.after(delay);
        Box::new(move || job.is_ready())
    }

    /// Starts work that yields items over time and wakes the window on each one. Dropped, it stops.
    pub fn stream<T, F>(&self, work: impl FnOnce(StreamSender<T>) -> F) -> StreamJob<T>
    where
        T: Send + 'static,
        F: Future<Output = ()> + Send + 'static,
    {
        let (tx, rx) = mpsc::unbounded_channel();
        let sender = StreamSender {
            tx,
            wake: self.wake.clone(),
        };
        let task = self.runtime.spawn(work(sender));
        StreamJob {
            items: rx,
            task: task.abort_handle(),
        }
    }

    pub(crate) fn wake(&self) -> Wake {
        self.wake.clone()
    }

    /// Starts work that goes on by itself and wakes the window when it has something to say.
    pub(crate) fn follow(&self, work: impl FnOnce(Wake) -> BoxedWork) {
        drop(self.runtime.spawn(work(self.wake.clone())));
    }
}

/// Work that is done one after the other, in the order it was put in.
#[derive(Default)]
pub(crate) struct Queue(Option<oneshot::Receiver<()>>);

impl Queue {
    /// This work, which begins when all that was put in before it is over.
    pub(crate) fn put<W: Future>(&mut self, work: W) -> impl Future<Output = W::Output> + use<W> {
        let (done, over) = oneshot::channel();
        let before = self.0.replace(over);
        async move {
            if let Some(before) = before {
                // Nothing is ever sent: the one before lets go of its end.
                before.await.ok();
            }
            let found = work.await;
            drop(done);
            found
        }
    }
}

type BoxedWork = std::pin::Pin<Box<dyn Future<Output = ()> + Send>>;

/// Work that was started, for the one who waits for its answer. Dropped, it stops, unless its maker says otherwise.
#[must_use = "a job may stop when it is dropped; see detach"]
pub struct Job<T> {
    answer: oneshot::Receiver<T>,
    task: Option<AbortHandle>,
}

impl<T> Job<T> {
    /// A job that nothing stops, and where its answer goes.
    pub(crate) fn answered() -> (oneshot::Sender<T>, Self) {
        let (done, answer) = oneshot::channel();
        (done, Self { answer, task: None })
    }

    /// Whether `take` gives something. A slot is read for this and changed only then.
    pub fn is_ready(&self) -> bool {
        !self.answer.is_empty()
    }

    /// What the work found, once: None while it runs, and after it was taken.
    pub fn take(&mut self) -> Option<T> {
        self.answer.try_recv().ok()
    }

    /// Lets the work go on to its end, and what it finds go.
    pub fn detach(mut self) {
        self.task = None;
    }
}

impl<T> Drop for Job<T> {
    fn drop(&mut self) {
        if let Some(task) = &self.task {
            task.abort();
        }
    }
}

/// Sends items into a [`StreamJob`] and wakes the window after each one.
pub struct StreamSender<T> {
    tx: mpsc::UnboundedSender<T>,
    wake: Wake,
}

impl<T> StreamSender<T> {
    pub fn send(&self, item: T) -> bool {
        if self.tx.send(item).is_ok() {
            (self.wake)();
            true
        } else {
            false
        }
    }
}

/// Work that yields items over time, for the one who polls it. Dropped, it stops.
#[must_use = "a streaming job stops when it is dropped"]
pub struct StreamJob<T> {
    items: mpsc::UnboundedReceiver<T>,
    task: AbortHandle,
}

impl<T> StreamJob<T> {
    pub fn has_news(&self) -> bool {
        !self.items.is_empty()
    }

    pub fn drain(&mut self) -> Vec<T> {
        let mut out = vec![];
        while let Ok(item) = self.items.try_recv() {
            out.push(item);
        }
        out
    }
}

impl<T> Drop for StreamJob<T> {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// How long an answer may take before the window says that it is still waiting.
const PATIENCE: Duration = Duration::from_millis(200);

/// Tells when something that was asked for takes long.
#[derive(Default)]
pub enum Patience {
    #[default]
    Unasked,
    Counting(Job<()>),
    Over,
}

impl Patience {
    pub fn new(work: &Work) -> Self {
        Self::Counting(work.start(async { tokio::time::sleep(PATIENCE).await }))
    }

    /// Whether `poll` has something to do.
    pub fn has_news(&self) -> bool {
        matches!(self, Self::Counting(job) if job.is_ready())
    }

    pub fn poll(&mut self) {
        if self.has_news() {
            *self = Self::Over;
        }
    }

    pub fn is_over(&self) -> bool {
        matches!(self, Self::Over)
    }
}

/// Single-value broadcast cell whose changes async jobs can wait on without polling.
pub struct Watch<T>(watch::Sender<T>);

/// Reader side of a [`Watch`] that can await a condition.
pub struct Watcher<T>(watch::Receiver<T>);

impl<T> Watch<T> {
    pub fn new(initial: T) -> Self {
        Self(watch::channel(initial).0)
    }

    pub fn with<R>(&self, f: impl FnOnce(&T) -> R) -> R {
        f(&self.0.borrow())
    }

    pub fn update(&self, f: impl FnOnce(&mut T)) {
        self.0.send_modify(f);
    }

    pub fn watch(&self) -> Watcher<T> {
        Watcher(self.0.subscribe())
    }
}

impl<T: Clone> Watcher<T> {
    pub async fn wait_until(&mut self, predicate: impl FnMut(&T) -> bool) -> Option<T> {
        self.0.wait_for(predicate).await.ok().map(|guard| guard.clone())
    }
}

/// Runs what blocks its thread on one that may be blocked.
pub(crate) async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    let done = tokio::task::spawn_blocking(work).await;
    done.unwrap_or_else(|error| std::panic::resume_unwind(error.into_panic()))
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    #[tokio::test]
    async fn work_that_was_put_in_later_waits_for_what_was_put_in_before() {
        let (mut queue, done) = (Queue::default(), RefCell::new(vec![]));
        let slow = queue.put(async {
            tokio::task::yield_now().await;
            done.borrow_mut().push("picture");
        });
        let quick = queue.put(async { done.borrow_mut().push("words") });
        tokio::join!(quick, slow);
        assert_eq!(*done.borrow(), ["picture", "words"]);
    }
}
