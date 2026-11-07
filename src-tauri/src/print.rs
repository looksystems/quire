//! Print, export to PDF, export to HTML.
//!
//! The frontend first copies the note into a `#print-root` element that only
//! shows under `@media print`, so printing renders just the document (no
//! sidebar or toolbars), paginated by WebKit.

use tauri::WebviewWindow;

/// Show the system print dialog for this window.
#[tauri::command]
pub fn print_window(window: WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

/// Write the printable view straight to a paginated PDF (a print "save" job, no dialog).
#[tauri::command]
pub fn export_pdf(window: WebviewWindow, path: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        window
            .with_webview(move |wv| unsafe { export_pdf_mac(wv, &path) })
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, path);
        Err("PDF export is only implemented on macOS".into())
    }
}

#[cfg(target_os = "macos")]
unsafe fn export_pdf_mac(wv: tauri::webview::PlatformWebview, path: &str) {
    use objc2::msg_send;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Sel};
    use objc2_foundation::{NSRect, NSString, NSURL};

    unsafe {
        let wk = wv.inner() as *mut AnyObject;
        let win = wv.ns_window() as *mut AnyObject;
        let Some(cls) = AnyClass::get(c"NSPrintInfo") else { return };

        let shared: Retained<AnyObject> = msg_send![cls, sharedPrintInfo];
        let info: Retained<AnyObject> = msg_send![&*shared, copy];
        let _: () = msg_send![&*info, setJobDisposition: objc2_app_kit::NSPrintSaveJob];
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        let dict: Retained<AnyObject> = msg_send![&*info, dictionary];
        let _: () = msg_send![&*dict, setObject: &*url, forKey: objc2_app_kit::NSPrintJobSavingURL];
        let _: () = msg_send![&*info, setTopMargin: 36.0f64];
        let _: () = msg_send![&*info, setBottomMargin: 36.0f64];
        let _: () = msg_send![&*info, setLeftMargin: 40.0f64];
        let _: () = msg_send![&*info, setRightMargin: 40.0f64];
        // NSPrintingPaginationModeFit: scale to the page width.
        let _: () = msg_send![&*info, setHorizontalPagination: 1isize];
        let _: () = msg_send![&*info, setVerticallyCentered: false];

        let op: Retained<AnyObject> = msg_send![wk, printOperationWithPrintInfo: &*info];
        let _: () = msg_send![&*op, setShowsPrintPanel: false];
        let _: () = msg_send![&*op, setShowsProgressPanel: false];
        // WebKit needs the print view to have a size, or pages come out blank.
        let view: *mut AnyObject = msg_send![&*op, view];
        if !view.is_null() {
            let bounds: NSRect = msg_send![wk, bounds];
            let _: () = msg_send![view, setFrame: bounds];
        }
        let none: Option<Sel> = None;
        let _: () = msg_send![
            &*op,
            runOperationModalForWindow: win,
            delegate: std::ptr::null_mut::<AnyObject>(),
            didRunSelector: none,
            contextInfo: std::ptr::null_mut::<std::ffi::c_void>()
        ];
    }
}

/// Write a text file chosen by the user in a save dialog (HTML export).
#[tauri::command]
pub fn write_text_file(path: String, contents: String) -> Result<(), String> {
    std::fs::write(&path, contents).map_err(|e| format!("{path}: {e}"))
}
