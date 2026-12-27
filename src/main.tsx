import { publicReview } from "./runtime.js";
import { createRoot } from "react-dom/client";
const root = createRoot(document.getElementById("root")!);
async function launch() {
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
