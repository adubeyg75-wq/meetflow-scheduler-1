(function () {
  "use strict";

  var currentScript = document.currentScript || (function () {
    var scripts = document.getElementsByTagName("script");
    return scripts[scripts.length - 1];
  })();

  var eventSlug = currentScript.getAttribute("data-event") || "demo";
  var theme = currentScript.getAttribute("data-theme") || "light";

  if (!eventSlug) {
    console.warn("[meetflow] data-event attribute is required.");
    return;
  }

  var container = document.createElement("div");
  container.setAttribute("data-meetflow-widget", eventSlug);
  container.style.cssText = "width:100%;max-width:100%;";

  var iframe = document.createElement("iframe");
  var origin = currentScript.src ? new URL(currentScript.src).origin : window.location.origin;
  iframe.src = origin + "/book/" + encodeURIComponent(eventSlug) + "?embed=true";
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups");
  iframe.setAttribute("loading", "lazy");
  iframe.title = "Meetflow booking: " + eventSlug;
  iframe.style.cssText = "width:100%;border:none;min-height:600px;background:transparent;";
  if (theme === "dark") {
    iframe.style.backgroundColor = "#0f172a";
  }

  container.appendChild(iframe);

  if (currentScript.parentNode) {
    currentScript.parentNode.insertBefore(container, currentScript.nextSibling);
  } else {
    document.body.appendChild(container);
  }

  function onMessage(event) {
    if (event.origin !== origin) return;
    if (!event.data || event.data.type !== "meetflow:resize") return;
    if (typeof event.data.height === "number" && event.data.height > 0) {
      iframe.style.height = event.data.height + "px";
    }
  }

  if (window.addEventListener) {
    window.addEventListener("message", onMessage, false);
  } else if (window.attachEvent) {
    window.attachEvent("onmessage", onMessage);
  }
})();
