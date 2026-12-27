import { publicReview } from "./runtime.js";
import { createRoot } from "react-dom/client";
const root = createRoot(document.getElementById("root")!);
async function launch() {
  if (publicReview) {
    const url = new URL(location.href);
    // Reviewer links opened outside the SPA (new tab, copied link, refresh).
    if (/^\/ops(?:\/|$)/.test(url.pathname))
      url.pathname = "/review" + url.pathname;
    if (/^\/(?:review|customer)\//.test(url.pathname))
      url.pathname = url.pathname.replace(/\/+$/, "");
    if (url.href !== location.href) history.replaceState(null, "", url);
  }
  const demo =
    !publicReview && location.pathname === "/" && location.port !== "5199";
  const { default: App } = demo
    ? await import("./Demo.js")
    : await import("./app.js");
  root.render(<App />);
}
launch().catch(() => {
  document.getElementById("root")!.textContent =
    "Workspace could not load. Refresh to reconnect.";
});
