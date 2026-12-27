import { z } from "zod";
// v1 inventory only. Never issues a database operation or returns raw rows.
const ref = z.string().trim().min(1);
const legacy = z.object({
  tenant: ref,
  ndr: ref,
  awb: ref,
  identityHash: ref,
  suppressed: z.boolean(),
  attemptedAt: z.iso.datetime(),
});
export function auditLegacy(rows: unknown[]) {
  const counts = new Map<string, number>();
  const keys = rows.map((row) => {
    const result = legacy.safeParse(row);
    if (!result.success) return null;
    const key = JSON.stringify([result.data.tenant, result.data.ndr]);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return key;
  });
  const incomplete = keys.filter((k) => k === null).length;
  const duplicates = keys.filter(
    (k) => k !== null && counts.get(k) !== 1,
  ).length;
  return {
    version: 1,
    total: rows.length,
    incomplete,
    duplicates,
    eligibleForReview: rows.length - incomplete - duplicates,
  };
}
