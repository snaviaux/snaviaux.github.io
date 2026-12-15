(function () {
  const form = document.querySelector("[data-contact-form]");
  if (!form) return;

  const status = form.querySelector("[data-form-status]");
  const button = form.querySelector("button[type='submit']");
  const endpoint = form.dataset.endpoint || form.action || "";
  const isConfigured = endpoint && !endpoint.includes("REPLACE_WITH_FORM_ID");
  const submitTimeoutMs = 20_000;
  const projectTypeKeys = {
    "Hiring or full-time role": "hiring",
    "AI deployment in a regulated environment": "regulated-ai",
    "Identity or access engineering": "identity-access",
    "Cloud or infrastructure review": "cloud-infrastructure",
    "Automation or agent operations": "agent-operations",
    "Writing, advising, or other": "advising-other",
  };
  let hasStarted = false;

  const track = (name, data) => {
    try {
      // The form can be interactive before the deferred tracker loads. Queue
      // only the event name and controlled properties, never the form contents.
      if (!window.umami?.track && document.readyState !== "complete") {
        window.addEventListener("load", () => track(name, data), { once: true });
        return;
      }
      const pending = window.umami?.track?.(name, data);
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    } catch (error) {
      // Analytics must never affect the contact path.
    }
  };

  const markStarted = () => {
    if (hasStarted) return;
    hasStarted = true;
    track("contact-form-start");
  };

  const setStatus = (message, state, reveal = true) => {
    if (!status) return;
    status.textContent = message;
    status.dataset.state = state;
    if (reveal) status.scrollIntoView({ block: "nearest", behavior: "instant" });
  };

  if (!isConfigured) {
    setStatus("The form is temporarily offline. Reach me on LinkedIn instead.", "pending", false);
  }

  // WebKit can focus a field behind the sticky header without scrolling it.
  // Validation fires once per invalid control. Only reveal the first one.
  form.addEventListener("invalid", (event) => {
    if (event.target === form.querySelector(":invalid")) {
      event.target.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  }, true);

  form.addEventListener("input", (event) => {
    if (event.target.closest(".honeypot")) return;
    markStarted();
    event.target.setCustomValidity("");
    if (status?.dataset.state === "success" || status?.dataset.state === "error") {
      setStatus("", "", false);
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button?.disabled) return;
    markStarted();

    for (const key of ["name", "message"]) {
      const field = form.elements.namedItem(key);
      if (!field.value.trim()) {
        field.setCustomValidity(key === "name" ? "Please enter your name." : "Please enter a message.");
        field.reportValidity();
        return;
      }
    }

    const formData = new FormData(form);
    const projectType = projectTypeKeys[formData.get("project_type")] || "unknown";

    if (!isConfigured) {
      setStatus("The form is temporarily offline. Reach me on LinkedIn instead.", "pending");
      track("contact-form-submit", {
        result: "failure",
        project_type: projectType,
        failure_type: "configuration",
      });
      return;
    }

    if (button) button.disabled = true;
    setStatus("Sending...", "sending");

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), submitTimeoutMs);
    let failureType = "network";

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        signal: controller.signal,
        body: formData,
        headers: { Accept: "application/json" },
      });

      if (!response.ok) {
        failureType = "http";
        throw new Error("Lead form request failed");
      }

      const draft = new FormData(form);
      const changed = Array.from(formData.keys()).some((key) => draft.get(key) !== formData.get(key));
      if (changed) {
        setStatus("Original message received. Your latest edits are still unsent.", "success");
      } else {
        form.reset();
        setStatus("Received. I will follow up if there is a fit.", "success");
      }
      track("contact-form-submit", { result: "success", project_type: projectType });
    } catch (error) {
      if (controller.signal.aborted) failureType = "timeout";
      // The server may have received the message. Leave any retry to the visitor.
      const message = failureType === "timeout"
        ? "The request timed out. We couldn't confirm delivery. Your draft is still here. Try again or use LinkedIn."
        : "Something failed. Use LinkedIn for now.";
      setStatus(message, "error");
      track("contact-form-submit", {
        result: "failure",
        project_type: projectType,
        failure_type: failureType,
      });
    } finally {
      clearTimeout(timeout);
      if (button) button.disabled = false;
    }
  });
})();
