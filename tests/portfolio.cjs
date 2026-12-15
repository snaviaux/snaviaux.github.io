const assert = require("node:assert/strict");
const { test } = require("node:test");
const { newPage, open, inView, origin, cors, tracker, collector } = require("./browser.cjs");

test("#1 Contact stays clickable across the progress rail and on touch screens", async (t) => {
  const p = await open(t, "/", 1280, 900);
  const button = p.locator('.hero-copy a[href="#contact"]');
  await button.click();
  assert.equal(new URL(p.url()).hash, "#contact");
  await inView(p, "#contact h2");
  await p.evaluate(() => scrollTo(0, 130));
  await button.click({ position: { x: 26, y: 18 } });
  await inView(p, "#contact h2");

  const mobile = await open(t, "/", 390, 844, { hasTouch: true });
  await mobile.locator('.hero-copy a[href="#contact"]').tap();
  await mobile.waitForURL("**/#contact");
  await inView(mobile, "#contact h2");
});

test("#16 The header and progress rail track the same section", async (t) => {
  const p = await open(t, "/", 1280, 900);
  for (const id of ["top", "signal", "lab", "patterns", "footprint", "writing", "contact"]) {
    await p.locator("#" + id).evaluate((el) => scrollTo(0, el.offsetTop));
    await p.waitForSelector(`.spine-node.active[href="#${id}"]`);
    const expected = ["top", "footprint"].includes(id) ? [] : ["#" + id];
    assert.deepEqual(await p.locator("nav.links [aria-current]").evaluateAll((links) =>
      links.map((link) => link.getAttribute("href"))), expected);
  }
  // Lab is already visible, but the current section is still Signal.
  await p.locator("#lab").evaluate((el) => scrollTo(0, el.offsetTop - 320));
  await p.waitForSelector('header.site a[href="#signal"][aria-current]');
  assert.equal(await p.locator(".spine-node.active").getAttribute("href"), "#signal");
});

test("#2 Lab reveals even when the grid is taller than eight screens", async (t) => {
  for (const height of [260, 360]) {
    const p = await open(t, "/#lab", 640, height, { reducedMotion: "no-preference", hasTouch: true });
    await p.locator("#lab .grid2").evaluate((e) => e.scrollIntoView({ behavior: "instant" }));
    await p.waitForFunction(() => {
      const cards = [...document.querySelectorAll("#lab .card")];
      return cards.length === 4 && cards.every((el) => getComputedStyle(el).opacity === "1");
    });
  }
});

// A breakpoint can transition padding and font sizes after the resize event.
async function resize(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.waitForFunction(() => !document.getAnimations().some((a) => a instanceof CSSTransition));
}

test("#5, #17 Screenshots keep their natural proportions and map descriptions stay readable", async (t) => {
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
      await resize(p, width, 844);
      assert.ok(await shots.evaluateAll((imgs) => imgs.every((img) =>
        img.clientWidth > 0 &&
        Math.abs(img.clientHeight - img.clientWidth * img.naturalHeight / img.naturalWidth) <= 1)));
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (path === "/") {
        assert.equal(await p.locator(".map-regions dd:visible").count(), 4);
        assert.ok(await p.locator(".map-regions dd").evaluateAll((els, min) =>
          els.every((el) => parseFloat(getComputedStyle(el).fontSize) >= min), width < 1181 ? 14 : 13));
      }
    }
  }
});

function watchBuildRequests(page) {
  const requests = [];
  page.on("request", (request) => {
    if (request.url().includes("/partials/builds/")) requests.push(request.url());
  });
  return requests;
}

test("#3 A fast mobile fragment keeps focus after the browser resolves the initial hash", async (t) => {
  const p = await open(t, "/builds/", 390, 844, { hasTouch: true });
  // Hold the last deferred script until the article has arrived. Without this
  // ordering WebKit can finish its native fragment navigation before the swap.
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  await p.route(tracker + "/script.js", async (route) => {
    await pending;
    await route.abort();
  });
  const heading = '[data-selected-build="brain"] h2';
  try {
    await p.goto(origin + "/builds/?early-swap#brain", { waitUntil: "commit" });
    await p.waitForSelector(heading);
    assert.equal(await p.evaluate(() => document.readyState), "interactive");
  } finally {
    release();
  }
  await p.waitForLoadState("load");
  await inView(p, heading + ":focus");
});

for (const [slug, reducedMotion = "reduce"] of [
  ["talos"], ["openclaw"], ["life-hub"], ["brain"], ["openclaw", "no-preference"],
]) {
  test(`#3, #8 Mobile link to ${slug} preserves the article and focus across rotation (${reducedMotion})`, async (t) => {
    const p = await open(t, "/builds/#" + slug, 390, 844, { hasTouch: true, reducedMotion });
    const heading = `[data-selected-build="${slug}"] h2`;
    // Talos starts as a native fragment. Only swapped articles move keyboard focus.
    await inView(p, slug === "talos" ? heading : heading + ":focus");
    assert.equal(await p.locator(".build-detail h2:visible").count(), 1);
    const requests = watchBuildRequests(p);
    await resize(p, 844, 390);
    await p.waitForSelector("html:not(.builds-enhanced)");
    await inView(p, slug === "talos" ? "#selected-build-title:focus" : `#${slug} h2:focus`);
    assert.equal(await p.locator("body").getAttribute("data-active-build"), slug);
    assert.equal(new URL(p.url()).hash, "#" + slug);
    assert.equal(await p.locator(".build-detail h2:visible").count(), 4);
    assert.equal(await p.locator("#build-detail").getAttribute("data-build"), "talos");
    assert.deepEqual(requests, [], "Desktop archive should restore from the original document");
    await resize(p, 390, 844);
    // Talos reuses the same heading, so its focus alone cannot prove the
    // media-query listener has rebuilt the portrait layout.
    await p.waitForSelector("html.builds-enhanced");
    await inView(p, heading + ":focus");
    assert.equal(new URL(p.url()).hash, "#" + slug);
    assert.equal(await p.locator(".build-detail h2:visible").count(), 1);
  });
}

test("First project tap works while the tracker is still loading", async (t) => {
  const p = await newPage(t, 390, 844, { isMobile: true, hasTouch: true });
  const hold = Promise.withResolvers();
  await p.route(tracker + "/script.js", async (route) => {
    await hold.promise;
    await route.abort();
  });
  const requests = watchBuildRequests(p);
  try {
    await p.goto(origin + "/builds/", { waitUntil: "commit" });
    await p.waitForSelector("html.builds-enhanced");
    await p.locator('.build-index a[href="#life-hub"]').tap();
    await inView(p, '[data-selected-build="life-hub"] h2:focus');
    assert.equal(await p.evaluate(() => document.readyState), "interactive");
  } finally {
    hold.resolve();
  }
  await p.waitForLoadState("load");
  assert.equal(new URL(p.url()).hash, "#life-hub");
  await p.locator('.build-index a[href="#brain"]').tap();
  await inView(p, '[data-selected-build="brain"] h2:focus');
  assert.deepEqual(requests, ["life-hub", "brain"].map((slug) => origin + "/partials/builds/" + slug + ".html"));
});

test("Skip to content supersedes a slow project response", async (t) => {
  const p = await open(t, "/builds/", 390, 844, { hasTouch: true });
  const hold = Promise.withResolvers();
  await p.route("**/partials/builds/brain.html", async (route) => {
    await hold.promise;
    await route.fallback();
  });
  await p.evaluate(() => document.addEventListener("htmx:afterRequest", () => { window.requestDone = true; }, { once: true }));
  try {
    await p.locator('.build-index a[href="#brain"]').press("Enter");
    await p.waitForSelector('#build-detail[aria-busy="true"]');
    await p.locator(".skip-link").press("Enter");
    await p.waitForURL("**/#main");
  } finally {
    hold.resolve();
  }
  await p.waitForFunction(() => window.requestDone);
  await inView(p, "#builds-title");
  assert.equal(new URL(p.url()).hash, "#main");
  assert.equal(await p.locator("#build-detail").getAttribute("data-build"), "talos");
  assert.equal(await p.locator("#build-detail").getAttribute("aria-busy"), "false");
});

test("Returning to portrait keeps the article reached by scrolling in landscape", async (t) => {
  const p = await open(t, "/builds/#brain", 390, 844, { hasTouch: true });
  await inView(p, '[data-selected-build="brain"] h2:focus');
  await resize(p, 844, 390);
  await inView(p, "#brain h2:focus");
  await p.locator("#life-hub").evaluate((el) => el.scrollIntoView());
  await p.waitForSelector('body[data-active-build="life-hub"]');
  const historyLength = await p.evaluate(() => history.length);
  await resize(p, 390, 844);
  await inView(p, '[data-selected-build="life-hub"] h2:focus');
  assert.equal(new URL(p.url()).hash, "#life-hub");
  assert.equal(await p.evaluate(() => history.length), historyLength);
});

test("#15 Skip navigation preserves the selected article", async (t) => {
  const p = await open(t, "/builds/#brain", 390, 844, { hasTouch: true });
  await inView(p, '[data-selected-build="brain"] h2:focus');
  const selections = watchBuildRequests(p);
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

test("#10 Talos title clears the tablet header", async (t) => {
  const p = await open(t, "/builds/", 768, 1024);
  await p.locator('nav.links a[href="#talos"]').click();
  await inView(p, "#selected-build-title");
});

test("A delayed menu script respects a section chosen before it starts", async (t) => {
  const p = await newPage(t, 390, 844, { isMobile: true, hasTouch: true });
  const hold = Promise.withResolvers();
  await p.route(origin + "/assets/site-ui.js*", async (route) => {
    await hold.promise;
    await route.fallback();
  });
  try {
    await p.goto(origin + "/", { waitUntil: "commit" });
    await p.locator("#mobile-nav-toggle").tap();
    await p.locator('#mobile-nav-panel a[href="#signal"]').tap();
    await p.waitForURL("**/#signal", { waitUntil: "commit" });
    await inView(p, "#signal h2");
  } finally {
    hold.resolve();
  }
  await p.waitForLoadState("load");
  assert.ok(await p.locator("#mobile-nav-panel").isHidden());
  await inView(p, "#signal h2");
});

test("Without JavaScript, tabbing out of the menu exposes the focused card", async (t) => {
  const p = await open(t, "/builds/", 680, 600, { isMobile: true, hasTouch: true, javaScriptEnabled: false });
  await p.locator("#mobile-nav-toggle").press("Enter");
  const tab = process.platform === "darwin" && process.env.BROWSER === "webkit" ? "Alt+Tab" : "Tab";
  await p.locator("#mobile-nav-panel a").last().press(tab);
  const card = p.locator('.build-index a[href="#talos"]:focus');
  assert.ok(await card.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }));
});

for (const [path, hash] of [["/", "#signal"], ["/builds/", "#brain"]]) {
  test("Back closes a reopened menu on " + path, async (t) => {
    const p = await open(t, path, 390, 844, { isMobile: true, hasTouch: true });
    const toggle = p.locator("#mobile-nav-toggle");
    await toggle.tap();
    await p.locator('#mobile-nav-panel a[href="' + hash + '"]').tap();
    await p.waitForURL("**/" + hash);
    await toggle.tap();
    await p.waitForSelector("#mobile-nav-panel");
    await p.goBack();
    await p.waitForURL(origin + path);
    assert.ok(await p.locator("#mobile-nav-panel").isHidden());
  });
}

test("#9 Escape restores toggle focus and Tab closes the menu before opening a build", async (t) => {
  const p = await open(t, "/builds/", 390, 844);
  const toggle = p.locator("#mobile-nav-toggle");
  await toggle.press("Enter");
  await p.waitForSelector("#mobile-nav-panel");
  await p.locator("#mobile-nav-panel a").first().press("Escape");
  await p.waitForSelector("#mobile-nav-panel", { state: "hidden" });
  await p.waitForSelector("#mobile-nav-toggle:focus");
  await toggle.press("Enter");
  // On macOS, WebKit uses Option+Tab to include links in keyboard navigation.
  const tabLinks = process.platform === "darwin" && process.env.BROWSER === "webkit" ? "Alt+Tab" : "Tab";
  await p.locator("#mobile-nav-panel a").last().press(tabLinks);
  await p.waitForSelector("#mobile-nav-panel", { state: "hidden" });
  await p.waitForSelector('.build-index a[href="#talos"]:focus');
  await p.keyboard.press("Enter");
  await inView(p, "#selected-build-title:focus");
});

test("#11 Narrow navigation fits and the last link remains reachable in landscape", async (t) => {
  const p = await open(t, "/#patterns", 320, 568, { hasTouch: true });
  await p.waitForFunction(() => document.querySelector("[data-nav-current]").textContent === "Failure modes");
  await p.locator("#mobile-nav-toggle").tap();
  await p.waitForSelector("#mobile-nav-panel");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(await p.locator("#mobile-nav-toggle").evaluate((el) => el.getBoundingClientRect().right <= innerWidth));
  await resize(p, 568, 260);
  await p.locator('#mobile-nav-panel a[href="#contact"]').tap();
  await p.waitForURL("**/#contact");
  await p.waitForSelector("#mobile-nav-panel", { state: "hidden" });
  await p.waitForSelector("#contact h2:focus");
});

for (const width of [390, 1440]) {
  test(`#12, #18 No-script metrics, working fallbacks and accurate CI result at ${width}px`, async (t) => {
    const p = await open(t, "/", width, 844, { javaScriptEnabled: false });
    assert.deepEqual(await p.locator(".stat b:visible").allTextContents(), ["9+", "99.9%", "3,000+", "19", "3", "300+"]);
    assert.equal(await p.locator("#chaosBtn:visible, .hint:visible").count(), 0);
    assert.doesNotMatch(await p.locator("body").innerText(), /calculating|--:--/);
    assert.match(await p.locator('a[href*="shipping-fast"] strong:visible').innerText(), /10-Minute CI Run to 7 Minutes/);
    if (width === 390) {
      await p.locator("#mobile-nav-toggle").click();
      await p.locator('#mobile-nav-panel a[href="/builds/"]').click();
      await p.waitForURL(origin + "/builds/");
      await p.locator("#mobile-nav-toggle").click();
      await p.locator('#mobile-nav-panel a[href="#talos"]').click();
    } else {
      await p.goto(origin + "/builds/#talos");
    }
    await inView(p, "#selected-build-title");
    assert.equal(await p.locator(".build-detail h2:visible").count(), 4);
  });

  test(`#6, #7, #13, #14 Contact validates, preserves edits and shows feedback at ${width}px`, async (t) => {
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
      if (requests.length === 3) return route.abort("failed");
      await route.fulfill({ status: requests.length === 2 ? 422 : 200, json: {}, headers: cors });
    });
    await name.fill("   ");
    await p.locator("input[type=email]").fill("test@example.invalid");
    await p.locator("select").selectOption({ index: 1 });
    await message.fill("   ");
    await send.click();
    assert.ok(await name.evaluate((el) => el.matches(":invalid:focus")));
    await inView(p, ".lead-form label:has(input[name=name]:focus)");
    await name.fill("QA");
    await send.click();
    assert.ok(await message.evaluate((el) => el.matches(":invalid:focus")));
    assert.equal(requests.length, 0);
    await message.fill("Original");
    await send.click();
    await p.waitForSelector('[data-state="sending"]');
    assert.ok(await send.isDisabled());
    await name.press("Enter");
    await message.fill("Correction");
    release();
    await p.waitForSelector('[data-state="success"]');
    assert.equal(requests.length, 1);
    assert.match(requests[0], /Original/);
    assert.doesNotMatch(requests[0], /Correction/);
    assert.equal(await message.inputValue(), "Correction");
    assert.match(await p.locator(".form-status").innerText(), /unsent/);
    for (const draft of ["HTTP error", "Network error"]) {
      await message.fill(draft);
      assert.equal(await p.locator(".form-status").innerText(), "");
      await send.evaluate((el) => scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 8));
      await send.click();
      await inView(p, '[data-state="error"]');
      assert.equal(await message.inputValue(), draft);
    }
    await send.click();
    await inView(p, '[data-state="success"]');
    assert.equal(requests.length, 4);
    assert.equal(await message.inputValue(), "");
    await message.fill("New draft");
    assert.equal(await p.locator(".form-status").innerText(), "");
  });

  test(`Contact timeout preserves edits and allows a manual retry at ${width}px`, async (t) => {
    const p = await newPage(t, width, 844);
    await p.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await p.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
    await p.goto(origin + "/#contact");
    const message = p.locator("textarea");
    const send = p.locator("form button");
    const status = p.locator("[data-form-status]");
    const posts = [];
    await p.route("https://formspree.io/**", (route) => {
      posts.push(route.request().postData());
      // Leave the first POST pending until the browser cancels it.
      if (posts.length > 1) return route.fulfill({ json: {}, headers: cors });
    });
    await p.locator("input[name=name]").fill("QA");
    await p.locator("input[type=email]").fill("test@example.invalid");
    await p.locator("select").selectOption({ index: 1 });
    await message.fill("Original");
    await Promise.all([p.waitForRequest("https://formspree.io/**"), send.click()]);
    await message.fill("Correction");
    await p.clock.fastForward(19_999);
    assert.ok(await send.isDisabled());
    assert.equal(await status.getAttribute("data-state"), "sending");

    await p.clock.fastForward(1);
    await p.waitForSelector('[data-form-status][data-state="error"]');
    assert.match(await status.innerText(), /confirm delivery/i);
    assert.ok(await send.isEnabled());
    assert.equal(await message.inputValue(), "Correction");
    assert.equal(posts.length, 1);

    await send.click();
    await p.waitForSelector('[data-form-status][data-state="success"]');
    assert.equal(posts.length, 2);
    assert.match(posts[1], /Correction/);
    assert.equal(await message.inputValue(), "");
  });
}

// CI must never silently fall back to the offline suite.
test("Contact validation keeps the first invalid field and label below the header", async (t) => {
  const p = await open(t, "/#contact", 390, 844, { isMobile: true, hasTouch: true });
  const send = p.locator(".lead-form button[type=submit]");
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await send.tap();
    await inView(p, ".lead-form label:has(input[name=name]:focus:invalid)");
  }
});

test("#4 Umami accepts the pinned script, strips queries and hashes, and sends the right events", {
  skip: !process.env.CI && process.env.CHECK_ASSETS !== "1",
}, async (t) => {
  assert.equal(process.env.CHECK_ASSETS, "1", "Set CHECK_ASSETS=1 in CI");
  const p = await open(t, "/", 1440, 900);
  async function capture(action, path, name) {
    const [request] = await Promise.all([
      p.waitForRequest((r) => r.url() === collector + "/api/send" && r.method() === "POST" &&
        r.postDataJSON().type === "event"),
      action(),
    ]);
    const { payload } = request.postDataJSON();
    assert.equal(payload.website, "bd5ea328-8098-4c85-b3f9-f597d5456130");
    assert.equal(payload.url, origin + path);
    assert.equal(payload.name, name);
    assert.doesNotMatch(request.postData(), /private-query|private-hash/);
    return payload.data;
  }
  for (const path of ["/builds/", "/404.html", "/"]) {
    await capture(() => p.goto(origin + path + "?private-query#private-hash"), path);
    const script = p.locator('script[data-website-id]');
    assert.match(await script.getAttribute("integrity"), /^sha384-[A-Za-z0-9+/]{64}$/, path);
    assert.equal(await script.getAttribute("crossorigin"), "anonymous", path);
    assert.equal(await p.evaluate(() => typeof window.umami?.track), "function", path);
    if (path === "/builds/") {
      const data = await capture(() => p.locator('.build-index a[href="#life-hub"]').click(), path, "build-select");
      assert.equal(data.build, "life-hub");
    }
  }
  const data = await capture(() => p.locator('.hero-copy a[href="#contact"]').click(), "/", "contact-open");
  assert.equal(data.location, "home-hero");
});

// The same entry point runs locally and on every pull request.
require("./vitals.cjs");
require("./motion.cjs");
