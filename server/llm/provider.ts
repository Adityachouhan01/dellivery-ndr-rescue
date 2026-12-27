import { prompt, type Prompt } from "../agent/prompts.js";
import { decision, type Decision } from "./schema.js";
export interface Provider {
  classify(input: Prompt, signal: AbortSignal): Promise<unknown>;
}
export async function interpret(
  p: Provider,
  input: Prompt,
  signal = AbortSignal.timeout(3000),
): Promise<Decision | undefined> {
  const valid = prompt.safeParse(input);
  if (!valid.success || signal.aborted) return;
  let cancel: () => void = () => {};
  try {
    const timeout = new Promise<never>((_, reject) => {
      cancel = () => reject(Error("timeout"));
      signal.addEventListener("abort", cancel, { once: true });
    });
    const parsed = decision.safeParse(
      await Promise.race([p.classify(valid.data, signal), timeout]),
    );
    if (parsed.success && parsed.data.confidence >= 0.8) return parsed.data;
  } catch {
    return;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}
