#!/usr/bin/env python3
"""
Bakes each financial wellbeing page's own content into its HTML. Run it right after build.py:

  python3 tools/individual-wellbeing/build.py
  python3 tools/individual-wellbeing/prerender.py

Why: build.py writes the same page to all 17 addresses and the browser then shows the right
section. Search engines that do not run JavaScript, and most AI answer tools, would otherwise
see 17 copies of the overview page. This opens each address in a headless browser, lets the
page draw its section, and writes that section back into the file, marked as the one showing.
The page still runs as before in the browser.

Needs Python Playwright with Chromium (pip install playwright, then playwright install chromium).
"""
import http.server, os, re, sys, threading

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.abspath(os.path.join(HERE, "..", "..", "public"))
BASE = "/individual-wellbeing/financial"
OUT = os.path.join(PUBLIC, BASE.strip("/"))
MARK = "<!-- prerendered -->"


class Handler(http.server.SimpleHTTPRequestHandler):
    """Serves public/ the way Cloudflare does: /x serves x.html, /x/ serves x/index.html."""
    def __init__(self, *a, **k):
        super().__init__(*a, directory=PUBLIC, **k)

    def log_message(self, *a):
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        fs = os.path.join(PUBLIC, path.lstrip("/"))
        if path.endswith("/") and os.path.isfile(os.path.join(fs, "index.html")):
            self.path = path + "index.html"
        elif os.path.isfile(fs + ".html"):
            self.path = path + ".html"
        return super().do_GET()


def section_bounds(html, view):
    """Start and end of <section ... data-view="view">...</section>, allowing nested sections."""
    m = re.search(r'<section class="view[^"]*" data-view="' + view + r'"', html)
    if not m:
        raise SystemExit(f"Section {view} not found")
    depth, i = 0, m.start()
    for t in re.finditer(r"<section\b|</section>", html[m.start():]):
        depth += 1 if t.group(0) == "<section" else -1
        if depth == 0:
            return m.start(), m.start() + t.end()
    raise SystemExit(f"Section {view} is not closed")


def pages():
    for root, _, files in os.walk(OUT):
        for f in sorted(files):
            if not f.endswith(".html"):
                continue
            full = os.path.join(root, f)
            rel = os.path.relpath(full, PUBLIC).replace(os.sep, "/")
            url = "/" + (rel[: -len("index.html")] if f == "index.html" else rel[: -len(".html")])
            yield full, url


def main():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    done = 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 1280, "height": 900})
        # Outside requests (fonts, book covers) are not needed to draw the content.
        page.route(re.compile(r"^https?://(?!127\.0\.0\.1)"), lambda r: r.abort())
        for full, url in pages():
            html = open(full, encoding="utf-8").read()
            if MARK in html:
                raise SystemExit(f"{url} is already prerendered: run build.py first")
            page.goto(f"http://127.0.0.1:{port}{url}", wait_until="load")
            page.wait_for_timeout(400)
            view, section = page.evaluate("""() => {
                const s = document.querySelector('section.view.on');
                const c = s.cloneNode(true);
                c.querySelectorAll('.reveal').forEach(el => el.classList.add('in'));
                // numbers that count up on screen are saved at their final value
                c.querySelectorAll('[data-count]').forEach(el => { el.textContent = el.dataset.count; });
                return [s.dataset.view, c.outerHTML];
            }""")
            a, b = section_bounds(html, view)
            html = html[:a] + section + html[b:]
            if view != "start":
                html = html.replace('<section class="view on" data-view="start"', '<section class="view" data-view="start"', 1)
            html = html.replace("<head>", "<head>\n" + MARK, 1)
            open(full, "w", encoding="utf-8").write(html)
            done += 1
        browser.close()
    server.shutdown()
    print(f"Prerendered {done} pages in public{BASE}")


if __name__ == "__main__":
    main()
