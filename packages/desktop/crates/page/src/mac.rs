//! WKWebView in the empty view that Rune keeps in place.

#![allow(unsafe_code, reason = "every call of WebKit is one")]

use std::cell::{Cell, OnceCell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObjectProtocol, ProtocolObject};
use objc2::{AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, Message, define_class, msg_send, sel};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua, NSApplication,
    NSBitmapImageFileType, NSBitmapImageRep, NSEvent, NSEventModifierFlags, NSImage, NSMenu,
    NSUserInterfaceItemIdentification, NSView,
};
use objc2_foundation::{
    NSArray, NSData, NSDictionary, NSError, NSHTTPURLResponse, NSObject, NSRect, NSSet, NSString, NSURL, NSURLRequest,
    ns_string,
};
use objc2_web_kit::{
    WKContentRuleList, WKContentRuleListStore, WKContentWorld, WKFrameInfo, WKMediaCaptureType, WKNavigation,
    WKNavigationAction, WKNavigationActionPolicy, WKNavigationDelegate, WKNavigationResponse,
    WKNavigationResponsePolicy, WKNavigationType, WKOpenPanelParameters, WKPermissionDecision, WKScriptMessage,
    WKScriptMessageHandler, WKSecurityOrigin, WKUIDelegate, WKURLSchemeHandler, WKURLSchemeTask,
    WKUserContentController, WKUserScript, WKUserScriptInjectionTime, WKWebView, WKWebViewConfiguration,
    WKWebsiteDataStore, WKWindowFeatures,
};
use rune::raw_window_handle::{HasWindowHandle, RawWindowHandle};
use rune::{NativeView, Waker};

use crate::{Event, HOME, Mode, NavigationDecision, address, decide_web_navigation, is_http_url, kind};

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
const NO_PERMISSIONS: &str = "(()=>{const d=(_,e)=>{if(typeof e==='function')e({code:1,PERMISSION_DENIED:1,message:'Permission denied'});};\
try{const g=navigator.geolocation&&Object.getPrototypeOf(navigator.geolocation);\
if(g){Object.defineProperty(g,'getCurrentPosition',{value:d,configurable:false});\
Object.defineProperty(g,'watchPosition',{value:(o,e)=>{d(o,e);return 0;},configurable:false});}}catch{}\
try{if(typeof Notification!=='undefined'){Object.defineProperty(Notification,'permission',{value:'denied',configurable:false});\
Object.defineProperty(Notification,'requestPermission',{value:()=>Promise.resolve('denied'),configurable:false});}}catch{}})();";
const LOAD_FAILED: &str = "This page did not open.";

type Task = Retained<ProtocolObject<dyn WKURLSchemeTask>>;

struct Shared {
    mode: Mode,
    events: RefCell<Vec<Event>>,
    wake: Waker,
    /// The files the page waits for.
    tasks: RefCell<HashMap<u64, Task>>,
    next: Cell<u64>,
    /// The current address shown or being loaded.
    showing: RefCell<String>,
    /// The rules are in place. Nothing loads before.
    is_ready: Cell<bool>,
    /// Whether the current web load has finished at least once.
    web_loaded: Cell<bool>,
    /// The page has been dropped; late async WebKit callbacks do nothing.
    is_gone: Cell<bool>,
}

impl Shared {
    fn tell(&self, event: Event) {
        self.events.borrow_mut().push(event);
        (self.wake)();
    }

    fn decide_action(&self, action: &WKNavigationAction) -> WKNavigationActionPolicy {
        match self.mode {
            Mode::Local => match self.may_go_local(action) {
                true => WKNavigationActionPolicy::Allow,
                false => WKNavigationActionPolicy::Cancel,
            },
            Mode::Web => self.decide_web_action(action),
        }
    }

    /// Whether a local page may go there. Every other navigation is cancelled; real link clicks come from our script.
    fn may_go_local(&self, action: &WKNavigationAction) -> bool {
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
        is_page && without_place(&url) == *self.showing.borrow() && kind != WKNavigationType::FormSubmitted
    }

    fn decide_web_action(&self, action: &WKNavigationAction) -> WKNavigationActionPolicy {
        // SAFETY: plain getters of a live object, on the main thread.
        let (target, kind, request, is_download, mods) = unsafe {
            (
                action.targetFrame(),
                action.navigationType(),
                action.request(),
                action.shouldPerformDownload(),
                action.modifierFlags(),
            )
        };
        let url = request
            .URL()
            .and_then(|url| url.absoluteString())
            .map(|url| url.to_string())
            .unwrap_or_default();
        // SAFETY: plain getter of a live object, on the main thread.
        let is_main = target.as_ref().is_none_or(|frame| unsafe { frame.isMainFrame() });
        let is_link = kind == WKNavigationType::LinkActivated;
        let cmd_held = mods.contains(NSEventModifierFlags::Command);
        let new_window = target.is_none() || (is_link && cmd_held);
        let user_initiated = matches!(
            kind,
            WKNavigationType::LinkActivated | WKNavigationType::FormSubmitted | WKNavigationType::FormResubmitted
        );
        match decide_web_navigation(&url, is_main, new_window, is_download, user_initiated) {
            NavigationDecision::Allow => {
                if is_main && is_http_url(&url) {
                    self.showing.borrow_mut().clone_from(&url);
                }
                WKNavigationActionPolicy::Allow
            }
            NavigationDecision::OpenExternal => {
                self.tell(Event::External(url));
                WKNavigationActionPolicy::Cancel
            }
            NavigationDecision::Cancel => WKNavigationActionPolicy::Cancel,
        }
    }

    fn emit_web_navigated(&self, view: &WKWebView) {
        // SAFETY: plain getters of a live object, on the main thread.
        let url = unsafe { view.URL() }
            .and_then(|url| url.absoluteString())
            .map(|url| url.to_string())
            .filter(|url| is_http_url(url));
        let Some(url) = url else { return };
        // SAFETY: plain getter of a live object, on the main thread.
        let title = unsafe { view.title() }
            .map(|title| title.to_string())
            .map(|title| title.trim().to_owned())
            .filter(|title| !title.is_empty());
        self.showing.borrow_mut().clone_from(&url);
        self.tell(Event::Navigated { url, title });
    }

    fn fail_if_web(&self, error: &NSError) {
        if self.mode == Mode::Web && !is_ignored_load_error(error) {
            self.tell(Event::Failed(LOAD_FAILED.into()));
        }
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
            decide.call((self.ivars().decide_action(action),));
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn decide_response(
            &self,
            _: &WKWebView,
            response: &WKNavigationResponse,
            decide: &DynBlock<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let shared = self.ivars();
            if shared.mode != Mode::Web {
                decide.call((WKNavigationResponsePolicy::Allow,));
                return;
            }
            // SAFETY: plain getters of a live object, on the main thread.
            let (can_show, is_main, raw_response) =
                unsafe { (response.canShowMIMEType(), response.isForMainFrame(), response.response()) };
            if !can_show || is_attachment_response(&raw_response) {
                decide.call((WKNavigationResponsePolicy::Cancel,));
                if is_main && !shared.web_loaded.get() {
                    shared.tell(Event::Failed(LOAD_FAILED.into()));
                }
                return;
            }
            decide.call((WKNavigationResponsePolicy::Allow,));
        }

        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, view: &WKWebView, _: Option<&WKNavigation>) {
            let shared = self.ivars();
            if shared.mode != Mode::Web {
                return;
            }
            // SAFETY: plain getter of a live object, on the main thread.
            let url = unsafe { view.URL() }
                .and_then(|url| url.absoluteString())
                .map(|url| url.to_string())
                .filter(|url| is_http_url(url))
                .or_else(|| {
                    let showing = shared.showing.borrow();
                    is_http_url(&showing).then(|| showing.clone())
                });
            shared.tell(Event::Started(url));
        }

        #[unsafe(method(webView:didCommitNavigation:))]
        fn committed(&self, view: &WKWebView, _: Option<&WKNavigation>) {
            let shared = self.ivars();
            if shared.mode == Mode::Web {
                shared.emit_web_navigated(view);
            }
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, view: &WKWebView, _: Option<&WKNavigation>) {
            let shared = self.ivars();
            if shared.mode == Mode::Web {
                shared.web_loaded.set(true);
                shared.emit_web_navigated(view);
            }
            shared.tell(Event::Loaded);
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_provisional(&self, _: &WKWebView, _: Option<&WKNavigation>, error: &NSError) {
            self.ivars().fail_if_web(error);
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed(&self, _: &WKWebView, _: Option<&WKNavigation>, error: &NSError) {
            self.ivars().fail_if_web(error);
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn died(&self, _: &WKWebView) {
            let shared = self.ivars();
            let reason = match shared.mode {
                Mode::Local => "The page stopped working. Open it again.",
                Mode::Web => LOAD_FAILED,
            };
            shared.tell(Event::Failed(reason.into()));
        }
    }

    unsafe impl WKUIDelegate for Delegate {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn new_window(
            &self,
            _: &WKWebView,
            _: &WKWebViewConfiguration,
            action: &WKNavigationAction,
            _: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            let shared = self.ivars();
            if shared.mode == Mode::Web {
                // SAFETY: plain getters of a live object, on the main thread.
                let (request, is_download) = unsafe { (action.request(), action.shouldPerformDownload()) };
                let url = request
                    .URL()
                    .and_then(|url| url.absoluteString())
                    .map(|url| url.to_string())
                    .unwrap_or_default();
                if decide_web_navigation(&url, true, true, is_download, true) == NavigationDecision::OpenExternal {
                    shared.tell(Event::External(url));
                }
            }
            None
        }

        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alert(&self, _: &WKWebView, _: &NSString, _: &WKFrameInfo, done: &DynBlock<dyn Fn()>) {
            done.call(());
        }

        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirm(&self, _: &WKWebView, _: &NSString, _: &WKFrameInfo, done: &DynBlock<dyn Fn(Bool)>) {
            done.call((Bool::NO,));
        }

        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompt(
            &self,
            _: &WKWebView,
            _: &NSString,
            _: Option<&NSString>,
            _: &WKFrameInfo,
            done: &DynBlock<dyn Fn(*mut NSString)>,
        ) {
            done.call((std::ptr::null_mut(),));
        }

        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn open_panel(
            &self,
            _: &WKWebView,
            _: &WKOpenPanelParameters,
            _: &WKFrameInfo,
            done: &DynBlock<dyn Fn(*mut NSArray<NSURL>)>,
        ) {
            done.call((std::ptr::null_mut(),));
        }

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

        #[unsafe(method(webView:requestDeviceOrientationAndMotionPermissionForOrigin:initiatedByFrame:decisionHandler:))]
        fn wants_motion(
            &self,
            _: &WKWebView,
            _: &WKSecurityOrigin,
            _: &WKFrameInfo,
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

        /// Strips context-menu actions that do not belong in the current mode.
        #[unsafe(method(willOpenMenu:withEvent:))]
        fn will_open_menu(&self, menu: &NSMenu, event: &NSEvent) {
            // SAFETY: the method that is overridden.
            let _: () = unsafe { msg_send![super(self), willOpenMenu: menu, withEvent: event] };
            let blocked: &[&str] = match self.ivars().mode {
                Mode::Local => &LEAVES,
                Mode::Web => &WEB_LEAVES,
            };
            for item in menu.itemArray().to_vec() {
                let name = item.identifier().map(|name| name.to_string());
                if name.is_some_and(|name| blocked.contains(&name.as_str())) {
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

const WEB_LEAVES: [&str; 5] = [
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
    /// Puts a confined local-file page into the slot, with this script of ours in it.
    pub fn new(slot: &NativeView, script: &str, wake: Waker) -> Option<Self> {
        Self::create(slot, script, wake, Mode::Local)
    }

    /// Puts a private-window web page into the slot, with this script of ours in an isolated world.
    pub fn new_web(slot: &NativeView, script: &str, wake: Waker) -> Option<Self> {
        Self::create(slot, script, wake, Mode::Web)
    }

    fn create(slot: &NativeView, script: &str, wake: Waker, mode: Mode) -> Option<Self> {
        let mtm = MainThreadMarker::new()?;
        let host = host(slot)?;
        let shared = Rc::new(Shared {
            mode,
            events: RefCell::default(),
            wake,
            tasks: RefCell::default(),
            next: Cell::new(0),
            showing: RefCell::default(),
            is_ready: Cell::new(mode == Mode::Web),
            web_loaded: Cell::new(false),
            is_gone: Cell::new(false),
        });
        let delegate = Delegate::alloc(mtm).set_ivars(shared.clone());
        // SAFETY: the initializer of NSObject.
        let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
        let config = configuration(mtm, &delegate, script, mode);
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
        if mode == Mode::Local {
            page.set_rules(mtm);
        }
        Some(page)
    }

    /// Nothing loads before the rules are there.
    fn set_rules(&self, mtm: MainThreadMarker) {
        let (view, shared) = (self.view.clone(), self.shared.clone());
        let done = RcBlock::new(move |rules: *mut WKContentRuleList, _: *mut NSError| {
            if shared.is_gone.get() {
                return;
            }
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

    /// Navigates a web page to an `http://` or `https://` address.
    pub fn open_url(&self, url: &str) {
        if !is_http_url(url) {
            self.shared.tell(Event::Failed(LOAD_FAILED.into()));
            return;
        }
        url.clone_into(&mut self.shared.showing.borrow_mut());
        self.shared.web_loaded.set(false);
        if !load(&self.view, url) {
            self.shared.tell(Event::Failed(LOAD_FAILED.into()));
        }
    }

    /// Stops any in-flight load.
    pub fn stop(&self) {
        // SAFETY: a plain call on a live object, on the main thread.
        unsafe { self.view.stopLoading() };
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

    /// Takes a PNG snapshot of the visible part of the page, delivered as [`Event::Pictured`].
    pub fn picture(&self) {
        let shared = self.shared.clone();
        let done = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
            if shared.is_gone.get() {
                return;
            }
            // SAFETY: WebKit gives a live image or null.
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
        self.shared.is_gone.set(true);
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

fn configuration(
    mtm: MainThreadMarker,
    delegate: &Delegate,
    script: &str,
    mode: Mode,
) -> Retained<WKWebViewConfiguration> {
    // SAFETY: plain setters, on the main thread, before the view exists.
    unsafe {
        let config = WKWebViewConfiguration::new(mtm);
        config.setWebsiteDataStore(&WKWebsiteDataStore::nonPersistentDataStore(mtm));
        config.preferences().setJavaScriptCanOpenWindowsAutomatically(false);
        if mode == Mode::Local {
            // Close WebKit preconnect and http/ws loads in Page::allowsLoadFromURL while keeping custom schemes.
            if config.respondsToSelector(sel!(_setAllowedNetworkHosts:)) {
                let none = NSSet::<NSString>::new();
                let _: () = msg_send![&*config, _setAllowedNetworkHosts: &*none];
            }
            config
                .setURLSchemeHandler_forURLScheme(Some(ProtocolObject::from_ref(delegate)), ns_string!("vibest-page"));
        }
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
        let guard = match mode {
            Mode::Local => NO_CALLS,
            Mode::Web => NO_PERMISSIONS,
        };
        for (source, when, only_top, world) in [(guard, start, false, &of_page), (script, end, true, &ours)] {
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

fn load(view: &WKWebView, url: &str) -> bool {
    let Some(url) = NSURL::URLWithString(&NSString::from_str(url)) else {
        return false;
    };
    // SAFETY: a plain call on a live object, on the main thread.
    unsafe { view.loadRequest(&NSURLRequest::requestWithURL(&url)) };
    true
}

fn is_attachment_response(response: &objc2_foundation::NSURLResponse) -> bool {
    let Ok(http) = response.retain().downcast::<NSHTTPURLResponse>() else {
        return false;
    };
    let Some(header) = http.valueForHTTPHeaderField(ns_string!("Content-Disposition")) else {
        return false;
    };
    let value = header.to_string();
    let disposition = value.split(';').next().unwrap_or_default().trim();
    disposition.eq_ignore_ascii_case("attachment")
}

fn is_ignored_load_error(error: &NSError) -> bool {
    let code = error.code();
    let domain = error.domain().to_string();
    (domain == "NSURLErrorDomain" && code == -999) || (domain == "WebKitErrorDomain" && code == 102)
}

/// An address without the place in the page it goes to.
fn without_place(url: &str) -> &str {
    url.split('#').next().unwrap_or_default()
}
fn png(image: &NSImage) -> Option<Vec<u8>> {
    let bitmap = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
    // SAFETY: empty options dictionary has no typed entries.
    let data = unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
    Some(data.to_vec())
}
