import { ChevronRight } from "lucide-react";
import { Status, BrandMark, date, title, State } from "./ui.js";
import type { Case } from "../types/index.js";
export function Table({
  rows,
  exceptions = false,
}: {
  rows: Case[];
  exceptions?: boolean;
}) {
  if (!rows.length) return <State empty />;
  return (
    <div className="scroll">
      <table className="shiptable">
        <thead>
          <tr>
            {[
              "AWB",
              "Brand",
              exceptions ? "Exception" : "NDR reason",
              "Language",
              "Conversation",
              exceptions ? "Next step" : "Owner",
              "Attempted · IST",
              "",
            ].map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <a href={"/ops/shipments/" + r.id}>{r.awb}</a>
              </td>
              <td>
                <BrandMark brand={r.brand} />
              </td>
              <td>{exceptions ? r.exception : title(r.reason)}</td>
              <td>{title(r.language)}</td>
              <td>
                <Status v={r.state} />
              </td>
              <td>
                {exceptions
                  ? r.restriction !== "Eligible"
                    ? "Keep blocked"
                    : r.exception === "Reconciliation"
                      ? "Await read-back"
                      : r.exception === "Failed action"
                        ? "Inspect evidence"
                        : "Review thread"
                  : title(r.owner)}
              </td>
              <td>{date(r.at)}</td>
              <td>
                <a href={"/ops/shipments/" + r.id} aria-label={"View " + r.awb}>
                  <ChevronRight />
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
