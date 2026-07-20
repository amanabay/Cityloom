// Server-side LLM client — Qwen Cloud (OpenAI-compatible Chat Completions).
//
// Cost-efficiency:
//   1. Explicit prompt caching via cache_control (with safe plain-text fallback)
//   2. Strict response_format: json_object + fence stripping + repair
//   3. Multi-turn Coordinator history via chat messages (not Responses API —
//      previous_response_id is unreliable on dashscope-intl chat endpoints)
//
// Used by lib/server/negotiationRunner.ts.

import OpenAI from "openai";

// ── JSON helpers ─────────────────────────────────────────────────────────

/** Strip ```json ... ``` / ``` ... ``` fences models often wrap around JSON. */
function stripMarkdownFences(raw: string): string {
  let s = raw.trim();
  // Full fence block
  const fenced = s.match(/^```(?:json|JSON)?\s*\r?\n?([\s\S]*?)\r?\n?```\s*$/);
  if (fenced?.[1]) return fenced[1].trim();
  // Leading fence without clean close
  if (s.startsWith("```")) {
    s = s.replace(/^```(?:json|JSON)?\s*\r?\n?/, "");
    s = s.replace(/\r?\n?```\s*$/, "");
  }
  return s.trim();
}

/** Extract first balanced { ... } object from noisy text. */
function extractJsonObject(raw: string): string | null {
  const s = raw.trim();
  const start = s.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let escape = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\" && inStr) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

/** Walk JSON-ish text; return stack of unclosed frames and whether EOF is mid-string. */
function scanJsonStructure(s: string): {
  stack: string[];
  inStr: boolean;
  lastCompleteClose: number;
} {
  const stack: string[] = [];
  let inStr = false;
  let escape = false;
  let lastCompleteClose = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\" && inStr) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") {
      if (stack.length > 0 && stack[stack.length - 1] === ch) stack.pop();
      lastCompleteClose = i;
    }
  }
  return { stack, inStr, lastCompleteClose };
}

/**
 * Best-effort repair of truncated JSON (common when max_tokens cuts mid-object).
 * Strategy:
 *  1. Prefer truncating to the last complete } or ] (drops the partial proposal)
 *  2. Else close an open string, strip dangling keys, close brackets
 */
function repairTruncatedJson(raw: string): string | null {
  let s = raw.trimEnd();
  if (!s.includes("{") && !s.includes("[")) return null;

  const first = scanJsonStructure(s);

  // Prefer keeping only complete objects/arrays — drops the half-finished proposal
  if (first.lastCompleteClose >= 0 && (first.inStr || first.stack.length > 0)) {
    const truncated = s.slice(0, first.lastCompleteClose + 1);
    const after = scanJsonStructure(truncated);
    if (!after.inStr) {
      // Close remaining frames: e.g. ] } for {"proposals":[ {...}, {...}
      let out = truncated;
      // Drop trailing comma before we closed mid-array
      out = out.replace(/,\s*$/, "");
      const restack = scanJsonStructure(out);
      if (restack.stack.length > 0) {
        out = out + restack.stack.reverse().join("");
      }
      try {
        JSON.parse(out);
        return out;
      } catch {
        /* fall through to string-close path */
      }
    }
  }

  // Mid-string truncation: close the string, then drop incomplete property
  if (first.inStr) {
    s += '"';
  }
  // "partialKey   or  "key":   or  "key": partial
  s = s.replace(/,\s*"[^"]*$/, "");
  s = s.replace(/,\s*"[^"]*"\s*:\s*$/, "");
  s = s.replace(/,\s*"[^"]*"\s*:\s*[^,}\]]*$/, "");
  s = s.replace(/:\s*$/, ": null");
  s = s.replace(/,\s*$/, "");

  const final = scanJsonStructure(s);
  if (final.inStr) s += '"';
  const closed = scanJsonStructure(s);
  if (closed.stack.length === 0) {
    try {
      JSON.parse(s);
      return s;
    } catch {
      return null;
    }
  }
  const repaired = s + closed.stack.reverse().join("");
  try {
    JSON.parse(repaired);
    return repaired;
  } catch {
    return null;
  }
}

/**
 * Ensure the word "JSON" appears (Qwen hard-requires this with
 * response_format: json_object).
 */
function ensureJsonKeyword(systemPrompt: string, userMessage: string): {
  system: string;
  user: string;
} {
  const combined = `${systemPrompt}\n${userMessage}`;
  if (/\bJSON\b/i.test(combined)) {
    return { system: systemPrompt, user: userMessage };
  }
  return {
    system: `${systemPrompt}\n\nRespond with valid JSON only.`,
    user: userMessage,
  };
}

/**
 * Stable protocol block for domain agents. Kept short enough not to blow
 * request latency, long enough that explicit cache still sees a useful prefix
 * when the skill text is included. (Do NOT .repeat() this — large pads were
 * causing 60s timeouts on domain-agent calls.)
 */
export const CACHED_PROTOCOL_PAD = `
## Cityloom Agent Protocol (stable prefix)
You are a domain specialist in a multi-agent urban planning negotiation.
1. Propose only on parcels listed in the user message.
2. Every constraint claim must cite MCP tool results in cited_mcp_calls.
3. Prefer quality over quantity (3-8 proposals).
4. Never invent parcel IDs, heights, or budget figures not present in context.
5. Output must be valid JSON matching the schema in this system message — no markdown fences.
6. Citations are checked against the MCP ledger; ungrounded claims get grounding_warning.
7. Hard constraints: budget_cap, max_height, green_space_min_pct, road connectivity.
8. Soft constraints: density targets, commercial mix, amenity adjacency.
9. This turn is propose-only; negotiation is a later phase.
`.trim();

/**
 * Model Studio billing products use DIFFERENT keys + base URLs.
 * Mixing them causes 401/403 (see Alibaba Token Plan FAQ).
 *
 * | Plan            | Typical key     | OpenAI-compatible base URL |
 * |-----------------|-----------------|----------------------------|
 * | Pay-as-you-go   | sk-… / sk-ws-…  | dashscope-intl…/compatible-mode/v1 |
 * | Token Plan      | plan-specific   | token-plan.ap-southeast-1.maas…/compatible-mode/v1 |
 * | Coding Plan     | sk-sp-…         | coding-intl.dashscope…/v1 |
 */

/** Pay-as-you-go international (Singapore) OpenAI-compatible endpoint. */
const QWEN_BASE_URL_INTL =
  "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";
/** Pay-as-you-go mainland China OpenAI-compatible endpoint. */
const QWEN_BASE_URL_CN = "https://dashscope.aliyuncs.com/compatible-mode/v1";
/** Token Plan (Team Edition) OpenAI-compatible endpoint (Singapore). */
const QWEN_BASE_URL_TOKEN_PLAN =
  "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1";
/** Coding Plan OpenAI-compatible endpoint (international). */
const QWEN_BASE_URL_CODING_PLAN =
  "https://coding-intl.dashscope.aliyuncs.com/v1";

export type QwenPlan = "payg" | "token-plan" | "coding-plan";

/**
 * Detect which Model Studio product the key/env intends.
 * Explicit QWEN_PLAN wins; else infer from key prefix / base URL.
 */
export function detectQwenPlan(apiKey?: string, baseUrlHint?: string): QwenPlan {
  const planEnv = (process.env.QWEN_PLAN || process.env.DASHSCOPE_PLAN || "")
    .trim()
    .toLowerCase();
  if (
    planEnv === "token" ||
    planEnv === "token-plan" ||
    planEnv === "token_plan" ||
    planEnv === "team"
  ) {
    return "token-plan";
  }
  if (
    planEnv === "coding" ||
    planEnv === "coding-plan" ||
    planEnv === "coding_plan"
  ) {
    return "coding-plan";
  }
  if (planEnv === "payg" || planEnv === "pay-as-you-go" || planEnv === "dashscope") {
    return "payg";
  }

  const base =
    baseUrlHint ||
    process.env.QWEN_BASE_URL?.trim() ||
    process.env.DASHSCOPE_BASE_URL?.trim() ||
    "";
  if (/token-plan/i.test(base)) return "token-plan";
  if (/coding(-intl)?\.dashscope|coding\.dashscope/i.test(base)) {
    return "coding-plan";
  }

  const key = apiKey || process.env.QWEN_API_KEY || "";
  // Coding Plan keys are documented as sk-sp-…
  if (key.startsWith("sk-sp-")) return "coding-plan";
  // Default: pay-as-you-go (sk- / sk-ws- / etc.)
  return "payg";
}

/**
 * Resolve OpenAI-compatible base URL for the active plan.
 * - QWEN_BASE_URL / DASHSCOPE_BASE_URL always wins if set
 * - Else derived from QWEN_PLAN / key prefix / region
 */
export function qwenBaseUrl(): string {
  const explicit =
    process.env.QWEN_BASE_URL?.trim() ||
    process.env.DASHSCOPE_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");

  const plan = detectQwenPlan();
  if (plan === "token-plan") return QWEN_BASE_URL_TOKEN_PLAN;
  if (plan === "coding-plan") return QWEN_BASE_URL_CODING_PLAN;

  const region = (process.env.QWEN_REGION || process.env.DASHSCOPE_REGION || "")
    .trim()
    .toLowerCase();
  if (region === "cn" || region === "china" || region === "mainland") {
    return QWEN_BASE_URL_CN;
  }
  return QWEN_BASE_URL_INTL;
}

/** Soft validation: key style vs base URL mismatches that cause 401/403. */
export function validateQwenConfig(apiKey: string, baseURL: string): string[] {
  const warnings: string[] = [];
  const plan = detectQwenPlan(apiKey, baseURL);

  if (plan === "token-plan" && !/token-plan/i.test(baseURL)) {
    warnings.push(
      `Token Plan key/plan selected but base URL is not token-plan (${baseURL}). Set QWEN_BASE_URL=${QWEN_BASE_URL_TOKEN_PLAN}`
    );
  }
  if (plan === "coding-plan" && !/coding/i.test(baseURL)) {
    warnings.push(
      `Coding Plan key (sk-sp-…) but base URL is not coding-*. Set QWEN_BASE_URL=${QWEN_BASE_URL_CODING_PLAN}`
    );
  }
  if (
    plan === "payg" &&
    /token-plan|coding(-intl)?\.dashscope/i.test(baseURL)
  ) {
    warnings.push(
      `Pay-as-you-go key with plan-specific base URL (${baseURL}). Use dashscope-intl…/compatible-mode/v1 or set QWEN_PLAN to match the key.`
    );
  }
  if (apiKey.startsWith("sk-sp-") && /dashscope-intl|dashscope\.aliyuncs/i.test(baseURL)) {
    warnings.push(
      "sk-sp-* keys are Coding Plan; do not use dashscope-intl pay-as-you-go base URL."
    );
  }
  if (
    !apiKey.startsWith("sk-sp-") &&
    /token-plan/i.test(baseURL) &&
    plan !== "token-plan"
  ) {
    warnings.push(
      "token-plan base URL usually needs the Token Plan dedicated key from the Team Edition console (not a generic sk- payg key)."
    );
  }
  return warnings;
}

/**
 * Model split (tech-stack sophistication):
 * - Domain specialists: fast/cheap for 4× parallel proposal calls
 * - Coordinator: stronger model for mediation / arbitration
 * - Citizen: lightweight one-shot critiques
 *
 * Env: DOMAIN_MODEL, COORDINATOR_MODEL, CITIZEN_MODEL, or legacy QWEN_MODEL for all.
 * Defaults use stable commercial IDs; override with models your console has enabled.
 */
export type ModelRole = "domain" | "coordinator" | "citizen";

/**
 * Cheap demo mode: single fast model, no tool loops, skip post-compare.
 * Default OFF (full run). Set CITYLOOM_CHEAP_MODE=1 for demos.
 * Empty / unset = full quality path.
 */
export function isCheapMode(): boolean {
  const v = (process.env.CITYLOOM_CHEAP_MODE || "").trim().toLowerCase();
  if (v === "0" || v === "false" || v === "no" || v === "") return false;
  if (v === "1" || v === "true" || v === "yes") return true;
  // Unknown values: prefer full run
  return false;
}

export function modelForRole(role: ModelRole = "domain"): string {
  const legacy = process.env.QWEN_MODEL?.trim();
  // Stretch remaining tokens: one cheap model for coordinator + domain + citizen
  if (isCheapMode()) {
    return (
      process.env.DOMAIN_MODEL?.trim() ||
      legacy ||
      "qwen-turbo"
    );
  }
  if (role === "coordinator") {
    return (
      process.env.COORDINATOR_MODEL?.trim() ||
      legacy ||
      "qwen-plus"
    );
  }
  if (role === "citizen") {
    return (
      process.env.CITIZEN_MODEL?.trim() ||
      process.env.DOMAIN_MODEL?.trim() ||
      legacy ||
      "qwen-turbo"
    );
  }
  return process.env.DOMAIN_MODEL?.trim() || legacy || "qwen-turbo";
}

/** @deprecated use modelForRole("domain") */
const DEFAULT_MODEL = modelForRole("domain");

/** Default timeout — domain agents with full parcel lists need >60s sometimes. */
const LLM_TIMEOUT_MS = Number(process.env.QWEN_TIMEOUT_MS) || 120_000;

/** Max transport retries with exponential backoff (not parse retries). */
const LLM_TRANSPORT_RETRIES = Number(process.env.QWEN_TRANSPORT_RETRIES) || 3;

/**
 * Enrich API errors (especially 403 model denied) with actionable hints.
 */
export function formatQwenApiError(err: unknown, model: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  const base = qwenBaseUrl();
  const plan = detectQwenPlan(undefined, base);
  const is403 =
    /\b403\b/.test(raw) || /access to model denied|not eligible/i.test(raw);
  const is401 =
    /\b401\b/.test(raw) ||
    /invalid.*api.?key|unauthorized|invalid access token|Incorrect API key/i.test(
      raw
    );
  const isQuota =
    /429|quota|insufficient_quota|AllocationQuota|Throttling/i.test(raw);

  if (isQuota) {
    return (
      `Quota/rate limit for "${model}" at ${base} (plan=${plan}). ` +
      `Top up credits / wait for reset, or set CITYLOOM_CHEAP_MODE=1. Original: ${raw.slice(0, 160)}`
    );
  }
  if (is403) {
    const unpurchased = /Unpurchased|not eligible|AccessDenied/i.test(raw);
    return (
      `403 model denied for "${model}" at ${base} (plan=${plan})` +
      (unpurchased
        ? ` (AccessDenied.Unpurchased — model not activated / no free-tier credit). `
        : `. `) +
      `Check key+URL product match: payg→dashscope-intl…/compatible-mode/v1; ` +
      `token-plan→${QWEN_BASE_URL_TOKEN_PLAN}; coding→${QWEN_BASE_URL_CODING_PLAN}. ` +
      `Activate models + billing for that product. Probe: npm run check:qwen. ` +
      `Original: ${raw.slice(0, 160)}`
    );
  }
  if (is401) {
    return (
      `401 unauthorized at ${base} (plan=${plan}). ` +
      `Usually mismatched key vs base URL: Token Plan needs token-plan base + dedicated key; ` +
      `Coding Plan needs coding-intl base + sk-sp- key; pay-as-you-go needs dashscope-intl + sk- key. ` +
      `Auth must be Authorization: Bearer (OpenAI SDK does this). ` +
      `Original: ${raw.slice(0, 160)}`
    );
  }
  return raw;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** True for rate limits / network / 5xx — safe to retry with backoff. */
export function isTransientLlmError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENOTFOUND|429|500|502|503|504|rate.?limit|network|fetch failed|socket|AbortError|overloaded|temporar/i.test(
    msg
  );
}

/**
 * Run an async fn with exponential backoff on transient failures.
 * Base delay 400ms → 800 → 1600 (+ jitter). Does not retry non-transient errors.
 */
export async function withExponentialBackoff<T>(
  fn: () => Promise<T>,
  options?: { maxAttempts?: number; baseMs?: number; label?: string }
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? LLM_TRANSPORT_RETRIES;
  const baseMs = options?.baseMs ?? 400;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts || !isTransientLlmError(err)) throw err;
      const delay = baseMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 120);
      console.warn(
        `[serverClient] ${options?.label ?? "LLM"} attempt ${attempt}/${maxAttempts} failed (transient), retry in ${delay}ms:`,
        err instanceof Error ? err.message.slice(0, 120) : err
      );
      await sleep(delay);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Exported for unit tests of truncation salvage. */
export { repairTruncatedJson };

let client: OpenAI | null = null;
let clientBaseUrl: string | null = null;
let clientApiKeyFingerprint: string | null = null;

function apiKeyFingerprint(apiKey: string): string {
  // Do not log the key; only detect when it changed.
  return `${apiKey.length}:${apiKey.slice(0, 6)}:${apiKey.slice(-4)}`;
}

function getClient(): OpenAI {
  const baseURL = qwenBaseUrl();
  const apiKey = process.env.QWEN_API_KEY;
  if (!apiKey || apiKey === "your_qwen_api_key_here") {
    throw new Error("Qwen API key not configured. Set QWEN_API_KEY in .env.local");
  }
  const fp = apiKeyFingerprint(apiKey);

  // Recreate if region OR API key changed (common after editing .env.local).
  if (!client || clientBaseUrl !== baseURL || clientApiKeyFingerprint !== fp) {
    // OpenAI SDK sends Authorization: Bearer <apiKey> (required by Token Plan FAQ).
    // Do NOT use a custom x-api-key-only client.
    client = new OpenAI({
      apiKey,
      baseURL,
      timeout: LLM_TIMEOUT_MS,
      maxRetries: 1,
    });
    clientBaseUrl = baseURL;
    clientApiKeyFingerprint = fp;
    const plan = detectQwenPlan(apiKey, baseURL);
    console.info(
      `[serverClient] Qwen client plan=${plan} → ${baseURL} key=${apiKey.slice(0, 6)}…${apiKey.slice(-4)}`
    );
    for (const w of validateQwenConfig(apiKey, baseURL)) {
      console.warn(`[serverClient] config warning: ${w}`);
    }
  }
  return client;
}

export interface ServerLLMCallOptions {
  temperature?: number;
  /**
   * Cap completion size. For JSON mode we use a high default (not omit)
   * so the request cannot hang indefinitely generating tokens, but still
   * large enough for multi-proposal payloads.
   */
  maxTokens?: number;
  /** Per-request timeout ms (overrides client default). */
  timeout?: number;
  /**
   * When true, try explicit cache_control on the system message. Falls back
   * to a plain string system message if the API rejects the cache shape.
   */
  enableExplicitCache?: boolean;
  /**
   * @deprecated Responses API multi-turn is disabled (400s on this endpoint).
   * Use `history` instead for Coordinator multi-turn continuity.
   */
  previousResponseId?: string;
  /** @deprecated Ignored — always uses chat completions. */
  useResponsesApi?: boolean;
  /**
   * Conversation history for multi-turn Coordinator arbitration
   * (prior user/assistant turns, not system).
   */
  history?: Array<{ role: "user" | "assistant" | "system"; content: string }>;
  /** Which model tier to use (domain / coordinator / citizen). */
  modelRole?: ModelRole;
  /** Explicit model id override (wins over modelRole). */
  model?: string;
}

export interface LLMUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens?: number;
  cache_creation_tokens?: number;
}

export interface LLMJsonResult<T> {
  data: T;
  responseId?: string;
  usage?: LLMUsage;
  parseRepaired: boolean;
}

export class TokenLedger {
  prompt_tokens = 0;
  completion_tokens = 0;
  total_tokens = 0;
  api_calls = 0;
  cached_tokens = 0;
  cache_creation_tokens = 0;
  json_ok = 0;
  json_repaired = 0;
  json_failed = 0;

  add(usage: LLMUsage | null | undefined): void {
    if (!usage) return;
    this.prompt_tokens += usage.prompt_tokens;
    this.completion_tokens += usage.completion_tokens;
    this.total_tokens += usage.total_tokens;
    this.api_calls++;
    if (usage.cached_tokens) this.cached_tokens += usage.cached_tokens;
    if (usage.cache_creation_tokens)
      this.cache_creation_tokens += usage.cache_creation_tokens;
  }

  recordJsonOk(): void {
    this.json_ok++;
  }
  recordJsonRepaired(): void {
    this.json_repaired++;
  }
  recordJsonFailed(): void {
    this.json_failed++;
  }

  cacheHitRate(): number {
    if (this.prompt_tokens <= 0) return 0;
    return this.cached_tokens / this.prompt_tokens;
  }

  tokenSavingsFromCache(): number {
    return this.cached_tokens;
  }

  malformedJsonRate(): number {
    const attempts = this.json_ok + this.json_repaired + this.json_failed;
    if (attempts === 0) return 0;
    return (this.json_repaired + this.json_failed) / attempts;
  }

  /**
   * Rough USD estimate for Qwen Cloud international pricing (2026).
   * Blended mid-rate for qwen-plus / qwen3.x-plus class input+output:
   * ~$0.0004–$0.0012 / 1K tokens depending on tier — we use $0.0008/1K
   * as a conservative mid-point for demo reporting (was wrongly $0.002).
   * Override with QWEN_USD_PER_1K_TOKENS env if rates change.
   */
  estimatedCostUsd(): number {
    const rate =
      Number(process.env.QWEN_USD_PER_1K_TOKENS) || 0.0008; // ~$0.80 / 1M tokens blended
    return (this.total_tokens / 1000) * rate;
  }

  summary() {
    return {
      tokens: this.total_tokens,
      prompt_tokens: this.prompt_tokens,
      completion_tokens: this.completion_tokens,
      api_calls: this.api_calls,
      cached_tokens: this.cached_tokens,
      cache_creation_tokens: this.cache_creation_tokens,
      cache_hit_rate: this.cacheHitRate(),
      token_savings_from_cache: this.tokenSavingsFromCache(),
      json_ok: this.json_ok,
      json_repaired: this.json_repaired,
      json_failed: this.json_failed,
      malformed_json_rate: this.malformedJsonRate(),
      estimated_usd: this.estimatedCostUsd(),
    };
  }
}

function extractUsage(raw: unknown): LLMUsage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const u = raw as Record<string, unknown>;
  const prompt = Number(u.prompt_tokens ?? u.input_tokens ?? 0);
  const completion = Number(u.completion_tokens ?? u.output_tokens ?? 0);
  const total = Number(u.total_tokens ?? prompt + completion);
  const details =
    (u.prompt_tokens_details as Record<string, unknown> | undefined) ??
    (u.input_tokens_details as Record<string, unknown> | undefined);
  const cached = details
    ? Number(details.cached_tokens ?? 0)
    : Number(u.cached_tokens ?? 0);
  const creation = details
    ? Number(details.cache_creation_input_tokens ?? 0)
    : 0;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    cached_tokens: cached || undefined,
    cache_creation_tokens: creation || undefined,
  };
}

function parseJsonContent<T>(
  content: string,
  ledger?: TokenLedger
): { data: T; repaired: boolean } {
  const cleaned = stripMarkdownFences(content);

  // 1) Direct parse
  try {
    const data = JSON.parse(cleaned) as T;
    ledger?.recordJsonOk();
    return { data, repaired: false };
  } catch {
    /* continue */
  }

  // 2) Extract first { ... } object (prose + JSON)
  const extracted = extractJsonObject(cleaned);
  if (extracted) {
    try {
      const data = JSON.parse(extracted) as T;
      ledger?.recordJsonRepaired();
      return { data, repaired: true };
    } catch {
      const repaired = repairTruncatedJson(extracted);
      if (repaired) {
        try {
          const data = JSON.parse(repaired) as T;
          ledger?.recordJsonRepaired();
          return { data, repaired: true };
        } catch {
          /* continue */
        }
      }
    }
  }

  // 3) Truncation repair on whole string
  const repaired = repairTruncatedJson(cleaned);
  if (repaired) {
    try {
      const data = JSON.parse(repaired) as T;
      ledger?.recordJsonRepaired();
      return { data, repaired: true };
    } catch {
      /* fall through */
    }
  }

  ledger?.recordJsonFailed();
  throw new Error(
    `Failed to parse LLM response as JSON: ${content.slice(0, 200)}`
  );
}

type ChatMsg =
  | { role: "system" | "user" | "assistant"; content: string }
  | {
    role: "system";
    content: Array<{
      type: "text";
      text: string;
      cache_control?: { type: "ephemeral" };
    }>;
  };

async function chatCompletionsJson(
  messages: ChatMsg[],
  temperature: number,
  maxTokens: number | undefined,
  timeoutMs: number,
  model: string
): Promise<{
  content: string;
  id?: string;
  usage?: LLMUsage;
  finishReason?: string | null;
}> {
  // Build body without enable_thinking unless needed — some endpoints 400 on unknown fields.
  const body: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming = {
    model,
    temperature,
    messages: messages as OpenAI.Chat.ChatCompletionMessageParam[],
    response_format: { type: "json_object" },
  };
  // Domain multi-proposal payloads need headroom; default 8k.
  body.max_tokens = maxTokens ?? 8192;

  try {
    return await withExponentialBackoff(
      async () => {
        const response = await getClient().chat.completions.create(body, {
          timeout: timeoutMs,
        });

        const usage = extractUsage(response.usage);
        const rawUsage = response.usage as unknown as Record<string, unknown> | undefined;
        if (usage && rawUsage?.prompt_tokens_details) {
          const d = rawUsage.prompt_tokens_details as Record<string, unknown>;
          if (d.cached_tokens != null) usage.cached_tokens = Number(d.cached_tokens);
          if (d.cache_creation_input_tokens != null) {
            usage.cache_creation_tokens = Number(d.cache_creation_input_tokens);
          }
        }

        const choice = response.choices?.[0];
        const content = choice?.message?.content;
        if (!content) throw new Error("LLM returned empty response");
        return {
          content,
          id: response.id,
          usage,
          finishReason: choice?.finish_reason ?? null,
        };
      },
      { label: `chat.completions(${model})`, maxAttempts: LLM_TRANSPORT_RETRIES }
    );
  } catch (err) {
    throw new Error(formatQwenApiError(err, model));
  }
}

/**
 * Call the LLM and parse JSON.
 */
export async function serverCallLLMJson<T>(
  systemPrompt: string,
  userMessage: string,
  options: ServerLLMCallOptions & { ledger?: TokenLedger } = {}
): Promise<T> {
  const result = await serverCallLLMJsonDetailed<T>(
    systemPrompt,
    userMessage,
    options
  );
  return result.data;
}

/**
 * JSON call with optional multi-turn history (Coordinator).
 * Returns responseId as chat completion id for logging only.
 */
export async function serverCallLLMJsonDetailed<T>(
  systemPrompt: string,
  userMessage: string,
  options: ServerLLMCallOptions & { ledger?: TokenLedger } = {}
): Promise<LLMJsonResult<T>> {
  const {
    temperature = 0.3,
    maxTokens,
    timeout,
    ledger,
    enableExplicitCache = false,
    history = [],
    modelRole = "domain",
    model,
  } = options;

  const modelId = model ?? modelForRole(modelRole);
  const { system, user } = ensureJsonKeyword(systemPrompt, userMessage);
  const timeoutMs = timeout ?? LLM_TIMEOUT_MS;

  const buildMessages = (withCache: boolean): ChatMsg[] => {
    const messages: ChatMsg[] = [];
    if (withCache) {
      messages.push({
        role: "system",
        content: [
          {
            type: "text",
            text: system,
            cache_control: { type: "ephemeral" },
          },
        ],
      });
    } else {
      messages.push({ role: "system", content: system });
    }
    for (const h of history) {
      if (h.role === "system") continue;
      messages.push({ role: h.role, content: h.content });
    }
    messages.push({ role: "user", content: user });
    return messages;
  };

  let lastError: unknown;
  const tokenBudget = maxTokens ?? 8192;

  // Only retry *API transport / cache shape* failures with plain system.
  // Truncated JSON is fixed by repair or a single higher-budget retry — not
  // by re-running under a different system-message shape (that was burning
  // 2× tokens and logging misleading "cache failed" warnings).
  const useCacheFirst = enableExplicitCache;

  const runOnce = async (
    withCache: boolean,
    tokens: number
  ): Promise<LLMJsonResult<T>> => {
    const { content, id, usage, finishReason } = await chatCompletionsJson(
      buildMessages(withCache),
      temperature,
      tokens,
      timeoutMs,
      modelId
    );
    ledger?.add(usage);

    try {
      const { data, repaired } = parseJsonContent<T>(content, ledger);
      if (finishReason === "length" && repaired) {
        console.warn(
          `[serverClient] JSON truncated (finish_reason=length); salvaged partial object (max_tokens=${tokens}).`
        );
      }
      return { data, responseId: id, usage, parseRepaired: repaired };
    } catch (parseErr) {
      // One salvage pass already inside parseJsonContent; rethrow with hint
      const hint =
        finishReason === "length"
          ? " (response hit max_tokens — truncated)"
          : "";
      const msg =
        parseErr instanceof Error ? parseErr.message : String(parseErr);
      throw new Error(`${msg}${hint}`);
    }
  };

  // 1) Preferred: cache-shaped system message
  if (useCacheFirst) {
    try {
      return await runOnce(true, tokenBudget);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      // Only drop cache for transport / schema errors, not parse truncation
      const isParse =
        /parse LLM response as JSON|truncated/i.test(msg);
      if (!isParse) {
        console.warn(
          `[serverClient] Explicit-cache request failed (${msg.slice(0, 120)}), retrying plain system…`
        );
        try {
          return await runOnce(false, tokenBudget);
        } catch (err2) {
          lastError = err2;
        }
      } else {
        // Truncation/parse: one retry with larger budget, plain system
        const bigger = Math.min(tokenBudget * 2, 16384);
        if (bigger > tokenBudget) {
          console.warn(
            `[serverClient] Truncated/invalid JSON; retrying once with max_tokens=${bigger}…`
          );
          try {
            return await runOnce(false, bigger);
          } catch (err2) {
            lastError = err2;
          }
        }
      }
    }
  } else {
    try {
      return await runOnce(false, tokenBudget);
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/parse LLM response as JSON|truncated/i.test(msg)) {
        const bigger = Math.min(tokenBudget * 2, 16384);
        if (bigger > tokenBudget) {
          console.warn(
            `[serverClient] Truncated/invalid JSON; retrying once with max_tokens=${bigger}…`
          );
          try {
            return await runOnce(false, bigger);
          } catch (err2) {
            lastError = err2;
          }
        }
      }
    }
  }

  const message =
    lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`LLM JSON call failed: ${message}`);
}

/**
 * Call the LLM and return raw text (non-JSON mode).
 */
export async function serverCallLLM(
  systemPrompt: string,
  userMessage: string,
  options: ServerLLMCallOptions & { ledger?: TokenLedger } = {}
): Promise<string> {
  const { temperature = 0.3, maxTokens = 4096, timeout, ledger } = options;
  const timeoutMs = timeout ?? LLM_TIMEOUT_MS;

  const modelId = options.model ?? modelForRole(options.modelRole ?? "domain");
  const response = await getClient().chat.completions.create(
    {
      model: modelId,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userMessage },
      ],
    },
    { timeout: timeoutMs }
  );

  ledger?.add(extractUsage(response.usage));

  const content = response.choices?.[0]?.message?.content;
  if (!content) throw new Error("LLM returned empty response");
  return content;
}

export type ToolExecutor = (
  name: string,
  args: Record<string, unknown>
) => Promise<unknown>;

export interface ToolLoopResult<T> {
  data: T;
  toolCallCount: number;
  usage?: LLMUsage;
  parseRepaired: boolean;
}

/**
 * Chat completions with native function/tool calling.
 * The model may request tools; we execute them via `executeTool` and continue
 * until a final JSON content message (or maxRounds).
 */
export async function serverCallLLMWithTools<T>(
  systemPrompt: string,
  userMessage: string,
  tools: OpenAI.Chat.ChatCompletionTool[],
  executeTool: ToolExecutor,
  options: ServerLLMCallOptions & {
    ledger?: TokenLedger;
    maxToolRounds?: number;
  } = {}
): Promise<ToolLoopResult<T>> {
  const {
    temperature = 0.4,
    maxTokens = 8192,
    timeout,
    ledger,
    modelRole = "domain",
    model,
    maxToolRounds = 4,
  } = options;

  const modelId = model ?? modelForRole(modelRole);
  const timeoutMs = timeout ?? LLM_TIMEOUT_MS;
  const { system, user } = ensureJsonKeyword(systemPrompt, userMessage);

  type Msg = OpenAI.Chat.ChatCompletionMessageParam;
  const messages: Msg[] = [
    { role: "system", content: system },
    { role: "user", content: user },
  ];

  let toolCallCount = 0;
  let lastUsage: LLMUsage | undefined;

  for (let round = 0; round < maxToolRounds; round++) {
    let response;
    try {
      response = await getClient().chat.completions.create(
        {
          model: modelId,
          temperature,
          max_tokens: maxTokens,
          messages,
          tools,
          tool_choice: round === 0 ? "auto" : "auto",
          // Prefer JSON on the final answer; some endpoints reject tools+json together.
          // We only set response_format when no tools remain useful — first rounds free.
          ...(round === maxToolRounds - 1
            ? { response_format: { type: "json_object" as const } }
            : {}),
        },
        { timeout: timeoutMs }
      );
    } catch (err) {
      throw new Error(formatQwenApiError(err, modelId));
    }

    const usage = extractUsage(response.usage);
    ledger?.add(usage);
    if (usage) lastUsage = usage;

    const choice = response.choices?.[0];
    const msg = choice?.message;
    if (!msg) throw new Error("LLM returned empty message in tool loop");

    const toolCalls = msg.tool_calls;
    if (toolCalls && toolCalls.length > 0) {
      messages.push({
        role: "assistant",
        content: msg.content ?? null,
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        if (tc.type !== "function") continue;
        const name = tc.function.name;
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(tc.function.arguments || "{}") as Record<
            string,
            unknown
          >;
        } catch {
          args = {};
        }
        toolCallCount++;
        let result: unknown;
        try {
          result = await executeTool(name, args);
        } catch (err) {
          result = {
            error: err instanceof Error ? err.message : String(err),
          };
        }
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        });
      }
      continue;
    }

    // Final content — parse as JSON
    const content = msg.content;
    if (!content) {
      // Nudge model to produce JSON proposals if it stopped without content
      messages.push({
        role: "user",
        content:
          "Now return your final proposals as a single JSON object with keys proposals and strategy. No markdown.",
      });
      continue;
    }

    const { data, repaired } = parseJsonContent<T>(content, ledger);
    return {
      data,
      toolCallCount,
      usage: lastUsage,
      parseRepaired: repaired,
    };
  }

  // Force a final JSON-only turn without tools
  const final = await chatCompletionsJson(
    [
      { role: "system", content: system },
      {
        role: "user",
        content:
          user +
          "\n\nUsing any tool results above, return ONLY the final JSON object with proposals and strategy.",
      },
    ],
    temperature,
    maxTokens,
    timeoutMs,
    modelId
  );
  ledger?.add(final.usage);
  const { data, repaired } = parseJsonContent<T>(final.content, ledger);
  return {
    data,
    toolCallCount,
    usage: final.usage,
    parseRepaired: repaired,
  };
}

