(function () {
  "use strict";

  const root = document.documentElement;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const homeOrder = ["top", "signal", "lab", "patterns", "footprint", "writing", "contact"];
  const labels = {
    top: "Start",
    signal: "Signal",
    lab: "Lab",
    patterns: "Failure modes",
    footprint: "Footprint",
    writing: "Field notes",
    contact: "Contact",
    builds: "Builds",
    talos: "Talos",
    openclaw: "OpenClaw",
    "life-hub": "Life Hub",
    brain: "Brain",
  };
  let navSwapFocus = "none";
  let lockedHomeLocation = null;
  let locationFrame = 0;

  function isBuildPage() {
    return document.body.classList.contains("build-page");
  }

  function currentHomeLocation() {
    if (lockedHomeLocation && homeOrder.includes(lockedHomeLocation)) {
      return lockedHomeLocation;
    }
    // Stay below the anchor scroll margin even on short landscape screens.
    const probe = window.scrollY + Math.max(100, Math.min(window.innerHeight * 0.3, 240));
    let current = "top";
    homeOrder.forEach((id) => {
      const section = document.getElementById(id);
      if (section && probe >= section.offsetTop) current = id;
    });
    return current;
  }

  function currentLocation() {
    if (isBuildPage()) return document.body.dataset.activeBuild || "builds";
    return currentHomeLocation();
  }

  function updateLocation() {
    const current = currentLocation();
    const currentIndex = homeOrder.indexOf(current);
    document.querySelectorAll("[data-nav-target], .spine-node").forEach((link) => {
      const target = link.dataset.navTarget || link.dataset.target;
      if (target === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
      if (link.classList.contains("spine-node")) {
        link.classList.toggle("active", target === current);
        link.classList.toggle("done", homeOrder.indexOf(target) <= currentIndex);
      }
    });
    document.querySelectorAll("[data-nav-current]").forEach((node) => {
      const label = labels[current] || labels.builds;
      if (node.textContent !== label) node.textContent = label;
    });
  }

  function requestLocationUpdate() {
    if (locationFrame) return;
    locationFrame = window.requestAnimationFrame(() => {
      locationFrame = 0;
      updateLocation();
    });
  }

  function closeMobileNav(options) {
    const panel = document.getElementById("mobile-nav-panel");
    if (!panel || panel.hidden) {
      navSwapFocus = "none";
      return;
    }
    const slot = document.getElementById("mobile-nav-slot");
    if (!slot || !window.htmx || !slot.dataset.closeUrl) return;
    // Keep focus visible while the closed navigation fragment is in flight.
    panel.hidden = true;
    document.getElementById("mobile-nav-toggle")?.setAttribute("aria-expanded", "false");
    const closingViaToggle = navSwapFocus === "toggle";
    navSwapFocus = options?.restoreFocus ? "toggle" : "preserve";
    if (closingViaToggle) return;
    window.htmx.ajax("GET", slot.dataset.closeUrl, {
      target: "#mobile-nav-slot",
      swap: "outerHTML",
    }).catch(() => {
      // The htmx error events below already restore the plain navigation.
    });
  }

  function focusSection(section) {
    const focusTarget = section.matches("h1,h2,h3") ? section : section.querySelector("h1,h2,h3");
    if (!focusTarget) return;
    const hadTabindex = focusTarget.hasAttribute("tabindex");
    if (!hadTabindex) focusTarget.setAttribute("tabindex", "-1");
    focusTarget.focus({ preventScroll: true });
    if (!hadTabindex) {
      focusTarget.addEventListener("blur", () => focusTarget.removeAttribute("tabindex"), { once: true });
    }
  }

  function enableEnhancement() {
    if (window.htmx) root.classList.add("htmx-ready");
    updateLocation();
  }

  document.addEventListener("focusin", (event) => {
    if (!event.target.closest("#mobile-nav-slot")) closeMobileNav();
  });

  document.addEventListener("click", (event) => {
    if (event.target.closest("#mobile-nav-slot .mobile-nav-toggle")) {
      navSwapFocus = "toggle";
      return;
    }

    const link = event.target.closest("#mobile-nav-panel a");
    if (!link) return;

    if (link.dataset.buildSlug) {
      closeMobileNav();
      return;
    }

    const href = link.getAttribute("href") || "";
    // A page navigation would cancel an in-flight request to close the menu.
    if (!href.startsWith("#")) return;
    const section = document.querySelector(href);
    if (section) {
      event.preventDefault();
      lockedHomeLocation = href.slice(1);
      updateLocation();
      if (window.location.hash !== href) window.history.pushState(null, "", href);
      section.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
      focusSection(section);
    }
    closeMobileNav();
  });

  window.addEventListener("pageshow", (event) => {
    if (event.persisted) closeMobileNav();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && (navSwapFocus === "toggle" || document.getElementById("mobile-nav-panel"))) {
      event.preventDefault();
      closeMobileNav({ restoreFocus: true });
    }
  });

  document.addEventListener("htmx:beforeSwap", (event) => {
    // A slow opening response must not reclaim focus after Tab or Escape.
    if (event.detail.target?.id === "mobile-nav-slot" && navSwapFocus === "none"
        && !document.getElementById("mobile-nav-panel")) {
      event.detail.shouldSwap = false;
    }
  });

  document.addEventListener("htmx:afterSwap", (event) => {
    enableEnhancement();
    if (event.detail.target?.id === "mobile-nav-slot") {
      if (navSwapFocus === "toggle") {
        document.getElementById("mobile-nav-toggle")?.focus();
      }
      navSwapFocus = "none";
    }
  });

  function handleNavigationFailure(event) {
    const target = event.detail?.target;
    const trigger = event.detail?.elt;
    if (target?.id === "mobile-nav-slot" || trigger?.closest?.("#mobile-nav-slot")) {
      root.classList.remove("htmx-ready");
      navSwapFocus = "none";
      document.querySelector("header.site nav.links a")?.focus();
    }
  }

  ["htmx:responseError", "htmx:sendError", "htmx:sendAbort", "htmx:timeout"].forEach((eventName) => {
    document.addEventListener(eventName, handleNavigationFailure);
  });

  document.addEventListener("site:locationchange", updateLocation);
  window.addEventListener("scroll", requestLocationUpdate, { passive: true });
  window.addEventListener("wheel", () => {
    lockedHomeLocation = null;
    requestLocationUpdate();
  }, { passive: true });
  window.addEventListener("touchmove", () => {
    lockedHomeLocation = null;
    requestLocationUpdate();
  }, { passive: true });
  window.addEventListener("pointerdown", (event) => {
    if (!event.target.closest?.("#mobile-nav-slot")) {
      closeMobileNav();
      lockedHomeLocation = null;
      requestLocationUpdate();
    }
  }, { passive: true });
  window.addEventListener("scrollend", () => {
    const section = lockedHomeLocation && document.getElementById(lockedHomeLocation);
    if (section && Math.abs(section.getBoundingClientRect().top) <= 160) {
      lockedHomeLocation = null;
      requestLocationUpdate();
    }
  }, { passive: true });
  window.addEventListener("popstate", () => {
    lockedHomeLocation = null;
    requestLocationUpdate();
  });
  window.addEventListener("keydown", (event) => {
    const scrollKeys = ["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End", " "];
    const editable = event.target.closest?.("input, textarea, select, [contenteditable='true']");
    if (!editable && scrollKeys.includes(event.key)) {
      lockedHomeLocation = null;
      requestLocationUpdate();
    }
  });
  window.matchMedia("(max-width: 680px)").addEventListener("change", (event) => {
    if (!event.matches) closeMobileNav();
  });
  window.addEventListener("resize", requestLocationUpdate);
  window.addEventListener("hashchange", () => {
    lockedHomeLocation = null;
    requestLocationUpdate();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", enableEnhancement, { once: true });
  } else {
    enableEnhancement();
  }
})();
