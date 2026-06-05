// check-extraction.mjs
//
// Scripted post-run check for the capture-client-style skill's extraction step
// (TDD pipeline steps 1-2). Asserts that a dembrandt run produced a usable
// pack: `raw.json` parses and carries the 20 expected v0.15.0 top-level keys,
// and the full-page `reference.png` was captured.
//
// Usage:
//   node scripts/check-extraction.mjs [packDir]
//     packDir defaults to ./pack
//
// Exits 0 when the pack looks complete; exits 1 and prints what's missing
// otherwise — so the skill can branch into the fallback ladder (Phase 4).
//
// No runtime dependencies. ESM. Node >= 20.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The 20 top-level keys a healthy dembrandt v0.15.0 run emits (validated against
// the live Halfords run in the TDD).
export const EXPECTED_TOP_LEVEL_KEYS = [
  "url",
  "extractedAt",
  "meta",
  "siteName",
  "logo",
  "logoInstances",
  "favicons",
  "manifest",
  "colors",
  "typography",
  "spacing",
  "borderRadius",
  "borders",
  "shadows",
  "gradients",
  "motion",
  "components",
  "breakpoints",
  "iconSystem",
  "frameworks",
];

/**
 * Check a produced pack directory. Returns { ok, problems[] }.
 *
 * @param {string} packDir - directory containing raw.json + reference.png
 */
export function checkExtraction(packDir) {
  const problems = [];

  const rawPath = join(packDir, "raw.json");
  if (!existsSync(rawPath)) {
    problems.push(`missing ${rawPath}`);
  } else {
    let raw;
    try {
      raw = JSON.parse(readFileSync(rawPath, "utf8"));
    } catch (err) {
      problems.push(`raw.json is not valid JSON: ${err.message}`);
    }
    if (raw && typeof raw === "object") {
      const present = new Set(Object.keys(raw));
      const missing = EXPECTED_TOP_LEVEL_KEYS.filter((k) => !present.has(k));
      if (missing.length) {
        problems.push(`raw.json missing top-level keys: ${missing.join(", ")}`);
      }
    }
  }

  const refPath = join(packDir, "reference.png");
  if (!existsSync(refPath)) {
    problems.push(`missing ${refPath}`);
  } else if (statSync(refPath).size === 0) {
    problems.push(`reference.png is empty`);
  }

  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function main(argv) {
  const packDir = resolve(argv[2] ?? join(process.cwd(), "pack"));
  const { ok, problems } = checkExtraction(packDir);
  if (ok) {
    process.stdout.write(`extraction OK: ${packDir}\n`);
    process.exit(0);
  }
  process.stderr.write(`extraction check FAILED for ${packDir}:\n`);
  for (const p of problems) process.stderr.write(`  - ${p}\n`);
  process.exit(1);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main(process.argv);
}
