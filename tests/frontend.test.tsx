import { it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Status, State } from "../src/components/ui.js";
import { Table } from "../src/components/Table.js";
import { Issue } from "../src/services/api.js";
it("renders loading, empty and recoverable error states", () => {
  expect(renderToStaticMarkup(<State />)).toContain("Loading");
  expect(renderToStaticMarkup(<Table rows={[]} />)).toContain("No matching");
  expect(renderToStaticMarkup(<State error={new Issue(503)} />)).toContain(
    "Retry",
  );
});
it("keeps opt-out and unpaid labels explicit", () => {
  expect(renderToStaticMarkup(<Status v="OPTED_OUT" />)).toContain("Opted out");
  expect(renderToStaticMarkup(<Status v="PREPAID_PENDING" />)).toContain(
    "Prepaid pending",
  );
});
