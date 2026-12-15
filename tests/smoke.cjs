// Exercise the same journey before and after deployment. Never send real writes.
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { test } = require("node:test");
const { newPage, open, inView, origin, collector, cors } = require("./browser.cjs");

const target = process.env.SMOKE_TARGET;
assert.ok(["checkout", "live"].includes(target), "Set SMOKE_TARGET to checkout or live");
const live = target === "live";

async function checkPage(page, card) {
  await page.waitForLoadState("load");
  assert.equal(await page.evaluate(() => typeof window.umami?.track), "function", page.url());
  // A script attribute would override the test collector set before page load.
  assert.equal(await page.locator("script[data-website-id]").getAttribute("data-host-url"), null);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    "Horizontal overflow on " + page.url());
  if (card) {
    assert.equal(await page.locator("script[data-website-id]").getAttribute("data-performance"), "true");
    const url = await page.locator('meta[property="og:image"]').getAttribute("content");
    assert.equal(url, origin + "/assets/og-" + card + ".png");
    const size = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    }, url);
    assert.deepEqual(size, [1200, 630], url);
  }
}

function isReport(response, type) {
  const request = response.request();
  if (response.url() !== collector + "/api/send" || request.method() !== "POST" || !response.ok()) return false;
  const report = request.postDataJSON();
  return report.type === type && (type !== "event" || !report.payload.name);
}

test("Umami pageviews and timed reports stay isolated on " + target, async (t) => {
  const page = await newPage(t, 1440, 900, { live });
  // Wait through the tracker's real reporting timer, without triggering pagehide.
  const [view, metrics] = await Promise.all([
    page.waitForResponse((r) => isReport(r, "event"), { timeout: 30000 }),
    page.waitForResponse((r) => isReport(r, "performance"), { timeout: 30000 }),
    page.goto(origin + "/builds/"),
  ]);
  for (const response of [view, metrics]) {
    assert.equal(response.request().postDataJSON().payload.url, origin + "/builds/");
  }
});

for (const [device, width, height] of [["desktop", 1440, 900], ["mobile", 390, 844]]) {
  const mobile = device === "mobile";
  const options = { live, isMobile: mobile, hasTouch: mobile };
  const activate = (locator) => mobile ? locator.tap() : locator.click();

  test("Closing " + device + " pages early keeps Umami isolated on " + target, async (t) => {
    // Late keepalive requests can outlive page listeners. Leave the proxy
    // running through browser exit and exercise real teardown repeatedly.
    for (let i = 0; i < 4; i++) {
      const page = await newPage(t, width, height, options);
      await Promise.all([
        page.waitForResponse((r) => isReport(r, "event")),
        page.goto(origin + "/"),
      ]);
      await activate(page.locator("#chaosBtn"));
      await page.close();
    }
  });

  test(device + " on " + target + ": home, build, walkthrough, contact and 404", async (t) => {
    const page = await open(t, "/", width, height, options);
    await checkPage(page, "home");
    if (mobile) await page.locator("#mobile-nav-toggle").tap();
    const nav = mobile ? "#mobile-nav-panel" : "nav.links";
    await activate(page.locator(nav + ' a[data-umami-event="builds-open"]'));
    await page.waitForURL(origin + "/builds/");
    await checkPage(page, "builds");

    await activate(page.locator('.build-index a[href="#life-hub"]'));
    await page.waitForURL(origin + "/builds/#life-hub");
    const article = mobile ? '[data-selected-build="life-hub"]' : "#life-hub";
    await inView(page, article + " h2");
    assert.equal(await page.locator(article + " h2").innerText(), "Life Hub");
    await activate(page.locator(article + ' a[data-umami-event="contact-open"]'));
    await page.waitForURL(origin + "/#contact");
    await inView(page, "#contact h2");

    // Verify the form and success event without creating a lead or a visit.
    const endpoint = "https://formspree.io/f/xlgqrgde";
    const submissions = [];
    await page.route(endpoint, (route) => {
      if (route.request().method() === "POST") submissions.push(route.request().postData());
      return route.fulfill({ json: {}, headers: cors });
    });
    const form = page.locator("[data-contact-form]");
    assert.equal(await form.getAttribute("data-endpoint"), endpoint);
    await form.locator("[name=name]").fill("Browser check");
    await form.locator("[name=email]").fill("smoke@example.invalid");
    await form.locator("select").selectOption({ label: "Hiring or full-time role" });
    await form.locator("textarea").fill("Synthetic smoke check");
    const [event] = await Promise.all([
      page.waitForRequest((req) => req.url() === collector + "/api/send" && req.method() === "POST" &&
        req.postDataJSON().payload?.name === "contact-form-submit"),
      activate(form.locator("button[type=submit]")),
    ]);
    await inView(page, '[data-form-status][data-state="success"]');
    assert.equal(submissions.length, 1);
    for (const value of ["Browser check", "smoke@example.invalid", "Hiring or full-time role", "Synthetic smoke check"]) {
      assert.ok(submissions[0].includes(value), "Missing form value: " + value);
    }
    assert.deepEqual(event.postDataJSON().payload.data, { project_type: "hiring", result: "success" });
    assert.doesNotMatch(event.postData(), /Browser check|smoke@example|Synthetic smoke/);

    const missingUrl = origin + "/portfolio-ci-404-test";
    if (!live) {
      // Only Pages itself can verify how the host handles a missing path.
      await page.route(missingUrl, (route) => route.fulfill({
        status: 404, path: join(__dirname, "..", "404.html"),
      }));
    }
    const missing = await page.goto(missingUrl);
    assert.equal(missing.status(), 404);
    assert.match(await page.locator("#incident-title").innerText(), /Page not found/);
    await checkPage(page);
    await activate(page.getByRole("link", { name: "Back to home" }));
    await page.waitForURL(origin + "/");
    await page.locator("#hero-title").waitFor();
  });
}
