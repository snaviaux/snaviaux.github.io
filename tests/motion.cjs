const assert = require("node:assert/strict");
const { test } = require("node:test");
const { newPage, open, origin } = require("./browser.cjs");

for (const [width, height] of [[1440, 900], [390, 844]]) {
  test(`Topology respects visibility, motion preferences and manual pause at ${width}px`, async (t) => {
    const mobile = width === 390;
    const p = await open(t, "/", width, height, {
      reducedMotion: "no-preference", isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 3 : 1,
    });
    // Count actual redraws, including wasted work that isn't visible in a screenshot.
    await p.locator("#topology").evaluate((canvas) => {
      const ctx = canvas.getContext("2d");
      const clear = ctx.clearRect.bind(ctx);
      window.topologyDraws = 0;
      ctx.clearRect = (...args) => {
        window.topologyDraws++;
        clear(...args);
      };
    });
    async function expectMotion() {
      const start = await p.evaluate(() => window.topologyDraws);
      await p.waitForFunction((count) => window.topologyDraws >= count + 2, start);
    }
    async function expectStill(reason) {
      const draws = await p.evaluate(async () => {
        const frame = () => new Promise(requestAnimationFrame);
        // Allow for intersection and media change notifications and one static repaint.
        for (let i = 0; i < 3; i++) await frame();
        const start = window.topologyDraws;
        for (let i = 0; i < 6; i++) await frame();
        return window.topologyDraws - start;
      });
      assert.equal(draws, 0, reason);
    }

    await expectMotion();
    await p.locator("#contact").evaluate((el) => el.scrollIntoView({ behavior: "instant" }));
    assert.ok(await p.locator("#topology").evaluate((el) => el.getBoundingClientRect().bottom <= 0));
    await expectStill("Canvas kept drawing offscreen");
    await p.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await expectMotion();
    assert.ok(await p.locator("#topology").evaluate((el) =>
      el.width <= el.offsetWidth * 2 && el.height <= el.offsetHeight * 2), "Canvas exceeds 2× backing resolution");

    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.locator("#motionToggle").waitFor({ state: "hidden" });
    await expectStill("Reduced motion should take effect without a reload");
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await expectMotion();

    const activate = (el) => mobile ? el.tap() : el.click();
    await activate(p.getByRole("button", { name: /pause animation/i }));
    await expectStill("Pause did not stop the topology");
    await activate(p.locator("#chaosBtn"));
    assert.equal(await p.locator("#clusterState").innerText(), "degraded");
    await expectStill("Running a drill overrode the user's pause");
    await activate(p.getByRole("button", { name: /resume animation/i }));
    await expectMotion();
  });
}

test("An active drill keeps the same canvas marker when the viewport shrinks", async (t) => {
  const p = await newPage(t, 1600, 900, { reducedMotion: "no-preference" });
  await p.clock.install();
  await p.goto(origin + "/");
  await p.clock.fastForward(3000); // Finish the initial staggered node reveal.
  await p.locator("#topology").evaluate((canvas) => {
    // Choose the last eligible node, outside the usual 16-node mobile subset.
    Math.random = () => 0.999;
    const ctx = canvas.getContext("2d");
    const draw = ctx.fillText.bind(ctx);
    ctx.fillText = (label, ...args) => {
      if (label.endsWith(" ▸ DOWN")) window.marker = { label, width: canvas.width };
      draw(label, ...args);
    };
  });
  await p.locator("#chaosBtn").click();
  await p.waitForFunction(() => window.marker);
  const original = await p.evaluate(() => window.marker);
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForFunction((width) => window.marker.width < width, original.width);
  assert.equal(await p.evaluate(() => window.marker.label), original.label);
  assert.equal(await p.locator("#clusterState").innerText(), "degraded");
});

test("The drill reports recovery throughout the cooldown before allowing a retry", async (t) => {
  const p = await newPage(t, 390, 844);
  await p.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await p.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await p.goto(origin + "/");
  const drill = p.locator("#chaosBtn");
  await drill.click();
  await p.clock.fastForward(4600);
  assert.equal(await p.locator("#clusterState").innerText(), "nominal");
  assert.match(await drill.innerText(), /recovered/);
  assert.ok(await drill.isDisabled());
  await p.clock.fastForward(2200);
  assert.ok(await drill.isEnabled());
  assert.match(await drill.innerText(), /run a failure drill/);
});
