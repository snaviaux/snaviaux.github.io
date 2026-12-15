const assert = require("node:assert/strict");
const { test } = require("node:test");
const { newPage, open, origin, tracker, collector } = require("./browser.cjs");

function observeShifts() {
  if (!PerformanceObserver.supportedEntryTypes.includes("layout-shift")) return;
  // CLS is the largest shift cluster, with gaps under 1 s and a 5 s maximum.
  let start = 0, last = 0, score = 0;
  window.testCLS = 0;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.hadRecentInput) continue;
      if (!score || entry.startTime - last >= 1000 || entry.startTime - start >= 5000) {
        start = entry.startTime;
        score = 0;
      }
      last = entry.startTime;
      score += entry.value;
      window.testCLS = Math.max(window.testCLS, score);
    }
  }).observe({ type: "layout-shift", buffered: true });
}

async function layout() {
  // Give the browser a paint and a chance to deliver layout-shift entries.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return {
    header: document.querySelector("header.site").getBoundingClientRect().bottom,
    main: document.querySelector("main").getBoundingClientRect().top,
    cls: window.testCLS,
  };
}

for (const [width, height] of [[412, 823], [1350, 940]]) {
  for (const path of ["/", "/builds/"]) {
    test(`Delayed navigation keeps ${path} stable at ${width}px`, async (t) => {
      const mobile = width === 412;
      const page = await newPage(t, width, height, { isMobile: mobile, hasTouch: mobile, reducedMotion: "no-preference" });
      await page.addInitScript(observeShifts);
      const hold = Promise.withResolvers();
      let intercepted = false;
      await page.route(origin + "/assets/site-ui.js*", async (route) => {
        intercepted = true;
        await hold.promise;
        await route.fallback();
      });
      let before;
      try {
        await page.goto(origin + path, { waitUntil: "commit" });
        await page.locator("main h1").waitFor();
        // WebKit can expose the unstyled DOM before the CSS arrives, and its
        // fonts.ready promise can wait on the very script we are holding.
        await page.waitForFunction(() =>
          getComputedStyle(document.querySelector("header.site")).display === "flex" &&
          [...document.fonts].every((font) => font.status !== "loading"));
        // Viewport setup can mark shifts as recent input for the next 500 ms.
        await page.waitForTimeout(550);
        before = await page.evaluate(layout);
        assert.ok(intercepted, "Navigation script must be pending at first paint");
      } finally {
        hold.resolve();
      }
      await page.waitForLoadState("load");
      await page.evaluate(() => document.fonts.ready);
      const after = await page.evaluate(layout);
      const evidence = JSON.stringify({ before, after });
      if (mobile) {
        assert.ok(before.header <= 64 && after.header <= 64, evidence);
        const toggle = page.locator("#mobile-nav-toggle");
        assert.match(await toggle.ariaSnapshot(), /Menu (Start|Talos)/);
        await toggle.tap();
        assert.match(await toggle.ariaSnapshot(), /Close (Start|Talos)/);
      }
      assert.ok(Math.abs(before.header - after.header) <= 1, evidence);
      assert.ok(Math.abs(before.main - after.main) <= 1, evidence);
      if (after.cls !== undefined || page.context().browser().browserType().name() === "chromium") {
        assert.ok(after.cls <= 0.10, evidence);
      }
    });
  }
}

for (const path of ["/", "/builds/"]) {
  test(`Late web fonts keep the first screen stable on ${path}`, {
    skip: !process.env.CI && process.env.CHECK_ASSETS !== "1",
  }, async (t) => {
    assert.equal(process.env.CHECK_ASSETS, "1", "Set CHECK_ASSETS=1 in CI");
    const page = await newPage(t, 1350, 940);
    await page.addInitScript(observeShifts);
    const hold = Promise.withResolvers();
    let requested = false;
    await page.route("https://fonts.gstatic.com/**", async (route) => {
      requested = true;
      await hold.promise;
      await route.fallback();
    });
    const heroHeight = () => page.locator("main .hero").evaluate((el) => el.getBoundingClientRect().height);
    let before;
    try {
      await page.goto(origin + path, { waitUntil: "domcontentloaded" });
      // Force a fallback paint even on runners with a fast connection.
      await page.waitForTimeout(550);
      before = await heroHeight();
      assert.ok(requested, "Expected a pending web font request");
    } finally {
      hold.resolve();
    }
    await page.evaluate(() => document.fonts.ready);
    const { cls } = await page.evaluate(layout);
    const after = await heroHeight();
    const evidence = JSON.stringify({ before, after, cls });
    assert.ok(Math.abs(before - after) <= 1, evidence);
    if (cls !== undefined) assert.ok(cls <= 0.10, evidence);
    // Some system fonts happen to wrap identically to Inter.
    const sheet = await page.locator('link[rel="stylesheet"][href*="fonts.googleapis.com"]').getAttribute("href");
    assert.equal(new URL(sheet).searchParams.get("display"), "optional");
  });

  for (const [width, height] of [[390, 844], [1440, 900]]) {
    test(`Umami reports paint metrics without query or hash on ${path} at ${width}px`, {
      skip: !process.env.CI && process.env.CHECK_ASSETS !== "1",
    }, async (t) => {
      assert.equal(process.env.CHECK_ASSETS, "1", "Set CHECK_ASSETS=1 in CI");
      const page = await open(t, path + "?private-query#private-hash", width, height, {
        isMobile: width === 390, hasTouch: width === 390,
      });
      assert.equal(await page.locator("script[data-website-id]").getAttribute("data-performance"), "true");

      // Let both the browser and the pinned tracker observe a paint before flushing.
      await page.waitForFunction(() => new Promise((resolve) => {
        const observer = new PerformanceObserver(() => {
          observer.disconnect();
          resolve(true);
        });
        observer.observe({ type: "largest-contentful-paint", buffered: true });
      }));
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url() === collector + "/api/send" &&
          r.request().method() === "POST" && r.request().postDataJSON().type === "performance"),
        page.evaluate(() => window.dispatchEvent(new Event("pagehide"))),
      ]);
      const request = response.request();
      const { payload } = request.postDataJSON();
      assert.equal(payload.website, "bd5ea328-8098-4c85-b3f9-f597d5456130");
      assert.equal(payload.url, origin + path);
      assert.doesNotMatch(request.postData(), /private-query|private-hash/);
      for (const key of ["lcp", "fcp", "duration"]) {
        assert.ok(Number.isFinite(payload[key]) && payload[key] > 0, `${key} was ${payload[key]}`);
      }
    });
  }
}

test("Typing before Umami loads sends exactly one form start without field contents", {
  skip: !process.env.CI && process.env.CHECK_ASSETS !== "1",
}, async (t) => {
  assert.equal(process.env.CHECK_ASSETS, "1", "Set CHECK_ASSETS=1 in CI");
  const page = await newPage(t, 390, 844, { isMobile: true, hasTouch: true });
  const hold = Promise.withResolvers();
  await page.route(tracker + "/script.js", async (route) => {
    await hold.promise;
    await route.fallback();
  });
  await page.addInitScript(() => {
    document.addEventListener("load", (event) => {
      if (event.target.src?.includes("/assets/contact-form.js")) window.contactReady = true;
    }, true);
  });
  const starts = [];
  const isStart = (r) => r.url() === collector + "/api/send" && r.method() === "POST" &&
    r.postDataJSON().payload?.name === "contact-form-start";
  page.on("request", (r) => {
    if (isStart(r)) starts.push(r.postData());
  });
  let firstStart;
  try {
    await page.goto(origin + "/#contact", { waitUntil: "commit" });
    await page.waitForFunction(() => window.contactReady && !window.umami);
    await page.locator("input[name=name]").fill("Private name");
    await page.locator("textarea").fill("Private draft");
    firstStart = page.waitForResponse((r) => isStart(r.request()));
  } finally {
    hold.resolve();
  }
  await firstStart;
  // No additional input should be needed to deliver the pending start.
  assert.equal(starts.length, 1);
  await page.locator("textarea").fill("Private update");
  assert.equal(starts.length, 1);
  assert.doesNotMatch(starts[0], /Private/);
});
