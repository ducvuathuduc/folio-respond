"""Exercise workspace persistence and isolation in Chromium."""

import os

from playwright.sync_api import sync_playwright


base = os.getenv("FOLIO_URL", "http://127.0.0.1:8765")
module = """
async () => {
    window.storage = await import('/store.mjs');
    return await window.storage.openStorage();
}
"""


def storage_page(context):
    # Use a separate entry point so app startup cannot write fixture data.
    context.route("**/storage-test", lambda route: route.fulfill(
        content_type="text/html", body="<!doctype html><title>Storage test</title>"
    ))
    page = context.new_page()
    page.goto(base + "/storage-test")
    return page


with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    page = storage_page(browser.new_context())
    assert page.evaluate(module) is None
    for version in range(10):
        snapshot = {"version": version, "evidence": "Private review fixture"}
        with page.expect_event("framenavigated"):
            assert page.evaluate("""(value) => {
                const original = IDBObjectStore.prototype.put;
                let queued = false;
                IDBObjectStore.prototype.put = function (value, key) {
                    if (key === 'workspace') queued = true;
                    return original.call(this, value, key);
                };
                void window.storage.store(value);
                location.reload();
                return queued;
            }""", snapshot), "Workspace write depends on an asynchronous callback"
        assert page.evaluate(module) == snapshot, f"Reload lost revision {version}"
    assert page.evaluate("Object.keys(localStorage)") == []
    assert page.evaluate("Object.keys(sessionStorage)") == []
    isolated = storage_page(browser.new_context())
    assert isolated.evaluate(module) is None

    page.evaluate("""
        () => Promise.all([
            window.storage.store({version: 10}),
            window.storage.store({version: 11}),
            window.storage.checkCurrent(),
        ])
    """)
    page.reload()
    assert page.evaluate(module) == {"version": 11}

    legacy = storage_page(browser.new_context())
    legacy.evaluate("""
        () => new Promise((resolve, reject) => {
            const open = indexedDB.open('FolioReview', 1);
            open.onerror = () => reject(open.error);
            open.onupgradeneeded = () => {
                const bucket = open.result.createObjectStore('local');
                bucket.put({version: 1}, 'workspace');
                bucket.put(42, 'revision');
            };
            open.onsuccess = () => {
                open.result.close();
                resolve();
            };
        })
    """)
    assert legacy.evaluate(module) == {"version": 1}
    legacy.evaluate("() => window.storage.store({version: 2})")
    legacy.reload()
    assert legacy.evaluate(module) == {"version": 2}
    browser.close()

print("10 immediate reloads, browser isolation, ordered writes and legacy migration passed")
