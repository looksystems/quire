//! "Make Quire the default app for Markdown files" (macOS Launch Services).

use crate::error::Result;
use serde::Serialize;
use tauri::AppHandle;

/// Markdown's content types (the first is the long-standing one; macOS may also know the second).
#[cfg(target_os = "macos")]
const TYPES: [&str; 2] = ["net.daringfireball.markdown", "public.markdown"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultAppStatus {
    pub is_default: bool,
    /// Name of the app that currently opens Markdown files, if known.
    pub current: Option<String>,
}

#[cfg(target_os = "macos")]
mod ls {
    use std::ffi::c_void;

    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2_foundation::NSString;

    type CFStringRef = *const c_void;
    /// kLSRolesAll
    const ROLES_ALL: u32 = 0xFFFF_FFFF;

    #[link(name = "CoreServices", kind = "framework")]
    unsafe extern "C" {
        fn LSCopyDefaultRoleHandlerForContentType(content_type: CFStringRef, role: u32) -> CFStringRef;
        fn LSSetDefaultRoleHandlerForContentType(content_type: CFStringRef, role: u32, bundle_id: CFStringRef) -> i32;
    }

    fn cf(s: &NSString) -> CFStringRef {
        s as *const NSString as CFStringRef
    }

    /// Bundle id of the app that opens `content_type`.
    pub fn handler(content_type: &str) -> Option<String> {
        let t = NSString::from_str(content_type);
        let raw = unsafe { LSCopyDefaultRoleHandlerForContentType(cf(&t), ROLES_ALL) };
        // "Copy" rule: we own the returned string.
        let s: Retained<NSString> = unsafe { Retained::from_raw(raw as *mut NSString)? };
        Some(s.to_string())
    }

    pub fn set_handler(content_type: &str, bundle_id: &str) -> i32 {
        let (t, b) = (NSString::from_str(content_type), NSString::from_str(bundle_id));
        unsafe { LSSetDefaultRoleHandlerForContentType(cf(&t), ROLES_ALL, cf(&b)) }
    }

    /// Display name for a bundle id ("Obsidian"), via NSWorkspace.
    pub fn app_name(bundle_id: &str) -> Option<String> {
        unsafe {
            let ws: Retained<AnyObject> = msg_send![AnyClass::get(c"NSWorkspace")?, sharedWorkspace];
            let id = NSString::from_str(bundle_id);
            let url: Option<Retained<AnyObject>> = msg_send![&*ws, URLForApplicationWithBundleIdentifier: &*id];
            let name: Option<Retained<NSString>> = msg_send![&*url?, lastPathComponent];
            Some(name?.to_string().trim_end_matches(".app").to_string())
        }
    }
}

#[tauri::command]
pub fn default_app_status(app: AppHandle) -> DefaultAppStatus {
    #[cfg(target_os = "macos")]
    {
        let me = &app.config().identifier;
        let current = ls::handler(TYPES[0]);
        let is_default = current.as_deref().is_some_and(|c| c.eq_ignore_ascii_case(me));
        let name = current.as_deref().map(|id| ls::app_name(id).unwrap_or_else(|| id.to_string()));
        DefaultAppStatus { is_default, current: name }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        DefaultAppStatus { is_default: false, current: None }
    }
}

#[tauri::command]
pub fn make_default_app(app: AppHandle) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        let me = app.config().identifier.clone();
        // The first type must succeed; the newer one may simply not exist on this macOS.
        let status = ls::set_handler(TYPES[0], &me);
        let _ = ls::set_handler(TYPES[1], &me);
        if status == 0 { Ok(()) } else { Err(format!("macOS refused (error {status})").into()) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Only supported on macOS".into())
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    /// `cargo test --lib default_app -- --ignored --nocapture` (reads, never changes, the default).
    #[test]
    #[ignore]
    fn reads_current_markdown_handler() {
        let id = super::ls::handler(super::TYPES[0]);
        println!("handler: {id:?} → {:?}", id.as_deref().and_then(super::ls::app_name));
        assert!(id.is_some());
    }
}
