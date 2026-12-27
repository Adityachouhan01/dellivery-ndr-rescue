import type { Write } from "../ledger.js";
export interface Proposal {
  revision: number;
  expires: number;
  request: Write;
}
export function bind(
  p: Proposal | undefined,
  revision: number | undefined,
  now: number,
  rechecked: Write | undefined,
) {
  return (
    !!p &&
    now < p.expires &&
    revision === p.revision &&
    JSON.stringify(p.request) === JSON.stringify(rechecked)
  );
}
