//! Which keyboard the person types on, for the Option key.

/// Whether it is a US one now, whose Option characters hardly anybody types: the layouts that the present client has for it
/// (apps/vibest-desktop/crates/app/src/terminal/keys.rs). With an input method it is the layout under that. Only the
/// thread of the window may ask.
#[cfg(target_os = "macos")]
pub fn is_us() -> bool {
    const US: [&str; 4] = [
        "com.apple.keylayout.US",
        "com.apple.keylayout.USInternational",
        "com.apple.keylayout.ABC",
        "com.apple.keylayout.ABC-India",
    ];
    layout().is_some_and(|layout| US.contains(&layout.as_str()))
}

#[cfg(not(target_os = "macos"))]
pub fn is_us() -> bool {
    true
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code, reason = "macOS says it only to C")]
fn layout() -> Option<String> {
    use std::ffi::{CStr, c_char, c_void};

    const UTF_8: u32 = 0x0800_0100;
    const LONGEST: usize = 256;

    #[link(name = "Carbon", kind = "framework")]
    unsafe extern "C" {
        static kTISPropertyInputSourceID: *const c_void;
        fn TISCopyCurrentKeyboardLayoutInputSource() -> *const c_void;
        fn TISGetInputSourceProperty(source: *const c_void, name: *const c_void) -> *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringGetCString(text: *const c_void, into: *mut c_char, size: isize, encoding: u32) -> u8;
        fn CFRelease(object: *const c_void);
    }

    let mut id = [0_u8; LONGEST];
    // SAFETY: the source is ours until it is released, its id is there as long as the source, and what is copied ends with
    // a zero inside `id` or is refused.
    let is_copied = unsafe {
        let source = TISCopyCurrentKeyboardLayoutInputSource();
        if source.is_null() {
            return None;
        }
        let name = TISGetInputSourceProperty(source, kTISPropertyInputSourceID);
        let into = id.as_mut_ptr().cast();
        let is_copied = !name.is_null() && CFStringGetCString(name, into, LONGEST as isize, UTF_8) != 0;
        CFRelease(source);
        is_copied
    };
    let id = CStr::from_bytes_until_nul(&id).ok().filter(|_| is_copied)?;
    Some(id.to_str().ok()?.to_owned())
}
