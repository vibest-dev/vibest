//! WKWebView in the empty view that Rune keeps in place.

#![allow(unsafe_code, reason = "every call of WebKit is one")]

use std::cell::{Cell, OnceCell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::time::{Duration, Instant};

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{NSObjectProtocol, ProtocolObject};
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, Message, define_class, msg_send};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSApplication,
    NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags, NSImage, NSMenu,
    NSUserInterfaceItemIdentification, NSView,
};
use objc2_foundation::{
    NSData, NSDictionary, NSError, NSHTTPURLResponse, NSObject, NSRect, NSString, NSURL, NSURLRequest, ns_string,
};
use objc2_web_kit::{
    WKContentRuleList, WKContentRuleListStore, WKContentWorld, WKFrameInfo, WKMediaCaptureType, WKNavigation,
    WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate, WKNavigationType, WKPermissionDecision,
    WKScriptMessage, WKScriptMessageHandler, WKSecurityOrigin, WKUIDelegate, WKURLSchemeHandler, WKURLSchemeTask,
    WKUserContentController, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration,
    WKWebsiteDataStore,
};
use rune::raw_window_handle::{HasWindowHandle, RawWindowHandle};
use rune::{NativeView, Waker};

use crate::{Event, HOME, address, kind};

/// The name our script posts to, in the world only it runs in.
const OURS: &str = "vibest";
/// What the page may load: its own files, and what it makes itself.
const POLICY: &str = "default-src vibest-page: data: blob: 'unsafe-inline' 'unsafe-eval'; form-action 'none'; \
     object-src 'none'; base-uri vibest-page:";
/// The same for what the policy does not know, such as a link that is followed or fetched ahead.
const RULES: &str = r#"[
  { "trigger": { "url-filter": ".*" }, "action": { "type": "block" } },
  { "trigger": { "url-filter": "^vibest-page:" }, "action": { "type": "ignore-previous-rules" } },
  { "trigger": { "url-filter": "^data:" }, "action": { "type": "ignore-previous-rules" } },
  { "trigger": { "url-filter": "^blob:" }, "action": { "type": "ignore-previous-rules" } },
  { "trigger": { "url-filter": "^about:" }, "action": { "type": "ignore-previous-rules" } }
]"#;
/// No rule holds for WebRTC, which would reach the network past both.
const NO_CALLS: &str = "for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) delete window[name];";
/// A link counts as pressed by the person this long after they used the page.
const PRESSED: Duration = Duration::from_secs(1);

type Task = Retained<ProtocolObject<dyn WKURLSchemeTask>>;

struct Shared {
    events: RefCell<Vec<Event>>,
    wake: Waker,
    /// The files the page waits for.
    tasks: RefCell<HashMap<u64, Task>>,
    next: Cell<u64>,
    /// When the person last pressed a key or a button in the page.
    used: Cell<Option<Instant>>,
    /// The one address the page may have.
    showing: RefCell<String>,
    /// The rules are in place. Nothing loads before.
    is_ready: Cell<bool>,
}

impl Shared {
    fn tell(&self, event: Event) {
        self.events.borrow_mut().push(event);
        (self.wake)();
    }

    /// Whether the page may go there. A link that the person pressed goes to the app instead.
    fn may_go(&self, action: &WKNavigationAction) -> bool {
        // SAFETY: plain getters of a live object, on the main thread.
        let (target, kind, request) = unsafe { (action.targetFrame(), action.navigationType(), action.request()) };
        let url = request.URL().and_then(|url| url.absoluteString());
        let url = url.map(|url| url.to_string()).unwrap_or_default();
        // SAFETY: as above.
        let is_page = target.as_ref().is_some_and(|frame| unsafe { frame.isMainFrame() });
        if target.is_some() && !is_page {
            return [HOME, "about:", "data:", "blob:"]
                .iter()
                .any(|start| url.starts_with(start));
        }
        if is_page && without_place(&url) == *self.showing.borrow() && kind != WKNavigationType::FormSubmitted {
            return true;
        }
        let is_pressed = self.used.get().is_some_and(|used| used.elapsed() < PRESSED);
        if kind == WKNavigationType::LinkActivated && is_pressed {
            self.tell(Event::Link(url));
        }
        false
    }
}

define_class!(
    // SAFETY: NSObject has no rules for subclasses, and this type has no Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Rc<Shared>]
    #[name = "VibestPageDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl WKScriptMessageHandler for Delegate {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn heard(&self, _: &WKUserContentController, message: &WKScriptMessage) {
            // SAFETY: a plain getter of a live object, on the main thread.
            if let Ok(words) = unsafe { message.body() }.downcast::<NSString>() {
                self.ivars().tell(Event::Said(words.to_string()));
            }
        }
    }

    unsafe impl WKURLSchemeHandler for Delegate {
        #[unsafe(method(webView:startURLSchemeTask:))]
        fn asked(&self, _: &WKWebView, task: &ProtocolObject<dyn WKURLSchemeTask>) {
            let shared = self.ivars();
            let id = shared.next.get();
            shared.next.set(id + 1);
            // SAFETY: a plain getter of a live object, on the main thread.
            let url = unsafe { task.request() }.URL();
            let path = url.and_then(|url| url.path()).map(|path| path.to_string()).unwrap_or_default();
            shared.tasks.borrow_mut().insert(id, task.retain());
            shared.tell(Event::Asked { id, path: path.trim_start_matches('/').into() });
        }

        /// WebKit throws when a task that it stopped is answered.
        #[unsafe(method(webView:stopURLSchemeTask:))]
        fn stopped(&self, _: &WKWebView, task: &ProtocolObject<dyn WKURLSchemeTask>) {
            self.ivars().tasks.borrow_mut().retain(|_, open| !std::ptr::eq(Retained::as_ptr(open), task));
        }
    }

    unsafe impl WKNavigationDelegate for Delegate {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide(
            &self,
            _: &WKWebView,
            action: &WKNavigationAction,
            decide: &DynBlock<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            decide.call((match self.ivars().may_go(action) {
                true => WKNavigationActionPolicy::Allow,
                false => WKNavigationActionPolicy::Cancel,
            },));
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, _: &WKWebView, _: Option<&WKNavigation>) {
            self.ivars().tell(Event::Loaded);
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn died(&self, _: &WKWebView) {
            self.ivars().tell(Event::Failed("The page stopped working. Open it again.".into()));
        }
    }

    unsafe impl WKUIDelegate for Delegate {
        #[unsafe(method(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:))]
        fn wants_camera(
            &self,
            _: &WKWebView,
            _: &WKSecurityOrigin,
            _: &WKFrameInfo,
            _: WKMediaCaptureType,
            decide: &DynBlock<dyn Fn(WKPermissionDecision)>,
        ) {
            decide.call((WKPermissionDecision::Deny,));
        }
    }
);

define_class!(
    // SAFETY: WKWebView may be subclassed, and every override goes on to it.
    #[unsafe(super(WKWebView))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Rc<Shared>]
    #[name = "VibestPageView"]
    struct PageView;

    impl PageView {
        /// The menu bar is asked before the page: it has the keys of our commands, and what Edit has.
        #[unsafe(method(performKeyEquivalent:))]
        fn key_equivalent(&self, event: &NSEvent) -> bool {
            let is_taken = if event.modifierFlags().contains(NSEventModifierFlags::Command) {
                let menu = NSApplication::sharedApplication(self.mtm()).mainMenu();
                menu.is_some_and(|menu| menu.performKeyEquivalent(event))
            } else {
                false
            };
            // SAFETY: the method that is overridden.
            is_taken || unsafe { msg_send![super(self), performKeyEquivalent: event] }
        }

        #[unsafe(method(mouseDown:))]
        fn mouse_down(&self, event: &NSEvent) {
            self.ivars().used.set(Some(Instant::now()));
            // SAFETY: the method that is overridden.
            let _: () = unsafe { msg_send![super(self), mouseDown: event] };
        }

        #[unsafe(method(mouseUp:))]
        fn mouse_up(&self, event: &NSEvent) {
            self.ivars().used.set(Some(Instant::now()));
            // SAFETY: the method that is overridden.
            let _: () = unsafe { msg_send![super(self), mouseUp: event] };
        }

        #[unsafe(method(keyDown:))]
        fn key_down(&self, event: &NSEvent) {
            self.ivars().used.set(Some(Instant::now()));
            // SAFETY: the method that is overridden.
            let _: () = unsafe { msg_send![super(self), keyDown: event] };
        }

        /// The page has nowhere else to go, so its menu does not offer it.
        #[unsafe(method(willOpenMenu:withEvent:))]
        fn will_open_menu(&self, menu: &NSMenu, event: &NSEvent) {
            // SAFETY: the method that is overridden.
            let _: () = unsafe { msg_send![super(self), willOpenMenu: menu, withEvent: event] };
            for item in menu.itemArray().to_vec() {
                let name = item.identifier().map(|name| name.to_string());
                if name.is_some_and(|name| LEAVES.contains(&name.as_str())) {
                    menu.removeItem(&item);
                }
            }
        }
    }
);

const LEAVES: [&str; 9] = [
    "WKMenuItemIdentifierReload",
    "WKMenuItemIdentifierGoBack",
    "WKMenuItemIdentifierGoForward",
    "WKMenuItemIdentifierOpenLink",
    "WKMenuItemIdentifierOpenLinkInNewWindow",
    "WKMenuItemIdentifierOpenImageInNewWindow",
    "WKMenuItemIdentifierOpenFrameInNewWindow",
    "WKMenuItemIdentifierDownloadLinkedFile",
    "WKMenuItemIdentifierDownloadImage",
];

pub struct Page {
    view: Retained<PageView>,
    /// The view holds it weakly.
    _delegate: Retained<Delegate>,
    shared: Rc<Shared>,
}

impl Page {
    /// Puts a page into the slot, with this script of ours in it. The waker is called when it has events.
    pub fn new(slot: &NativeView, script: &str, wake: Waker) -> Option<Self> {
        let mtm = MainThreadMarker::new()?;
        let host = host(slot)?;
        let shared = Rc::new(Shared {
            events: RefCell::default(),
            wake,
            tasks: RefCell::default(),
            next: Cell::new(0),
            used: Cell::new(None),
            showing: RefCell::default(),
            is_ready: Cell::new(false),
        });
        let delegate = Delegate::alloc(mtm).set_ivars(shared.clone());
        // SAFETY: the initializer of NSObject.
        let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
        let config = configuration(mtm, &delegate, script);
        let view = PageView::alloc(mtm).set_ivars(shared.clone());
        let frame: NSRect = host.bounds();
        // SAFETY: the initializer of WKWebView.
        let view: Retained<PageView> = unsafe { msg_send![super(view), initWithFrame: frame, configuration: &*config] };
        // SAFETY: the view holds its delegates weakly, and `Page` keeps them until it lets go.
        unsafe {
            view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
            view.setUIDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        }
        host.addSubview(&view);
        slot.set_occupied(true);
        let page = Self {
            view,
            _delegate: delegate,
            shared,
        };
        page.set_rules(mtm);
        Some(page)
    }

    /// Nothing loads before the rules are there.
    fn set_rules(&self, mtm: MainThreadMarker) {
        let (view, shared) = (self.view.clone(), self.shared.clone());
        let done = RcBlock::new(move |rules: *mut WKContentRuleList, _: *mut NSError| {
            // SAFETY: WebKit gives a live list or none.
            let Some(rules) = (unsafe { rules.as_ref() }) else {
                return shared.tell(Event::Failed("The rules for the page could not be set.".into()));
            };
            // SAFETY: a plain call on live objects, on the main thread.
            unsafe { view.configuration().userContentController().addContentRuleList(rules) };
            shared.is_ready.set(true);
            let showing = shared.showing.borrow().clone();
            if !showing.is_empty() {
                load(&view, &showing);
            }
        });
        // SAFETY: plain calls, on the main thread.
        unsafe {
            if let Some(store) = WKContentRuleListStore::defaultStore(mtm) {
                store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
                    Some(ns_string!("vibest-page")),
                    Some(&NSString::from_str(RULES)),
                    Some(&done),
                );
            }
        }
    }

    /// Shows this file of the folder.
    pub fn open(&self, path: &str) {
        let url = address(path);
        self.shared.showing.borrow_mut().clone_from(&url);
        if self.shared.is_ready.get() {
            load(&self.view, &url);
        }
    }

    /// Loads the page again, and stays where it is scrolled to.
    pub fn reload(&self) {
        // SAFETY: a plain call on a live object, on the main thread.
        unsafe { self.view.reload() };
    }

    /// Gives the page a file it asked for, with its path; None when there is none.
    pub fn answer(&self, id: u64, file: Option<(&str, &[u8])>) {
        let Some(task) = self.shared.tasks.borrow_mut().remove(&id) else {
            return;
        };
        // SAFETY: a plain getter of a live object, on the main thread.
        let Some(url) = unsafe { task.request() }.URL() else {
            return;
        };
        let (code, kind, bytes) = match file {
            Some((path, bytes)) => (200, kind(path), bytes),
            None => (404, "text/plain", &[][..]),
        };
        let (kind, length) = (NSString::from_str(kind), NSString::from_str(&bytes.len().to_string()));
        let headers = NSDictionary::from_slices(
            &[
                ns_string!("Content-Type"),
                ns_string!("Content-Length"),
                ns_string!("Cache-Control"),
                ns_string!("Content-Security-Policy"),
            ],
            &[&*kind, &*length, ns_string!("no-store"), &*NSString::from_str(POLICY)],
        );
        let response = NSHTTPURLResponse::initWithURL_statusCode_HTTPVersion_headerFields(
            NSHTTPURLResponse::alloc(),
            &url,
            code,
            Some(ns_string!("HTTP/1.1")),
            Some(&headers),
        );
        let Some(response) = response else { return };
        // SAFETY: the task is open: WebKit stops one through `stopped`, which takes it out of the tasks.
        unsafe {
            task.didReceiveResponse(&response);
            task.didReceiveData(&NSData::with_bytes(bytes));
            task.didFinish();
        }
    }

    pub fn has_events(&self) -> bool {
        !self.shared.events.borrow().is_empty()
    }

    pub fn take_events(&self) -> Vec<Event> {
        self.shared.events.take()
    }

    /// Runs a script where the page cannot see it.
    pub fn run(&self, script: &str) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        // SAFETY: a plain call on a live object, on the main thread.
        unsafe {
            self.view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(script),
                None,
                &world(mtm),
                None,
            );
        }
    }

    /// Takes a picture of what is seen of the page, which comes as an event.
    pub fn picture(&self) {
        let shared = self.shared.clone();
        let done = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            // SAFETY: WebKit gives a live image or none.
            shared.tell(Event::Pictured(unsafe { image.as_ref() }.and_then(png)));
        });
        // SAFETY: a plain call on a live object, on the main thread.
        unsafe { self.view.takeSnapshotWithConfiguration_completionHandler(None, &done) };
    }

    /// Follows the look and the zoom of the app.
    pub fn wear(&self, is_dark: bool, zoom: f32) {
        // SAFETY: the names are constants of the system's.
        let name = unsafe {
            if is_dark {
                NSAppearanceNameDarkAqua
            } else {
                NSAppearanceNameAqua
            }
        };
        self.view.setAppearance(NSAppearance::appearanceNamed(name).as_deref());
        // SAFETY: a plain call on a live object, on the main thread.
        unsafe { self.view.setPageZoom(zoom.into()) };
    }
}

impl Drop for Page {
    fn drop(&mut self) {
        // SAFETY: undoes what `new` did, on the main thread, where a page always lives.
        unsafe {
            self.view.setNavigationDelegate(None);
            self.view.setUIDelegate(None);
            self.view.stopLoading();
            self.view
                .configuration()
                .userContentController()
                .removeAllScriptMessageHandlers();
        }
        self.view.removeFromSuperview();
    }
}

/// The view Rune keeps in place.
fn host(slot: &NativeView) -> Option<&NSView> {
    let RawWindowHandle::AppKit(handle) = slot.window_handle().ok()?.as_raw() else {
        return None;
    };
    // SAFETY: Rune keeps the view alive while the slot lives, and pages are made on the main thread.
    Some(unsafe { handle.ns_view.cast().as_ref() })
}

fn configuration(mtm: MainThreadMarker, delegate: &Delegate, script: &str) -> Retained<WKWebViewConfiguration> {
    // SAFETY: plain setters, on the main thread, before the view exists.
    unsafe {
        let config = WKWebViewConfiguration::new(mtm);
        config.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm));
        config.preferences().setJavaScriptCanOpenWindowsAutomatically(false);
        config.setURLSchemeHandler_forURLScheme(Some(ProtocolObject::from_ref(delegate)), ns_string!("vibest-page"));
        let scripts = config.userContentController();
        let ours = world(mtm);
        scripts.addScriptMessageHandler_contentWorld_name(
            ProtocolObject::from_ref(delegate),
            &ours,
            &NSString::from_str(OURS),
        );
        let start = WKUserScriptInjectionTime::AtDocumentStart;
        let end = WKUserScriptInjectionTime::AtDocumentEnd;
        let of_page = WKContentWorld::pageWorld(mtm);
        for (source, when, only_top, world) in [(NO_CALLS, start, false, &of_page), (script, end, true, &ours)] {
            scripts.addUserScript(
                &WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                    WKUserScript::alloc(mtm),
                    &NSString::from_str(source),
                    when,
                    only_top,
                    world,
                ),
            );
        }
        config
    }
}

/// WebKit forgets a named world with all that is in it once nobody holds it.
fn world(mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    thread_local! {
        static WORLD: OnceCell<Retained<WKContentWorld>> = const { OnceCell::new() };
    }
    WORLD.with(|world| {
        // SAFETY: a plain call, on the main thread.
        let make = || unsafe { WKContentWorld::worldWithName(&NSString::from_str(OURS), mtm) };
        world.get_or_init(make).clone()
    })
}

fn load(view: &WKWebView, url: &str) {
    if let Some(url) = NSURL::URLWithString(&NSString::from_str(url)) {
        // SAFETY: a plain call on a live object, on the main thread.
        unsafe { view.loadRequest(&NSURLRequest::requestWithURL(&url)) };
    }
}

/// An address without the place in the page it goes to.
fn without_place(url: &str) -> &str {
    url.split('#').next().unwrap_or_default()
}

fn png(image: &NSImage) -> Option<Vec<u8>> {
    let bitmap = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
    // SAFETY: there are no options, so none of a wrong type.
    let data = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(data.to_vec())
}
