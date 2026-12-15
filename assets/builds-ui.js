(function () {
  "use strict";

  const root = document.documentElement;
  const mobile = window.matchMedia("(max-width: 680px)");
  const slugs = ["talos", "openclaw", "life-hub", "brain"];
  // Keep the static article available when a mobile swap replaces its content.
  const detail = document.getElementById("build-detail");
  const detailContent = document.getElementById("build-detail-content");
  const originalTalos = detailContent.querySelector("[data-selected-build]");
  let selectedBuild = "talos";
  const requestIntents = new WeakMap();
  let activeBuildRequest = null;
  let latestBuildSequence = 0;
  let scrollFrame = 0;

  function fullArchiveRequested() {
    return new URLSearchParams(window.location.search).has("full");
  }

  function enhanced() {
    return root.classList.contains("builds-enhanced");
  }

  function invalidateActiveBuildRequest() {
    if (!activeBuildRequest) return;
    latestBuildSequence += 1;
    activeBuildRequest = null;
    detail.setAttribute("aria-busy", "false");
  }

  function createBuildIntent(slug, options) {
    return {
      slug,
      history: options?.history || "none",
      focus: Boolean(options?.focus),
      sequence: ++latestBuildSequence,
    };
  }

  function buildIntentFor(event) {
    return event.detail?.requestConfig?.portfolioBuildIntent
      || (event.detail?.xhr && requestIntents.get(event.detail.xhr));
  }

  function announceLocation(slug) {
    selectedBuild = slug;
    document.body.dataset.activeBuild = slug;
    detail.dataset.build = slug;
    document.querySelectorAll("[data-build-choice]").forEach((choice) => {
      if (choice.dataset.buildSlug === slug) choice.setAttribute("aria-current", "location");
      else choice.removeAttribute("aria-current");
    });
    document.dispatchEvent(new CustomEvent("site:locationchange", { detail: { location: slug } }));
  }

  function focusSelectedBuild(target, behavior = "instant") {
    const heading = target?.querySelector("h2");
    if (!target || !heading) return;
    // A cached article can swap before WebKit finishes navigating to the
    // original hash. Let that navigation finish before focusing the mobile copy.
    if (behavior === "instant" && enhanced() && document.readyState !== "complete") {
      const hash = window.location.hash;
      const sequence = latestBuildSequence;
      const pending = new AbortController();
      const cancel = () => pending.abort();
      for (const type of ["keydown", "pointerdown", "wheel"]) {
        window.addEventListener(type, cancel, { signal: pending.signal, passive: true });
      }
      window.addEventListener("load", () => {
        cancel();
        if (enhanced() && heading.isConnected && window.location.hash === hash &&
            latestBuildSequence === sequence && document.activeElement === document.body) {
          focusSelectedBuild(target, behavior);
        }
      }, { signal: pending.signal });
      return;
    }
    heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
    heading.addEventListener("blur", () => heading.removeAttribute("tabindex"), { once: true });
    // A fragment can arrive mid-rotation while the index above it is still reflowing.
    // Use the next layout, unless focus has already moved to another destination.
    requestAnimationFrame(() => {
      if (document.activeElement !== heading) return;
      target.scrollIntoView({ behavior, block: "start" });
      // A second rotation can precede the next scroll event. Record the
      // article in the same frame as the jump to the full archive.
      if (!enhanced()) updateDesktopLocation();
    });
  }

  function loadBuild(slug, options) {
    if (!window.htmx || !slugs.includes(slug)) return;
    const choice = document.querySelector(`.build-index [data-build-slug="${slug}"]`);
    if (!choice) return;
    const intent = createBuildIntent(slug, options);
    const requestEvent = new CustomEvent("portfolio:buildload");
    requestEvent.portfolioBuildIntent = intent;
    window.htmx.ajax("GET", choice.getAttribute("hx-get"), {
      source: choice,
      event: requestEvent,
      target: "#build-detail-content",
      swap: "innerHTML",
    });
  }

  function setEnhancement() {
    if (!window.htmx || fullArchiveRequested()) {
      root.classList.remove("builds-enhanced");
      return;
    }

    const hash = window.location.hash.slice(1);
    const current = document.body.dataset.activeBuild;
    let destination = slugs.includes(hash) ? hash : current;
    if (mobile.matches) {
      // On first load the hash identifies a deep link. After a desktop scroll
      // the visible article can differ. Rotation should not add a history step.
      if (slugs.includes(current) && slugs.includes(hash) && current !== hash) {
        destination = current;
        window.history.replaceState({ build: current }, "", "#" + current);
      }
      // Deferred scripts can hold DOMContentLoaded and HTMX's automatic binding.
      // Bind the chooser before intercepting its native links.
      window.htmx.process(document.querySelector(".hero"));
      root.classList.add("builds-enhanced");
      if (slugs.includes(destination) && destination !== selectedBuild) {
        loadBuild(destination, { focus: true });
      } else {
        announceLocation(selectedBuild);
        if (destination === selectedBuild) focusSelectedBuild(detail);
      }
      return;
    }

    if (!enhanced()) return;
    invalidateActiveBuildRequest();
    root.classList.remove("builds-enhanced");
    detailContent.replaceChildren(originalTalos);
    selectedBuild = "talos";
    detail.dataset.build = selectedBuild;
    document.querySelectorAll("[data-build-choice]").forEach((choice) => choice.removeAttribute("aria-current"));
    if (slugs.includes(destination) && (destination !== "talos" || hash === "talos")) {
      focusSelectedBuild(destination === "talos" ? detail : document.getElementById(destination));
    }
    updateDesktopLocation();
  }

  function updateDesktopLocation() {
    if (enhanced()) return;
    const probe = window.scrollY + Math.max(100, Math.min(window.innerHeight * 0.3, 240));
    let current = "builds";
    slugs.forEach((slug) => {
      const section = slug === "talos" ? detail : document.getElementById(slug);
      if (section && probe >= section.offsetTop) current = slug;
    });
    document.body.dataset.activeBuild = current;
    document.dispatchEvent(new CustomEvent("site:locationchange", { detail: { location: current } }));
  }

  function requestDesktopLocation() {
    if (scrollFrame) return;
    scrollFrame = window.requestAnimationFrame(() => {
      scrollFrame = 0;
      updateDesktopLocation();
    });
  }

  function showBuildError(slug) {
    detail.setAttribute("aria-busy", "false");
    detailContent.querySelector(".build-error")?.remove();
    detailContent.insertAdjacentHTML("afterbegin", `
      <div class="build-error" role="alert">
        <h2>That build did not load.</h2>
        <p>The full case study is still available in the static archive.</p>
        <a class="button button-primary" href="/builds/?full=1#${slug}">Open the full section</a>
      </div>`);
    focusSelectedBuild(detail, "auto");
  }

  document.addEventListener("click", (event) => {
    // The skip link may already be the current hash, so popstate alone is insufficient.
    if (event.target.closest(".skip-link")) invalidateActiveBuildRequest();
    const directChoice = event.target.closest("[data-build-slug][hx-get]");
    if (directChoice && enhanced()) event.preventDefault();

    const navChoice = event.target.closest("#mobile-nav-panel [data-build-slug]");
    if (navChoice && enhanced()) {
      event.preventDefault();
      loadBuild(navChoice.dataset.buildSlug, { history: "push", focus: true });
    }
  });

  document.addEventListener("htmx:beforeRequest", (event) => {
    const trigger = event.detail.elt;
    const slug = trigger?.dataset?.buildSlug;
    if (!slug || !slugs.includes(slug)) return;
    const triggeringEvent = event.detail.requestConfig?.triggeringEvent;
    const directClick = triggeringEvent?.type === "click";
    const intent = triggeringEvent?.portfolioBuildIntent
      || createBuildIntent(slug, { history: directClick ? "push" : "none", focus: directClick });
    requestIntents.set(event.detail.xhr, intent);
    event.detail.requestConfig.portfolioBuildIntent = intent;
    activeBuildRequest = event.detail.xhr;
    detail.setAttribute("aria-busy", "true");
  });

  document.addEventListener("htmx:beforeSwap", (event) => {
    if (event.detail.target?.id !== "build-detail-content") return;
    const intent = buildIntentFor(event);
    if (intent && intent.sequence !== latestBuildSequence) {
      event.detail.shouldSwap = false;
    }
  });

  document.addEventListener("htmx:afterSwap", (event) => {
    if (event.detail.target?.id !== "build-detail-content") return;
    const request = event.detail.xhr;
    const intent = buildIntentFor(event);
    if (intent && intent.sequence !== latestBuildSequence) {
      requestIntents.delete(request);
      return;
    }
    const selected = event.detail.target.querySelector("[data-selected-build]")?.dataset.selectedBuild || intent?.slug || "talos";
    detail.setAttribute("aria-busy", "false");
    announceLocation(selected);

    if (intent?.history === "push" && window.location.hash !== `#${selected}`) {
      window.history.pushState({ build: selected }, "", `/builds/#${selected}`);
    }

    // User selections follow the page's motion preference. Deep links and resizes jump directly.
    if (intent?.focus) focusSelectedBuild(detail, intent.history === "push" ? "auto" : "instant");
    if (request === activeBuildRequest) activeBuildRequest = null;
    if (request) requestIntents.delete(request);
  });

  function handleBuildFailure(event, showError) {
    const request = event.detail?.xhr;
    const intent = buildIntentFor(event);
    const slug = intent?.slug || event.detail?.elt?.dataset?.buildSlug;

    if (!slug || !slugs.includes(slug)) return;

    if (intent && intent.sequence !== latestBuildSequence) {
      requestIntents.delete(request);
      return;
    }

    if (showError) showBuildError(slug);
    else detail.setAttribute("aria-busy", "false");
    if (request === activeBuildRequest) activeBuildRequest = null;
    if (request) requestIntents.delete(request);
  }

  ["htmx:responseError", "htmx:sendError", "htmx:timeout"].forEach((eventName) => {
    document.addEventListener(eventName, (event) => handleBuildFailure(event, true));
  });
  document.addEventListener("htmx:sendAbort", (event) => handleBuildFailure(event, false));
  document.addEventListener("htmx:afterRequest", (event) => {
    const request = event.detail?.xhr;
    if (!request || !requestIntents.has(request)) return;
    window.queueMicrotask(() => requestIntents.delete(request));
  });

  mobile.addEventListener("change", setEnhancement);
  window.addEventListener("popstate", () => {
    if (!enhanced()) return;
    const hashBuild = window.location.hash.slice(1);
    // In-page targets such as the skip link do not choose a different article.
    if (hashBuild && !slugs.includes(hashBuild)) {
      invalidateActiveBuildRequest();
      return;
    }
    const nextBuild = hashBuild || "talos";
    if (nextBuild !== selectedBuild) {
      loadBuild(nextBuild, { history: "none", focus: false });
    } else {
      invalidateActiveBuildRequest();
    }
  });
  window.addEventListener("scroll", requestDesktopLocation, { passive: true });
  window.addEventListener("resize", requestDesktopLocation);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      setEnhancement();
      updateDesktopLocation();
    }, { once: true });
  } else {
    setEnhancement();
    updateDesktopLocation();
  }
})();
