// Use the canonical domain in both modes so Umami enforces its production allowlist.
const assert = require("node:assert/strict");
const { before, after } = require("node:test");
const { join } = require("node:path");
const playwright = require("playwright");

const origin = "https://www.stevennaviaux.com";
const tracker = "https://umami.naviauxlab.com";
const cors = { "Access-Control-Allow-Origin": "*" };
let browser;
before(async () => { browser = await playwright[process.env.BROWSER || "chromium"].launch(); });
after(async () => { await browser?.close(); });

async function newPage(t, width, height, { live = false, ...options } = {}) {
  const external = live || process.env.CHECK_ASSETS === "1";
  const page = await browser.newPage({
    viewport: { width, height }, reducedMotion: "reduce", ...options, serviceWorkers: "block",
  });
  page.setDefaultTimeout(live ? 15000 : 6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  // Context-wide and fail closed, including new tabs. Page-level routes may
  // simulate Formspree or a failed fragment, but no POST can reach a service.
  await page.context().route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === tracker && url.pathname === "/api/send") {
      return route.fulfill({ json: {}, headers: cors });
    }
    if (req.method() !== "GET") return route.abort();
    if (url.origin === origin) {
      if (live) return route.continue();
      const file = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
      return route.fulfill({ path: join(__dirname, "..", file) });
    }
    if (external && (url.href === tracker + "/script.js" ||
        ["fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname))) return route.continue();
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

module.exports = { newPage, open, inView, origin, cors, tracker };
