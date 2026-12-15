// Use the canonical domain in both modes so Umami enforces its production allowlist.
const assert = require("node:assert/strict");
const { before, after } = require("node:test");
const { join } = require("node:path");
const playwright = require("playwright");
const { tracker, collector, fonts, startGuard, loadTracker } = require("./analytics.cjs");

const origin = "https://www.stevennaviaux.com";
const cors = { "Access-Control-Allow-Origin": "*" };
let browser, guard, script;
before(async () => {
  if (process.env.CHECK_ASSETS === "1" || process.env.SMOKE_TARGET === "live") {
    script = await loadTracker(playwright, origin);
  }
  guard = await startGuard(origin);
  browser = await playwright[process.env.BROWSER || "chromium"].launch({ proxy: guard.proxy });
  await guard.verify(browser);
});
after(async () => {
  try {
    await browser?.close();
  } finally {
    await guard?.stop();
  }
});

async function newPage(t, width, height, { live = false, ...options } = {}) {
  const external = live || process.env.CHECK_ASSETS === "1";
  const page = await browser.newPage({
    viewport: { width, height }, reducedMotion: "reduce", ...options, serviceWorkers: "block",
  });
  page.setDefaultTimeout(live ? 15000 : 6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    if (!page.isClosed()) await page.close();
    assert.deepEqual(errors, []);
  });
  // Set the destination before the deferred tracker runs in any document,
  // including live pages, the 404 response and new tabs. Keep SRI intact.
  const context = page.context();
  await context.addInitScript((hostUrl) => { window.umamiConfig = { hostUrl }; }, collector);
  await context.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === tracker) {
      if (req.method() === "GET" && url.href === tracker + "/script.js") {
        return external && script ? route.fulfill(script) : route.abort();
      }
      errors.push("Unexpected request to production Umami: " + req.method() + " " + url.pathname);
      return route.abort();
    }
    if (url.href === collector + "/api/send" && req.method() === "POST") {
      return route.fulfill({ json: {}, headers: cors });
    }
    if (req.method() !== "GET") return route.abort();
    if (url.origin === origin) {
      if (live) return route.continue();
      const file = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
      return route.fulfill({ path: join(__dirname, "..", file) });
    }
    if (external && fonts.includes(url.hostname)) return route.continue();
    return route.abort();
  });
  return page;
}

async function open(t, path, width, height, options) {
  const page = await newPage(t, width, height, options);
  const response = await page.goto(origin + path);
  assert.equal(response.status(), 200, response.url());
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function inView(page, selector) {
  await page.waitForFunction((s) => {
    const box = document.querySelector(s)?.getBoundingClientRect();
    return box?.height && box.top >= document.querySelector("header.site").getBoundingClientRect().bottom &&
      box.bottom <= innerHeight + 1;
  }, selector).catch(async (error) => {
    const state = await page.evaluate((s) => ({
      selector: s,
      url: location.href,
      focus: document.activeElement.id || document.activeElement.tagName,
      activeBuild: document.body.dataset.activeBuild,
      scroll: window.scrollY,
      heading: document.querySelector("#selected-build-title")?.getBoundingClientRect().top,
      top: document.querySelector(s)?.getBoundingClientRect().top,
    }), selector);
    throw new Error(JSON.stringify(state), { cause: error });
  });
}

module.exports = { newPage, open, inView, origin, cors, tracker, collector };
