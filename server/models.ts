import { Schema, type Connection, type SchemaDefinition } from "mongoose";

// Only bind to a validated isolated namespace. No application-wide default connection.
export function bindModels(db: Connection) {
  const s = { type: String, required: true, trim: true },
    i = {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    zero = { ...i, default: 0 };
  const now = { type: Date, required: true, default: Date.now },
    date = { type: Date, required: true };
  const flag = (value: boolean) => ({
    type: Boolean,
    required: true,
    default: value,
  });
  const choice = (values: string[], value?: string) => ({
    ...s,
    enum: values,
    default: value,
  });
  const schema = (fields: SchemaDefinition) =>
    new Schema(
      { tenant: { ...s, immutable: true }, ...fields },
      {
        strict: "throw",
        timestamps: true,
        versionKey: "version",
        optimisticConcurrency: true,
        bufferCommands: false,
        autoIndex: false,
        autoCreate: false,
      },
    );
  const unique = (...keys: string[]) =>
    Object.fromEntries(["tenant", ...keys].map((k) => [k, 1 as const]));
  const u = { unique: true };
  const ttl = { expireAfterSeconds: 0 };
  const tenants = schema({
    credentialRef: s,
    fingerprint: s,
    mode: s,
    enabled: flag(false),
    keyVersion: { ...i, default: 1 },
  })
    .index({ tenant: 1 }, u)
    .index({ fingerprint: 1 }, u);
  const principals = schema({
    subject: s,
    credentialHash: String,
    role: choice(["operator", "manager"]),
    enabled: flag(true),
  })
    .index(unique("subject"), u)
    .index(
      { credentialHash: 1 },
      {
        unique: true,
        partialFilterExpression: { credentialHash: { $type: "string" } },
      },
    )
    .index(unique("role", "enabled"));
  const sessions = schema({
    tokenHash: s,
    parentHash: String,
    principalId: String,
    conversationId: String,
    scope: choice(["customer", "staff"]),
    channel: choice(["local", "individual", "controlled", "review"], "local"),
    expiresAt: date,
    revoked: flag(false),
    lastSeenAt: now,
    singleUse: flag(false),
    consumedAt: Date,
  })
    .index({ tokenHash: 1 }, u)
    .index(unique("parentHash"))
    .index({ expiresAt: 1 }, ttl);
  sessions.pre("validate", function () {
    if (
      this.get("scope") === "staff"
        ? !this.get("principalId") || this.get("conversationId")
        : !this.get("conversationId") || this.get("principalId")
    )
      throw Error("Invalid session binding");
  });
  const brands = schema({
    brandId: s,
    label: s,
    languages: [String],
    actions: [String],
    tone: choice(["neutral", "formal", "friendly"], "neutral"),
    supportName: String,
    policyFence: zero,
  }).index(unique("brandId"), u);
  const shipments = schema({
    awb: s,
    brandId: s,
    identity: s,
    status: s,
    paymentMode: s,
    address: String,
    nextAttempt: String,
    product: String,
    optedOut: flag(false),
    fetchedAt: now,
    sourceRevision: zero,
    latestAttempt: Date,
  })
    .index(unique("awb"), u)
    .index(unique("identity"))
    .index({ ...unique("brandId", "status"), updatedAt: -1 });
  const conversations = schema({
    conversationId: s,
    ndrId: s,
    awb: s,
    identity: s,
    reason: s,
    attemptedAt: date,
    attemptNo: i,
    language: s,
    state: choice(
      [
        "NEW",
        "CONTACTED",
        "REMINDED",
        "COLLECTING",
        "CONFIRMING",
        "PENDING",
        "UNCERTAIN",
        "VERIFIED",
        "REVIEW",
        "OPTED_OUT",
        "CLOSED",
      ],
      "NEW",
    ),
    owner: choice(["BOT", "QUEUE", "HUMAN"], "BOT"),
    operatorId: String,
    draft: String,
    proposal: String,
    revision: zero,
    clarificationCount: zero,
    lastQuestion: String,
    intent: String,
    firstSeenAt: now,
    contactedAt: Date,
    repliedAt: Date,
    remindedAt: Date,
    closedAt: Date,
    evalHash: String,
    evalRef: String,
    evalExpiresAt: Date,
    seq: zero,
  })
    .index({ ...unique("tenant"), attemptedAt: -1, conversationId: 1 })
    .index(unique("ndrId"), u)
    .index(unique("conversationId"), u)
    .index(
      { evalHash: 1 },
      {
        unique: true,
        partialFilterExpression: { evalHash: { $type: "string" } },
      },
    )
    .index({ ...unique("awb"), attemptedAt: -1 })
    .index({ ...unique("state"), updatedAt: -1, conversationId: 1 })
    .index(unique("identity", "state"));
  const messages = schema({
    messageId: s,
    conversationId: s,
    clientId: s,
    seq: i,
    sender: choice(["customer", "assistant", "operator", "system"]),
    body: s,
    card: String,
    internal: Boolean,
    language: s,
    replyTo: String,
    expiresAt: date,
  })
    .index(unique("conversationId", "clientId"), u)
    .index(unique("conversationId", "seq"), u)
    .index(unique("messageId"), u)
    .index({ expiresAt: 1 }, ttl);
  const identities = schema({
    identity: s,
    suppressed: flag(false),
    generation: zero,
    coverage: String,
    stoppedAt: Date,
    syncState: choice(["none", "hold", "pending", "verified"], "none"),
  })
    .index(unique("identity"), u)
    .index(unique("syncState", "updatedAt"));
  const actions = schema({
    actionId: s,
    business: { type: Boolean, required: true },
    conversationId: s,
    awb: s,
    revision: i,
    kind: choice(["reattempt", "address", "prepaid", "rto", "opt-out"]),
    operationKey: { ...s, immutable: true },
    digest: { ...s, immutable: true },
    payload: { type: String, immutable: true },
    baseline: String,
    expiresAt: Date,
    state: choice(
      [
        "RESERVED",
        "DISPATCHING",
        "UNCERTAIN",
        "VERIFIED",
        "REJECTED",
        "CANCELED",
        "REVIEW",
      ],
      "RESERVED",
    ),
    attempts: zero,
    evidence: String,
    authorizedVersion: i,
    generation: i,
    dispatchedAt: Date,
    verifiedAt: Date,
    active: flag(true),
  })
    .index({ ...unique("conversationId"), createdAt: -1 })
    .index(unique("actionId"), u)
    .index(unique("operationKey"), u)
    .index(unique("conversationId", "revision", "kind"), u)
    .index(unique("awb"), {
      unique: true,
      partialFilterExpression: { active: true, business: true },
    })
    .index(unique("awb", "generation"), {
      unique: true,
      partialFilterExpression: { kind: "opt-out" },
    })
    .index(unique("state", "updatedAt"));
  actions.pre("validate", function () {
    if (this.get("business") !== (this.get("kind") !== "opt-out"))
      throw Error("Invalid action type");
  });
  const timeline = schema({
    eventId: s,
    conversationId: s,
    awb: s,
    seq: i,
    kind: s,
    at: now,
    actionId: String,
    actorRef: String,
    actorRole: String,
    resultCode: String,
    durationMs: Number,
    costMicros: Number,
  })
    .index(unique("eventId"), u)
    .index(unique("conversationId", "seq"), u)
    .index(unique("awb", "at"))
    .index(unique("kind", "at"));
  const jobs = schema({
    dedupKey: s,
    kind: s,
    targetId: s,
    dueAt: date,
    state: choice(["READY", "RUNNING", "DONE", "CANCELED", "DEAD"], "READY"),
    leaseUntil: Date,
    fence: zero,
    tries: zero,
    generation: i,
    lastCode: String,
    purgeAt: Date,
  })
    .index(unique("dedupKey"), u)
    .index(unique("state", "dueAt"))
    .index(unique("state", "leaseUntil"))
    .index({ purgeAt: 1 }, ttl);
  const feeds = schema({
    stream: s,
    page: { ...i, default: 1 },
    cycle: zero,
    lastFailureAt: Date,
    failures: zero,
    signatures: [String],
    paused: Boolean,
    totals: {
      pages: zero,
      discovered: zero,
      inserted: zero,
      duplicates: zero,
      updated: zero,
      holds: zero,
    },
    lastProgressAt: Date,
    lastCompleteAt: Date,
    nextRunAt: date,
    leaseUntil: Date,
    fence: zero,
  })
    .index(unique("stream"), u)
    .index(unique("nextRunAt"));
  const budgets = schema({
    fingerprint: s,
    nextSlot: now,
    blockedUntil: Date,
    starts: [Date],
    serial: zero,
    used: zero,
    busyUntil: Date,
    holder: String,
    tickets: [{ id: s, priority: s, expires: date }],
  }).index({ fingerprint: 1 }, u);
  const receipts = schema({
    sourceId: s,
    kind: s,
    firstSeen: now,
    outcome: s,
    requestDigest: String,
    resultRef: String,
  }).index(unique("kind", "sourceId"), u);
  const schemas = {
    tenants,
    principals,
    sessions,
    brands,
    shipments,
    conversations,
    messages,
    identities,
    actions,
    timeline,
    jobs,
    feeds,
    budgets,
    receipts,
  };
  const model = (name: string, shape: Schema) => db.model(name, shape, name);
  return Object.fromEntries(
    Object.entries(schemas).map(([k, v]) => [k, model(k, v)]),
  ) as Record<keyof typeof schemas, ReturnType<typeof model>>;
}
export type Models = ReturnType<typeof bindModels>;
