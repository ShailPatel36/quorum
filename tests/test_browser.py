"""Optional browser smoke test. Uses only temporary files and the invented market."""
from pathlib import Path
import secrets
import socket
from threading import Thread
import time

import pytest
import uvicorn

from quorum.app import create
from quorum.config import Settings
from quorum.engine import Engine

playwright = pytest.importorskip("playwright.sync_api")


@pytest.fixture
def sample_site(tmp_path):
    engine = Engine(Settings(data=tmp_path))
    server = uvicorn.Server(uvicorn.Config(create(engine), log_level="error"))
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            for _ in range(600):
                if server.started and engine.rows:
                    break
                time.sleep(.1)
            assert engine.rows and server.started
            yield f"http://127.0.0.1:{port}/index.html#", next(iter(engine.rows))
        finally:
            server.should_exit = True
            thread.join(timeout=10)
            engine.db.close()


def test_browser(sample_site):
    url, symbol = sample_site
    with playwright.sync_playwright() as pw:
        channel = "chrome" if Path("C:/Program Files/Google/Chrome/Application/chrome.exe").exists() else None
        browser = pw.chromium.launch(channel=channel, headless=True)
        page = browser.new_page(viewport={"width": 1280, "height": 840})
        page.set_default_timeout(12000)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        def button(name):
            return page.get_by_role("button", name=name, exact=True)
        def fits():
            page.evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), page.evaluate(
                """Array.from(document.querySelectorAll('body *')).filter(e=>e.getBoundingClientRect().right>innerWidth+1)
                   .slice(0,8).map(e=>[e.tagName,e.className,e.getBoundingClientRect().right])""")
        page.goto(url+"dashboard")
        button("Collapse sidebar").click()
        fits()
        page.reload()
        button("Expand sidebar").click()
        fits()
        button("Read briefing").click()
        page.get_by_text("Star a company", exact=False).wait_for()
        page.goto(url+"stock-"+symbol)
        page.get_by_text("Strategy backtest", exact=False).first.click()
        button("Run backtest").click()
        page.get_by_role("slider", name="Inspect backtest week").wait_for()
        fits()
        page.set_viewport_size({"width":390,"height":844})
        fits()
        page.get_by_role("link", name="Journal", exact=True).click()
        button("Create account").click()
        password = secrets.token_urlsafe(22)
        def credentials():
            page.get_by_label("Username",exact=True).fill("sample_user")
            page.get_by_label("Password",exact=True).fill(password)
        credentials()
        button("Create account").click()
        page.get_by_label("Investment thesis").fill("Temporary test observation")
        button("Save entry").click()
        page.locator("article").get_by_text("Temporary test observation").wait_for()
        fits()
        button("Import browser workspace").click()
        button("Enable sync").click()
        page.get_by_text("Synced", exact=True).wait_for()
        page.get_by_text("Profile and recovery", exact=True).click()
        page.get_by_label("Display name").fill("Sample Investor")
        button("Save name").click()
        page.get_by_text("Display name saved.").wait_for()
        fits()
        page.goto(url+"stock-"+symbol)
        with page.expect_response(lambda r: r.url.endswith("/api/account/workspace") and r.request.method=="PUT") as saved:
            button("\u2606 Watch").click()
        assert saved.value.ok
        page.goto(url+"journal")
        button("Sign out").click()
        button("Sign in").wait_for()
        page.goto(url+"stock-"+symbol)
        button("\u2606 Watch").wait_for()
        page.goto(url+"journal")
        credentials()
        button("Sign in").click()
        page.get_by_text("Synced", exact=True).wait_for()
        page.get_by_text("Profile and recovery", exact=True).click()
        assert page.get_by_label("Display name").input_value() == "Sample Investor"
        page.goto(url+"stock-"+symbol)
        page.reload()
        button("\u2605 Watching").wait_for()
        page.goto(url+"journal")
        button("Delete").click()
        button("Delete permanently").click()
        page.get_by_text("No entries yet",exact=False).wait_for()
        page.goto(url+"stock-"+symbol)
        for side in ("Buy", "Sell"):
            page.locator(".buybar").get_by_text(side, exact=True).click()
            if side == "Sell":
                page.locator(".ticket").get_by_text("50%", exact=True).click()
            button("Review order" if side=="Buy" else "Review sale").click()
            with page.expect_response(lambda r: r.url.endswith("/api/account/workspace") and r.request.method=="PUT") as saved:
                button(side+" with simulated cash").click()
            assert saved.value.ok
        page.goto(url+"money")
        page.reload()
        page.get_by_label("Search history").fill(symbol.lower())
        page.get_by_role("combobox",name="Activity",exact=True).select_option("Sold")
        page.get_by_text("1 of 2",exact=False).wait_for()
        assert page.locator(".activity .log li").count()==1
        assert "Realized P/L" in page.locator(".activity .log").inner_text()
        with page.expect_download() as file:
            button("Download CSV").click()
        assert len(file.value.path().read_text(encoding="utf8").splitlines())==2
        fits()
        page.get_by_role("heading",name="Portfolio insights").wait_for()
        page.locator(".exposure-grid button").first.click()
        page.locator(".exposure .briefing").wait_for()
        fits()
        page.goto(url+"news")
        page.get_by_label("Filter headlines").fill("unmatched-test-query")
        page.get_by_text("0 headlines from", exact=False).wait_for()
        fits()
        button("Company").click()
        page.locator(".filters").wait_for()
        fits()
        page.goto(url+"funds")
        page.get_by_label("Search history").fill("Welcome")
        page.get_by_text("1 of 1",exact=False).wait_for()
        fits()
        page.goto(url+"stocks/accuracy")
        page.get_by_text("Compare models", exact=True).first.click()
        page.get_by_text("All dates",exact=True).first.wait_for()
        page.get_by_text("Would a smaller forecast move help?",exact=True).first.wait_for()
        fits()
        browser.close()
        assert not errors
