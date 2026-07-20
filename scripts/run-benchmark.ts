#!/usr/bin/env tsx
/**
 * Offline n-run benchmark harness.
 *
 * Usage:
 *   npm run benchmark
 *   npm run benchmark -- --n=3 --briefs=mixed-use-neighborhood,green-corridor
 */

import {
  runOfflineHarness,
  writeHarnessArtifacts,
} from "../lib/benchmark/runHarness";

function parseArgs(argv: string[]) {
  let n = 3;
  let briefs: string[] | undefined;
  let seed = 42;
  for (const a of argv) {
    if (a.startsWith("--n=")) n = Number(a.slice(4)) || 3;
    if (a.startsWith("--briefs=")) {
      briefs = a
        .slice(9)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (a.startsWith("--seed=")) seed = Number(a.slice(7)) || 42;
  }
  return { n, briefs, seed };
}

const { n, briefs, seed } = parseArgs(process.argv.slice(2));
const result = runOfflineHarness({ n, briefIds: briefs, seed });
const { csvPath, mdPath } = writeHarnessArtifacts(result);

console.log("Cityloom offline benchmark");
console.log(`  briefs × n = ${result.summaries.length} × ${n}`);
console.log(`  total runs: ${result.runs.length}`);
console.log("");
console.log(result.markdown);
console.log("");
console.log(`CSV: ${csvPath}`);
console.log(`MD:  ${mdPath}`);
