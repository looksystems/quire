// Quick Look preview extension: renders Markdown in Finder with Quire's own
// renderer (the web bundle in Resources/web, built from quicklook.html).

import Cocoa
import Quartz
import WebKit

/// Serves the bundled renderer, plus local images referenced by the note, over `quire-ql://`.
/// (Module scripts don't load from file:// pages, so the page gets its own scheme.)
final class SchemeHandler: NSObject, WKURLSchemeHandler {
    private let root: URL

    init(root: URL) {
        self.root = root.standardizedFileURL
    }

    private static let types: [String: String] = [
        "html": "text/html; charset=utf-8", "js": "text/javascript", "mjs": "text/javascript",
        "css": "text/css", "json": "application/json", "svg": "image/svg+xml", "png": "image/png",
        "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp",
        "avif": "image/avif", "bmp": "image/bmp", "woff": "font/woff", "woff2": "font/woff2",
        "ttf": "font/ttf", "otf": "font/otf", "wasm": "application/wasm",
    ]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return }
        let path = url.path
        let file: URL
        if path.hasPrefix("/__file__/") {
            // A local image next to the note (read access permitting).
            file = URL(fileURLWithPath: String(path.dropFirst("/__file__".count)))
        } else {
            let rel = path == "/" ? "quicklook.html" : String(path.drop(while: { $0 == "/" }))
            file = root.appendingPathComponent(rel).standardizedFileURL
            guard file.path.hasPrefix(root.path + "/") else {
                task.didFailWithError(URLError(.noPermissionsToReadFile))
                return
            }
        }
        guard let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        let type = Self.types[file.pathExtension.lowercased()] ?? "application/octet-stream"
        let response = HTTPURLResponse(
            url: url, statusCode: 200, httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": type, "Content-Length": String(data.count), "Access-Control-Allow-Origin": "*"])!
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

@objc(PreviewViewController)
final class PreviewViewController: NSViewController, QLPreviewingController, WKNavigationDelegate {
    private var webView: WKWebView!
    private var pending: (text: String, path: String, done: (Error?) -> Void)?

    override var nibName: NSNib.Name? { nil }

    override func loadView() {
        let config = WKWebViewConfiguration()
        // QUIRE_QL_WEB lets a test harness point at build/web instead of the bundle's Resources.
        let web = ProcessInfo.processInfo.environment["QUIRE_QL_WEB"].map { URL(fileURLWithPath: $0) }
            ?? Bundle.main.resourceURL!.appendingPathComponent("web")
        config.setURLSchemeHandler(SchemeHandler(root: web), forURLScheme: "quire-ql")
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 820, height: 640), configuration: config)
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        view = webView
        preferredContentSize = NSSize(width: 820, height: 640)
    }

    func preparePreviewOfFile(at url: URL, completionHandler handler: @escaping (Error?) -> Void) {
        let data = (try? Data(contentsOf: url)) ?? Data()
        pending = (String(decoding: data, as: UTF8.self), url.path, handler)
        webView.load(URLRequest(url: URL(string: "quire-ql://localhost/quicklook.html")!))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let job = pending else { return }
        pending = nil
        webView.callAsyncJavaScript(
            // The page's module script may still be loading when didFinish fires; wait for it.
            """
            for (let i = 0; i < 200 && typeof window.quireRender !== 'function'; i++) await new Promise((r) => setTimeout(r, 20));
            if (typeof window.quireRender !== 'function') return 'renderer did not load';
            return await window.quireRender(text, path);
            """,
            arguments: ["text": job.text, "path": job.path], in: nil, in: .page
        ) { result in
            switch result {
            case .success(let value): if "\(value)" != "ok" { NSLog("QuirePreview: \(value)") }
            case .failure(let error): NSLog("QuirePreview: render failed: \(error)")
            }
            job.done(nil)
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(error)
    }

    private func fail(_ error: Error) {
        pending?.done(error)
        pending = nil
    }
}
