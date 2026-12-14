// Serve the checkout under its canonical origin so the tracker sees its allowed domain.
// Only the opt-in asset checks allow external GETs. All writes are intercepted.
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const { join } = require("node:path");
const playwright = require("playwright");

const origin = "https://www.stevennaviaux.com";
const external = process.env.CHECK_ASSETS === "1";
const cors = { "Access-Control-Allow-Origin": "*" };
let browser;
before(async () => { browser = await playwright[process.env.BROWSER || "chromium"].launch(); });
after(async () => { await browser?.close(); });

async function open(t, path, width, height, options = {}) {
  const page = await browser.newPage({
    viewport: { width, height }, reducedMotion: "reduce", ...options,
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route("**/*", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== "GET") return route.abort();
    if (url.origin === origin) {
      const file = url.pathname.endsWith("/") ? url.pathname + "index.html" : url.pathname;
      return route.fulfill({ path: join(__dirname, "..", file) });
    }
    if (external && (url.href === "https://umami.naviauxlab.com/script.js" ||
        ["fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname))) return route.continue();
    return route.abort();
  });
  await page.route("https://umami.naviauxlab.com/api/**", (route) =>
    route.fulfill({ json: {}, headers: cors }));
  await page.goto(origin + path);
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

test("Contact stays clickable across the progress rail and both indicators agree", async (t) => {
  const p = await open(t, "/", 1280, 900);
  const button = p.locator(".hero-copy a").first();
  await button.click();
  assert.equal(new URL(p.url()).hash, "#contact");
  await p.evaluate(() => scrollTo(0, 130));
  await button.click({ position: { x: 26, y: 18 } });
  await inView(p, "#contact h2");
  await p.evaluate(() => scrollTo(0, document.querySelector("#lab").offsetTop - 320));
  await p.waitForSelector('header.site a[href="#signal"][aria-current]');
  assert.equal(await p.locator(".spine-node.active").getAttribute("href"), "#signal");
});

test("Lab reveals even when the grid is taller than eight screens", async (t) => {
  const p = await open(t, "/#lab", 640, 260, { reducedMotion: "no-preference", hasTouch: true });
  await p.locator("#lab .grid2").evaluate((e) => e.scrollIntoView({ behavior: "instant" }));
  await p.waitForFunction(() => {
    const cards = [...document.querySelectorAll("#lab .card")];
    return cards.length === 4 && cards.every((el) => getComputedStyle(el).opacity === "1");
  });
});

test("Screenshots keep their natural proportions and map descriptions stay readable", async (t) => {
  const p = await open(t, "/", 1440, 900);
  for (const path of ["/", "/builds/?full=1"]) {
    if (path !== "/") await p.goto(origin + path);
    const shots = p.locator(".shot, .build-shot");
    assert.equal(await shots.count(), 3);
    await shots.evaluateAll((imgs) => Promise.all(imgs.map((img) => {
      img.loading = "eager";
      return img.decode();
    })));
    for (const width of [1440, 768, 390, 320]) {
      await p.setViewportSize({ width, height: 844 });
      assert.ok(await shots.evaluateAll((imgs) => imgs.every((img) =>
        Math.abs(img.clientHeight - img.clientWidth * img.naturalHeight / img.naturalWidth) <= 1)));
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (path === "/") {
        assert.equal(await p.locator(".map-regions dd:visible").count(), 4);
        assert.ok(await p.locator(".map-regions dd").evaluateAll((els) =>
          els.every((el) => parseFloat(getComputedStyle(el).fontSize) >= 13)));
      }
    }
  }
});

test("Mobile links open the selected article, survive rotation and keep skip navigation independent", async (t) => {
  const p = await open(t, "/builds/#brain", 390, 844, { hasTouch: true });
  await inView(p, '[data-selected-build="brain"] h2:focus');
  await p.setViewportSize({ width: 844, height: 390 });
  await inView(p, "#brain h2");
  assert.equal(await p.locator(".build-detail h2:visible").count(), 4);
  assert.equal(await p.locator("#build-detail").getAttribute("data-build"), "talos");
  await p.setViewportSize({ width: 390, height: 844 });
  await inView(p, '[data-selected-build="brain"] h2:focus');
  const selections = [];
  p.on("request", (request) => {
    if (request.url().includes("/partials/builds/")) selections.push(request.url());
  });
  await p.locator(".skip-link").press("Enter");
  await p.waitForURL("**/#main");
  await inView(p, "#builds-title");
  assert.deepEqual(selections, []);
  assert.equal(await p.locator("#build-detail").getAttribute("data-build"), "brain");
});

test("A failed mobile build still opens the selected static article", async (t) => {
  const p = await open(t, "/builds/", 390, 844);
  await p.route("**/partials/builds/life-hub.html", (route) => route.fulfill({ status: 503 }));
  await p.locator('.build-index a[href="#life-hub"]').click();
  await inView(p, ".build-error h2:focus");
  await p.locator(".build-error a").click();
  await p.waitForURL("**/builds/?full=1#life-hub");
  await inView(p, "#life-hub h2");
});

test("Talos title clears the tablet header", async (t) => {
  const p = await open(t, "/builds/", 768, 1024);
  await p.locator('nav.links a[href="#talos"]').click();
  await inView(p, "#selected-build-title");
});

test("Leaving the menu reveals the focused build, and narrow navigation fits", async (t) => {
  const p = await open(t, "/builds/", 390, 844);
  await p.locator("#mobile-nav-toggle").press("Enter");
  await p.waitForSelector("#mobile-nav-panel");
  await p.locator(".build-index a").first().focus();
  await p.waitForSelector("#mobile-nav-panel", { state: "hidden" });
  await p.keyboard.press("Enter");
  await inView(p, "#selected-build-title:focus");
  await p.setViewportSize({ width: 320, height: 568 });
  await p.goto(origin + "/#patterns");
  await p.waitForFunction(() => document.querySelector("[data-nav-current]").textContent === "Failure modes");
  await p.locator("#mobile-nav-toggle").click();
  await p.waitForSelector("#mobile-nav-panel");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test("No-script metrics, working fallbacks and accurate CI result", async (t) => {
  const p = await open(t, "/", 390, 844, { javaScriptEnabled: false });
  assert.deepEqual(await p.locator(".stat b").allTextContents(), ["9+", "99.9%", "3,000+", "19", "3", "300+"]);
  assert.equal(await p.locator("#chaosBtn:visible, .hint:visible").count(), 0);
  assert.doesNotMatch(await p.locator("body").innerText(), /calculating|--:--/);
  assert.match(await p.locator('a[href*="shipping-fast"] strong').innerText(), /10-Minute CI Run to 7 Minutes/);
  await p.goto(origin + "/builds/#talos");
  await inView(p, "#selected-build-title");
  assert.equal(await p.locator(".build-detail h2:visible").count(), 4);
});

for (const width of [390, 1440]) {
  test("Contact validates, preserves new edits and shows feedback at " + width + "px", async (t) => {
    const p = await open(t, "/#contact", width, 844);
    const message = p.locator("textarea");
    const name = p.locator("input[name=name]");
    const send = p.locator("form button");
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const requests = [];
    await p.route("https://formspree.io/**", async (route) => {
      requests.push(route.request().postData());
      await pending;
      await route.fulfill({ status: requests.length === 2 ? 422 : 200, json: {}, headers: cors });
    });
    await name.fill("   ");
    await p.locator("input[type=email]").fill("test@example.invalid");
    await p.locator("select").selectOption({ index: 1 });
    await message.fill("   ");
    await send.click();
    assert.ok(await name.evaluate((el) => !el.validity.valid));
    await name.fill("QA");
    await send.click();
    assert.ok(await message.evaluate((el) => !el.validity.valid));
    assert.equal(requests.length, 0);
    await message.fill("Original");
    await send.click();
    await p.waitForSelector('[data-state="sending"]');
    await message.fill("Correction");
    release();
    await p.waitForSelector('[data-state="success"]');
    assert.match(requests[0], /Original/);
    assert.doesNotMatch(requests[0], /Correction/);
    assert.equal(await message.inputValue(), "Correction");
    assert.match(await p.locator(".form-status").innerText(), /unsent/);
    await message.fill("Retry");
    assert.equal(await p.locator(".form-status").innerText(), "");
    await send.evaluate((el) => scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 8));
    await send.click();
    await inView(p, '[data-state="error"]');
    assert.equal(await message.inputValue(), "Retry");
    await send.click();
    await inView(p, '[data-state="success"]');
    assert.equal(await message.inputValue(), "");
    await message.fill("New draft");
    assert.equal(await p.locator(".form-status").innerText(), "");
  });
}

test("Browser accepts the live Umami script on all three local documents", { skip: !external }, async (t) => {
  const p = await open(t, "/", 1440, 900);
  for (const path of ["/", "/builds/", "/404.html"]) {
    if (path !== "/") await p.goto(origin + path);
    assert.equal(await p.evaluate(() => typeof window.umami?.track), "function", path);
  }
});
