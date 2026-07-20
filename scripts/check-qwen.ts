#!/usr/bin/env tsx
/**
 * Probe Qwen / Model Studio access for Cityloom.
 *
 * Usage:
 *   npm run check:qwen
 *   QWEN_PLAN=token-plan npm run check:qwen
 *   QWEN_BASE_URL=https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1 npm run check:qwen
 *
 * Loads .env.local if present (does not print the full API key).
 */

import fs from "node:fs";
import path from "node:path";
import OpenAI from "openai";

function loadEnvLocal() {
  const p = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 0) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (!(k in process.env)) process.env[k] = v;
  }
}

loadEnvLocal();

const PAYG_INTL = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";
const PAYG_CN = "https://dashscope.aliyuncs.com/compatible-mode/v1";
const TOKEN_PLAN =
  "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1";
const CODING_PLAN = "https://coding-intl.dashscope.aliyuncs.com/v1";

function detectPlan(apiKey: string, base: string): string {
  const planEnv = (process.env.QWEN_PLAN || "").toLowerCase();
  if (planEnv) return planEnv;
  if (/token-plan/i.test(base)) return "token-plan";
  if (/coding/i.test(base)) return "coding-plan";
  if (apiKey.startsWith("sk-sp-")) return "coding-plan";
  return "payg";
}

function baseUrl(apiKey: string): string {
  const explicit =
    process.env.QWEN_BASE_URL?.trim() ||
    process.env.DASHSCOPE_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, "");
  const plan = (process.env.QWEN_PLAN || "").toLowerCase();
  if (plan.includes("token")) return TOKEN_PLAN;
  if (plan.includes("coding") || apiKey.startsWith("sk-sp-")) return CODING_PLAN;
  const region = (process.env.QWEN_REGION || "").toLowerCase();
  if (region === "cn" || region === "china") return PAYG_CN;
  return PAYG_INTL;
}

const models = [
  process.env.DOMAIN_MODEL || process.env.QWEN_MODEL || "qwen-turbo",
  process.env.COORDINATOR_MODEL || process.env.QWEN_MODEL || "qwen-plus",
  process.env.CITIZEN_MODEL || process.env.DOMAIN_MODEL || "qwen-turbo",
  "qwen-turbo-latest",
  "qwen-plus-latest",
  "qwen-max",
].filter((m, i, a) => a.indexOf(m) === i);

async function main() {
  const apiKey = process.env.QWEN_API_KEY;
  if (!apiKey) {
    console.error("Missing QWEN_API_KEY in environment or .env.local");
    process.exit(1);
  }
  const base = baseUrl(apiKey);
  const plan = detectPlan(apiKey, base);

  console.log("Cityloom Qwen / Model Studio check");
  console.log(`  Plan (detected): ${plan}`);
  console.log(`  Base URL:        ${base}`);
  console.log(
    `  Key:             ${apiKey.slice(0, 8)}…${apiKey.slice(-4)} (${apiKey.length} chars)`
  );
  console.log(
    `  Auth:            OpenAI SDK → Authorization: Bearer <key> (not x-api-key)`
  );
  console.log("");

  // 60-second diagnosis checklist
  console.log("Checklist:");
  const checks: Array<[boolean, string]> = [
    [
      !apiKey.startsWith("sk-sp-") || /coding/i.test(base),
      "Coding Plan sk-sp- key pairs with coding-intl base URL",
    ],
    [
      !/token-plan/i.test(base) || plan.includes("token") || true,
      "Token Plan base URL must contain token-plan + dedicated Token Plan key",
    ],
    [
      !/dashscope-intl/i.test(base) || !apiKey.startsWith("sk-sp-"),
      "Pay-as-you-go dashscope-intl must NOT use sk-sp- Coding Plan key",
    ],
    [base.includes("compatible-mode") || /coding-intl.*\/v1$/.test(base), "Base path looks OpenAI-compatible"],
  ];
  for (const [ok, label] of checks) {
    console.log(`  ${ok ? "✓" : "✗"} ${label}`);
  }
  console.log("");

  if (/token-plan/i.test(base)) {
    console.log(
      "Note: Token Plan ToS targets interactive coding tools; app backends may be restricted."
    );
    console.log("");
  }

  const client = new OpenAI({ apiKey, baseURL: base, timeout: 30_000 });

  let anyOk = false;
  for (const model of models) {
    process.stdout.write(`  ${model.padEnd(28)} `);
    try {
      const res = await client.chat.completions.create({
        model,
        temperature: 0,
        max_tokens: 16,
        messages: [{ role: "user", content: 'Reply with JSON: {"ok":true}' }],
        response_format: { type: "json_object" },
      });
      const text = res.choices[0]?.message?.content?.slice(0, 60) ?? "";
      console.log(`OK  ${text}`);
      anyOk = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`FAIL ${msg.slice(0, 140)}`);
    }
  }

  console.log("");
  if (!anyOk) {
    console.log("No models succeeded. Map error → fix:");
    console.log("  401 + dashscope URL     → wrong product base; use matching plan URL");
    console.log("  401 Invalid API-key     → wrong key type for this base / incomplete key");
    console.log("  403 Unpurchased         → activate model or top up payg / plan credits");
    console.log("  429 quota               → buy credits or wait for cycle reset");
    console.log("");
    console.log("Example .env.local for Token Plan:");
    console.log("  QWEN_PLAN=token-plan");
    console.log(`  QWEN_BASE_URL=${TOKEN_PLAN}`);
    console.log("  QWEN_API_KEY=<Token Plan dedicated key from Team Edition console>");
    console.log("");
    console.log("Example .env.local for pay-as-you-go (Cityloom default):");
    console.log("  QWEN_PLAN=payg");
    console.log(`  QWEN_BASE_URL=${PAYG_INTL}`);
    console.log("  QWEN_API_KEY=sk-…");
    process.exit(2);
  } else {
    console.log(
      "At least one model works — set DOMAIN_MODEL / COORDINATOR_MODEL to an OK model ID."
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
