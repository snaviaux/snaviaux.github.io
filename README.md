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

`tests/portfolio.cjs` uses Node's test runner and Playwright. It serves local files through browser request interception, so no running server is needed. The browser sees the canonical hostname. Formspree submissions and Umami events stay inside the test process.

With Playwright available to Node and both browser engines installed, run the following from the worktree.

```bash
CHECK_ASSETS=1 BROWSER=chromium node --test tests/portfolio.cjs
CHECK_ASSETS=1 BROWSER=webkit node --test tests/portfolio.cjs
```

If needed, install the test dependencies outside the site and set `NODE_PATH` in the same shell before running the checks.

```bash
qa_dir="$(mktemp -d)"
npm install --prefix "$qa_dir" playwright@1.61.1
"$qa_dir/node_modules/.bin/playwright" install chromium webkit
export NODE_PATH="$qa_dir/node_modules"
```

`CHECK_ASSETS=1` allows browser GET requests for Google Fonts and the published Umami script. Omit it for offline testing with fallback fonts. The offline run skips tracker verification.

On December 13, 2026, all 11 groups passed locally in both Chromium and WebKit with external assets enabled. The checks covered desktop, tablet and emulated mobile viewports, including rotation, keyboard navigation, disabled JavaScript, failed article loads and simulated contact responses. This run verified script loading. It did not verify a production rollout, message delivery or event ingestion.

### Tracker maintenance

After a verified Umami upgrade, check the script digest and update `integrity` in `index.html`, `builds/index.html` and `404.html` together. Keep the `sha384-` prefix and rerun both browser checks with `CHECK_ASSETS=1`. A mismatch blocks tracking.

```bash
curl -fsSL https://umami.naviauxlab.com/script.js | openssl dgst -sha384 -binary | openssl base64 -A
```

## Deployment

GitHub Pages publishes the repository root from `master`. Merging to `master` triggers the `pages-build-deployment` workflow and deploys [www.stevennaviaux.com](https://www.stevennaviaux.com/). `CNAME` pins the custom domain, and `.nojekyll` ensures the static files are served as committed.

After deployment, confirm that the Pages workflow succeeded for the merge commit, then verify `/`, `/builds/`, both social-card images, and the custom 404 on the production domain.
