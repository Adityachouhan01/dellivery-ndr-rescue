import { useEffect, useState, type ReactNode } from "react";
import { Boxes, RefreshCw } from "lucide-react";
import { waitForReview } from "../services/readiness.js";
import "./review-gate.css";
export function Opening({
  problem,
  prepare = false,
}: {
  problem?: string;
  prepare?: boolean;
}) {
  const [seconds, tick] = useState(0);
  useEffect(() => {
    if (problem) return;
    const start = Date.now();
    const timer = setInterval(
      () => tick(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [problem]);
  return (
    <main className="reviewGate">
      <section>
        <a href="/" className="gateLogo">
          <Boxes size={24} /> Dellivery <span>NDR Rescue</span>
        </a>
        <h1 role="status">
          {problem
            ? "We couldn’t open the demo"
            : prepare
              ? "Preparing your sample orders"
              : seconds < 6
                ? "Connecting to the workspace"
                : "Waking up the demo"}
        </h1>
        <p>
          {problem ||
            (prepare
              ? "We’re opening your private session. Keep this tab open."
              : "The first visit after a pause can take a minute or two. We’ll continue automatically.")}
        </p>
        {problem ? (
          <a className="gateRetry" href={location.pathname + location.search}>
            <RefreshCw size={16} />
            Try again
          </a>
        ) : (
          <>
            <div className="gateTrack" aria-hidden="true" />
            <small>{seconds}s elapsed · Synthetic shipments only</small>
          </>
        )}
        <a className="gateHome" href="/">
          Back home
        </a>
      </section>
    </main>
  );
}
export function ReviewGate({ children }: { children: ReactNode }) {
  const [status, set] = useState<"waiting" | "ready" | "failed">("waiting");
  useEffect(() => {
    const controller = new AbortController();
    void waitForReview(controller.signal).then((ok) => {
      if (!controller.signal.aborted) set(ok ? "ready" : "failed");
    });
    return () => controller.abort();
  }, []);
  if (status === "ready") return children;
  return (
    <Opening
      problem={
        status === "failed"
          ? "The service is taking longer than expected. Check your connection and try again. No order changes were sent."
          : undefined
      }
    />
  );
}
