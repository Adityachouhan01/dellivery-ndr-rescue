import { approvedUri } from "./config.js";
export function release(env: NodeJS.ProcessEnv) {
  const {
    PUBLIC_ORIGIN: origin = "",
    REVIEW_MONGODB_URI: uri = "",
    REVIEW_DATA_KEY: key = "",
    PORT = "",
  } = env;
  if (
    env.APP_MODE !== "review" ||
    env.NODE_ENV !== "production" ||
    (env.PROCESS_ROLE ?? "api") !== "api" ||
    Object.entries(env).some(
      ([n, v]) =>
        (n.startsWith("ENABLE_") && v !== "false") ||
        (/^(?:TMS_API_KEY|GROQ_API_KEY|MONGODB_URI|TEST_DATA_KEY|PHASE8_MODE|PHASE10_BROWSER)$/.test(
          n,
        ) &&
          !!v),
    ) ||
    (env.TRUST_PROXY ?? "false") !== "false" ||
    (env.LLM_PROVIDER ?? "demo") !== "demo" ||
    !/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin) ||
    !/^[1-9]\d{0,4}$/.test(PORT) ||
    Number(PORT) > 65535 ||
    !/^[a-f0-9]{64}$/.test(key) ||
    new Set(key).size < 8 ||
    !approvedUri(uri) ||
    !/^mongodb\+srv:\/\/[^/?#@\s]+:[^/?#@\s]+@[a-z0-9.-]+\.mongodb\.net\/(?:\?retryWrites=true&w=majority)?$/.test(
      uri,
    )
  )
    throw Error("Review configuration rejected");
  return { origin, uri, key, port: Number(PORT) };
}
