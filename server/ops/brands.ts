import { z } from "zod";
import type { Models } from "../models.js";
export const brandSchema = z
  .strictObject({
    supportName: z
      .string()
      .trim()
      .regex(/^[a-zA-Z][a-zA-Z .-]{1,44}$/),
    tone: z.enum(["friendly", "formal", "neutral"]),
    actions: z.array(z.enum(["reattempt", "address", "prepaid", "rto"])).max(4),
    languages: z
      .array(z.enum(["en", "hi", "hinglish", "ta"]))
      .min(1)
      .max(4),
    version: z.int().nonnegative(),
  })
  .refine(
    (v) =>
      new Set(v.actions).size === v.actions.length &&
      new Set(v.languages).size === v.languages.length,
  );
export type Brand = z.infer<typeof brandSchema> & { label: string };
export async function brands(m: Models, tenant: string): Promise<Brand[]> {
  const rows = await m.brands.find({ tenant }).sort({ label: 1 }).limit(50);
  return rows.map((b) => ({
    label: String(b.get("label")),
    ...brandSchema.parse(
      Object.fromEntries(
        ["supportName", "tone", "actions", "languages", "version"].map((k) => [
          k,
          b.get(k),
        ]),
      ),
    ),
  }));
}
export async function save(
  m: Models,
  tenant: string,
  brandId: string,
  input: unknown,
) {
  const { version, ...data } = brandSchema.parse(input);
  return m.jobs.db.transaction(async (session) => {
    const changed = await m.brands.updateOne(
      { tenant, brandId, version },
      { $set: data, $inc: { version: 1 } },
      { session },
    );
    if (!changed.matchedCount) return false;
    const pending = await m.actions
      .aggregate([
        { $match: { tenant, active: true, business: true } },
        {
          $lookup: {
            from: "shipments",
            localField: "awb",
            foreignField: "awb",
            pipeline: [{ $match: { tenant } }],
            as: "s",
          },
        },
        { $match: { s: { $elemMatch: { tenant, brandId } } } },
        { $limit: 1 },
      ])
      .session(session);
    if (pending.length) throw Error("Active command");
    return true;
  });
}
