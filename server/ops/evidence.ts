import mongoose from "mongoose";
import { binding } from "../tms.js";
import { approvedUri } from "../config.js";
import { credential } from "../fixture-access.js";
export type Evidence = {
  kind: string;
  state: string;
  evidence: string;
  verifiedAt: string;
  attempts: number;
  events: { kind: string; at: string; seq: number }[];
};
export async function archive(
  master: Buffer,
  uri: string,
): Promise<Evidence[]> {
  if (!approvedUri(uri)) throw Error();
  const scope = binding(master, credential(master, "direct"));
  const tenant =
    "fixture-live-" +
    scope.tenant
      .slice(0, 32)
      .replace(/[0-9]/g, (n) => String.fromCharCode(103 + Number(n)));
  const db = mongoose.createConnection();
  try {
    await db.openUri(uri, {
      dbName: "ndr_phase6_sample_" + scope.tenant.slice(0, 16),
      autoCreate: false,
      autoIndex: false,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 8000,
    });
    return await db
      .db!.collection("actions")
      .aggregate<Evidence>(
        [
          { $match: { tenant, state: "VERIFIED" } },
          { $sort: { verifiedAt: -1 } },
          { $limit: 25 },
          {
            $lookup: {
              from: "timeline",
              let: { id: "$actionId" },
              pipeline: [
                { $match: { tenant, $expr: { $eq: ["$actionId", "$$id"] } } },
                { $sort: { seq: 1 } },
                { $limit: 20 },
                { $project: { _id: 0, kind: 1, at: 1, seq: 1 } },
              ],
              as: "events",
            },
          },
          {
            $project: {
              _id: 0,
              kind: 1,
              state: 1,
              attempts: 1,
              evidence: 1,
              verifiedAt: 1,
              events: 1,
            },
          },
        ],
        { maxTimeMS: 5000 },
      )
      .toArray();
  } finally {
    await db.close();
  }
}
