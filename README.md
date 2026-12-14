# StevenNaviaux.com

Portfolio site for Steven Naviaux: systems engineering across identity, cloud infrastructure, and the operational layer of AI. Plain HTML, CSS, JavaScript, and a vendored HTMX runtime with no build step, served by GitHub Pages.

Live at [www.stevennaviaux.com](https://www.stevennaviaux.com/).

## Pages

- `index.html` - portfolio homepage: living topology hero, failure drill, vitals counters, footprint map, contact form.
- `builds/index.html` - selected builds: four case studies with outcome lines.
- `404.html` - incident-report style 404 page; GitHub Pages serves it on every missing path.

## Assets

- `assets/favicon.svg` - SN mark favicon, linked on every page.
- `assets/headshot.png` - self-hosted portrait used in the contact section and structured profile data.
- `assets/og-home.png` and `assets/og-builds.png` - page-specific 1200 × 630 social cards; the matching `*-source.svg` files are their editable sources.
- `assets/lab-*.png` - lab screenshots used on the project cards.
- `assets/contact-form.js` validates nonblank names and messages, posts to Formspree, displays the outcome and keeps drafts edited during a send.
- `assets/ux-fixes.css` - shared responsive navigation, touch-target, and build-chooser styles using the pages' existing CSS variables.
- `assets/site-ui.js` manages the mobile menu and the current section shared by the header and progress rail.
- `assets/builds-ui.js` handles mobile selection, deep links, focus, history and recovery. It restores the original Talos article from the document when returning to the full archive.
- `assets/htmx.min.js` - vendored HTMX runtime; its license is retained in `assets/htmx.LICENSE`.
- `partials/nav/` - path-specific mobile navigation states.
- `partials/builds/` - progressively enhanced case-study fragments; the complete static archive remains in `builds/index.html` for no-JavaScript and recovery paths.

## Product and design context

- `PRODUCT.md` defines the three portfolio audiences, the qualified-conversation conversion goal, brand voice, anti-references, and accessibility target.
- `DESIGN.md` captures the current visual system in the Google Stitch format.
- `DESIGN.json` carries the corresponding shadow, motion, breakpoint, component, and narrative extensions.

## Measurement

All pages load the self-hosted Umami tracker with search-parameter and hash collection disabled. Query strings cannot leak visitor-supplied values into analytics, and section jumps or build-detail swaps do not inflate pageviews. Declarative click events cover profile destinations, Builds entry and selection, field notes, build receipts, and contact entry points. `assets/contact-form.js` records only controlled lifecycle properties for form start and submit outcome; names, email addresses, messages, raw errors, response bodies, and endpoint URLs are never sent to analytics.

The primary funnel is:

1. `builds-open`, `field-note-open`, or `build-receipt-open` establishes evidence engagement.
2. `contact-open` or a LinkedIn `profile-link-click` signals conversation intent.
3. `contact-form-start` and successful `contact-form-submit` measure form completion.

## Development

The committed pages are the live source of truth. The site has no build step: make changes in a dedicated worktree based on `origin/master`, then validate the exact files that will be published.

Start a local server from the repository root:

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

Open `http://127.0.0.1:4173/` and check both `/` and `/builds/` at 390px and 1440px. Verify the mobile navigation, build partials, contact anchor, console health, touch targets, and horizontal overflow.

Before publishing, run the lightweight repository checks:

```bash
git diff --check
node --check assets/contact-form.js
node --check assets/site-ui.js
node --check assets/builds-ui.js
jq empty DESIGN.json
```

### Browser regression checks

[Portfolio checks](.github/workflows/portfolio.yml) runs [the regression suite](tests/portfolio.cjs) on pull requests, pushes to `master` and manual runs. The two independent jobs use Node 24 and Playwright 1.61.1 on Ubuntu. Each browser checks the checkout at the canonical hostname through request interception. No local web server is needed.

The test names refer to the 18 fixes in [PR #12](https://github.com/snaviaux/snaviaux.github.io/pull/12). Several cases exercise the same fix under different conditions.

| Fix | What the browser checks |
| --- | --- |
| 1 | The hero contact link works across the desktop progress rail and on a touch screen. |
| 2 | All four Lab cards appear on short landscape screens. |
| 3, 8 | All four build links keep the correct article and heading through rotation. OpenClaw also runs with standard motion. A separate test forces the Brain article to load before the browser finishes navigating to its hash. |
| 4 | The browser accepts the pinned tracker on Home, Builds and 404. Pageviews and click events omit query strings and hashes. |
| 5, 17 | Images retain their natural proportions and regional descriptions remain legible at desktop, tablet and phone widths. |
| 6, 7, 13, 14 | Blank fields block requests, edits survive a pending send, Enter cannot duplicate it, HTTP and network errors stay visible, retries succeed and new drafts clear stale feedback. |
| 9, 11 | Escape restores focus, tabbing closes the mobile menu, and narrow or short screens retain access to Contact. |
| 10, 15 | The Talos anchor clears the tablet header and the skip link preserves the selected mobile article. |
| 12, 18 | With JavaScript disabled, the metrics and archive remain readable, inactive controls disappear and the CI article shows the ten-to-seven-minute result. |
| 16 | The desktop header and progress rail agree at section boundaries. |

The suite also verifies recovery when a mobile build fragment fails to load.

With Playwright available to Node and both browser engines installed, run the following from the worktree.

```bash
CHECK_ASSETS=1 BROWSER=chromium node --test tests/portfolio.cjs
CHECK_ASSETS=1 BROWSER=webkit node --test tests/portfolio.cjs
CHECK_ASSETS=1 BROWSER=chromium SMOKE_TARGET=checkout node --test tests/smoke.cjs
CHECK_ASSETS=1 BROWSER=webkit SMOKE_TARGET=checkout node --test tests/smoke.cjs
```

If needed, install the test dependencies outside the site and set `NODE_PATH` in the same shell before running the checks.

```bash
qa_dir="$(mktemp -d)"
npm install --prefix "$qa_dir" playwright@1.61.1
"$qa_dir/node_modules/.bin/playwright" install chromium webkit
export NODE_PATH="$qa_dir/node_modules"
```

`CHECK_ASSETS=1` allows browser GET requests for Google Fonts and the published Umami script. Omit it for offline development with fallback fonts. The offline run skips tracker verification. CI requires the asset check and fails if it is disabled.

On December 13, 2026, all 11 original groups passed locally in both Chromium and WebKit with external assets enabled. The checks covered desktop, tablet and emulated mobile viewports, including rotation, keyboard navigation, disabled JavaScript, failed article loads and simulated contact responses. This run verified script loading. It did not verify a production rollout, message delivery or event ingestion.

The first 19 expanded cases passed in each engine locally on December 13 with zero skips. The OpenClaw rotation test reproduced a reduced-motion layout shift on the original build page in Chromium. Setting the reduced-motion transition duration to zero kept the heading on screen.

The first hosted run exposed a WebKit timing issue. A fast article swap could focus the new heading before native hash navigation cleared that focus. Initial mobile deep links now wait for page load before focusing, and user input cancels pending focus. Rotation tests wait for the layout switch before counting articles. Check both browser jobs on the pull request before relying on the workflow as a merge check.

### Tracker maintenance

After a verified Umami upgrade, check the script digest and update `integrity` in `index.html`, `builds/index.html` and `404.html` together. Keep the `sha384-` prefix and rerun both browser checks with `CHECK_ASSETS=1`. A mismatch blocks tracking.

```bash
curl -fsSL https://umami.naviauxlab.com/script.js | openssl dgst -sha384 -binary | openssl base64 -A
```

## Deployment

GitHub Pages publishes the repository root from `master`. Merging to `master` triggers the `pages-build-deployment` workflow and deploys [www.stevennaviaux.com](https://www.stevennaviaux.com/). `CNAME` pins the custom domain, and `.nojekyll` ensures the static files are served as committed.

### After deployment

On a push to `master` or a manual run on `master`, [the deployment check](tests/wait-for-pages.sh) waits for a successful `github-pages` deployment of the workflow's exact commit. It retries while published HTML, scripts, styles, navigation and build fragments, or social cards differ from the checkout. Failed, missing, inactive or stale deployments fail this job and prevent the live tests from running. The regression jobs run independently.

[Live smoke tests](tests/smoke.cjs) exercise both 1440 × 900 desktop and 390 × 844 touch emulation in each browser. They follow the home → Builds → Life Hub → Request a walkthrough path, check both social cards, simulate a successful form request and its analytics event, and recover from a real HTTP 404. To rerun against the public site using the dependencies above, run both commands.

```bash
BROWSER=chromium SMOKE_TARGET=live node --test tests/smoke.cjs
BROWSER=webkit SMOKE_TARGET=live node --test tests/smoke.cjs
```

The [browser helper](tests/browser.cjs) blocks service workers, allows only approved GET requests through, and intercepts analytics collection and form submissions. Neither suite sends leads or records test visits. Real inbox delivery and analytics storage require a separate authorized check. If the public form endpoint changes, update the expected endpoint in the smoke test as part of the same change.

To investigate a deployment failure, check the commit and deployment status in GitHub Actions, then inspect any mismatched filenames in the job log. To recheck the current release, run **Portfolio checks** on `master`. Pull requests run the same desktop and mobile smoke tests against their checkout. They serve the local 404 page for the test's missing URL. Only the live run verifies the host's 404 response.
