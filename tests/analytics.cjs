const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");

const tracker = "https://umami.naviauxlab.com";
const collector = "https://portfolio-analytics.invalid";
const probe = "https://proxy-check.invalid";
const fonts = ["fonts.googleapis.com", "fonts.gstatic.com"];

// WebKit can send keepalive requests after Playwright has removed its routes.
// Only the site and font hosts may use a direct connection. Everything else
// hits a loopback proxy with no forwarding code, even during browser shutdown.
async function startGuard(origin) {
  const denied = [];
  const server = http.createServer((req, res) => {
    denied.push(new URL(req.url, "http://localhost").hostname);
    res.writeHead(403).end();
  });
  server.on("connect", (req, socket) => {
    denied.push(req.url.split(":")[0]);
    socket.on("error", () => {});
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    proxy: {
      server: "http://127.0.0.1:" + server.address().port,
      bypass: [new URL(origin).hostname, ...fonts].join(","),
    },
    async verify(browser) {
      // A failed navigation alone could also mean DNS failure. Require a
      // CONNECT at our listener before loading any page containing Umami.
      const page = await browser.newPage();
      try {
        await page.goto(probe, { timeout: 5000 }).catch(() => {});
        assert.ok(denied.includes(new URL(probe).hostname), "Browser missed the test proxy");
      } finally {
        await page.close();
      }
    },
    async stop() {
      await new Promise((resolve) => server.close(resolve));
      const production = denied.filter((host) => host === new URL(tracker).hostname);
      assert.deepEqual(production, [], "Browser attempted a direct connection to production Umami");
      const late = denied.filter((host) => host === new URL(collector).hostname).length;
      console.log("Umami isolation: proxy verified, production connections 0, late test connections denied " + late);
    },
  };
}

// Fetch the public, pinned asset once outside the browser. Do not forward any
// browser headers, identifiers, cookies, analytics data or redirect requests.
async function loadTracker(playwright, origin) {
  const client = await playwright.request.newContext();
  try {
    const response = await client.get(tracker + "/script.js", {
      headers: { Origin: origin }, maxRedirects: 0, timeout: 15000,
    });
    assert.equal(response.status(), 200, "Could not fetch the published Umami script");
    const headers = response.headers();
    const allowOrigin = headers["access-control-allow-origin"];
    assert.ok(["*", origin].includes(allowOrigin), "Tracker does not allow this origin");
    return {
      body: await response.body(), contentType: headers["content-type"],
      headers: { "Access-Control-Allow-Origin": allowOrigin },
    };
  } finally {
    await client.dispose();
  }
}

module.exports = { tracker, collector, fonts, startGuard, loadTracker };
