// package-client.mjs
//
// Phase 3 deliverable: write the per-client `clients/<slug>/` tree and assert
// the shell is self-sufficient and within the size budget.
//
// The skill's Steps 1-6 produce, in a per-run `pack/` directory: the live
// `raw.json`, the captured `reference.png`, the generated `tokens.css` +
// `components.css`, the captured `assets/` (logo, favicon, fonts, imagery), and
// the assembled, chrome-baked `shell.html`. This script copies that material
// into the canonical `clients/<slug>/` layout fixed in the TDD
// (_Output conventions & per-client Project handoff_):
//
//   clients/<slug>/
//     shell.html              # the single self-contained starter shell
//     reference.png           # full-page screenshot — QA baseline + Project knowledge
//     HOW-TO-USE.md           # Phase 2 instructions for product & design
//     pack/
//       tokens.css            # generated
//       components.css        # generated
//       raw.json              # dembrandt full output (source of truth)
//       assets/               # logo / favicon / fonts / imagery
//
// `shell.html` is self-sufficient on its own; `pack/` exists for regeneration,
// the offline-imagery escalation, and audit.
//
// No runtime dependencies. ESM. Node >= 20.

import {
  readFileSync,
  writeFileSync,
  existsSync,
  statSync,
  mkdirSync,
  cpSync,
  copyFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOW_TO_TEMPLATE_PATH = join(
  HERE,
  "..",
  "references",
  "HOW-TO-USE.template.md",
);

// ---------------------------------------------------------------------------
// Size budget
// ---------------------------------------------------------------------------

export const SIZE_TARGET = 2_000_000; // ~2 MB — comfortable single-file upload
export const SIZE_CEILING = 5_000_000; // ~5 MB — hard ceiling

/**
 * Check a shell.html byte count against the TDD size budget.
 *
 * @param {number} shellHtmlBytes
 * @returns {{ ok: boolean, overTarget: boolean, overCeiling: boolean,
 *             bytes: number, target: number, ceiling: number }}
 *   - ok: within the soft target (the happy path).
 *   - overTarget: above ~2 MB (still usable, but heavier than intended — usually
 *     a sign imagery was embedded instead of referenced).
 *   - overCeiling: above ~5 MB (too big for a single-file upload — must shrink).
 */
export function checkSizeBudget(shellHtmlBytes) {
  const bytes = Number(shellHtmlBytes) || 0;
  const overTarget = bytes > SIZE_TARGET;
  const overCeiling = bytes > SIZE_CEILING;
  return {
    ok: !overTarget,
    overTarget,
    overCeiling,
    bytes,
    target: SIZE_TARGET,
    ceiling: SIZE_CEILING,
  };
}

// ---------------------------------------------------------------------------
// Slug derivation
// ---------------------------------------------------------------------------

// Multi-part public suffixes we want to keep whole when picking the registrable
// domain (so `halfords.co.uk` -> `halfords`, not `co`). Intentionally small —
// this is a demo-artifact slug, not a PSL implementation.
const MULTI_PART_TLDS = new Set([
  "co.uk",
  "org.uk",
  "gov.uk",
  "ac.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "com.br",
  "co.za",
  "com.mx",
]);

/**
 * Derive the per-client `<slug>` from a URL: the **registrable domain**,
 * lowercased, with dots replaced by hyphens.
 *   "https://www.halfords.com/cycling/…"  -> "halfords"
 *   "https://shop.example.co.uk"           -> "example"
 *   "https://www.acme-corp.com"            -> "acme-corp"
 *
 * Strips a leading `www.`, drops the public suffix (TLD, including the small set
 * of two-part suffixes above), and joins the remaining label(s) with hyphens.
 *
 * @param {string} url
 * @returns {string}
 */
export function slugFor(url) {
  if (!url) return "client";
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    // Tolerate a bare hostname (no scheme).
    host = String(url)
      .replace(/^[a-z]+:\/\//i, "")
      .split(/[/?#]/)[0];
  }
  host = host.toLowerCase().replace(/^www\./, "");

  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 1) return host.replace(/\./g, "-");

  // Determine how many trailing labels form the public suffix.
  const lastTwo = labels.slice(-2).join(".");
  const suffixLen = MULTI_PART_TLDS.has(lastTwo) ? 2 : 1;

  // The registrable domain = the label immediately before the suffix.
  const registrableLabels = labels.slice(0, labels.length - suffixLen);
  const registrable = registrableLabels[registrableLabels.length - 1] ?? labels[0];
  return registrable.replace(/\./g, "-");
}

// ---------------------------------------------------------------------------
// HOW-TO-USE.md rendering
// ---------------------------------------------------------------------------

/**
 * Render the per-client HOW-TO-USE.md from the committed template, substituting
 * the client display name. Falls back to a minimal inline note if the template
 * is missing (it never should be).
 *
 * @param {string} clientName
 * @returns {string}
 */
export function renderHowToUse(clientName = "Client") {
  let template;
  if (existsSync(HOW_TO_TEMPLATE_PATH)) {
    template = readFileSync(HOW_TO_TEMPLATE_PATH, "utf8");
  } else {
    template =
      "# {{CLIENT_NAME}} — Prototype Shell\n\n" +
      "Build features into `#prototype-slot` only. Internal demo only.\n";
  }
  return template.split("{{CLIENT_NAME}}").join(clientName);
}

// ---------------------------------------------------------------------------
// Shell self-sufficiency assertion
// ---------------------------------------------------------------------------

/**
 * Assert the assembled shell.html is self-sufficient: it inlines tokens +
 * components in a <style> block, exposes the fixed chrome regions and an empty
 * #prototype-slot, and does NOT <link> out to tokens.css / components.css.
 *
 * @param {string} shellHtml
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function assertShellSelfSufficient(shellHtml) {
  const problems = [];
  const html = String(shellHtml ?? "");

  if (!/<style[\s>]/i.test(html)) problems.push("no inline <style> block");
  if (!/class="site-header"/.test(html)) problems.push("missing .site-header");
  if (!/class="site-footer"/.test(html)) problems.push("missing .site-footer");
  if (!/<div id="prototype-slot"><\/div>/.test(html)) {
    problems.push("missing an empty #prototype-slot");
  }
  // No external <link> to the generated CSS files — they must be inlined.
  if (/<link[^>]+href="[^"]*(tokens|components)\.css"/i.test(html)) {
    problems.push("shell <link>s out to tokens.css/components.css (must inline)");
  }

  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------------------
// Package writer
// ---------------------------------------------------------------------------

/**
 * Write the `clients/<slug>/` deliverable tree from a produced pack.
 *
 * @param {object} opts
 * @param {string} opts.packDir     - the per-run pack directory (holds raw.json,
 *                                     reference.png, tokens.css, components.css,
 *                                     assets/, and the assembled shell.html).
 * @param {string} [opts.clientName] - display name for HOW-TO-USE.md.
 * @param {string} [opts.url]        - client URL; used to derive the slug when
 *                                     none is given (else read from raw.json).
 * @param {string} [opts.slug]       - explicit slug (overrides derivation).
 * @param {string} [opts.clientsRoot]- root for client folders (default ./clients).
 * @param {string} [opts.shellPath]  - path to the assembled shell.html
 *                                     (default <packDir>/shell.html).
 * @returns {{
 *   slug: string, clientDir: string, shellBytes: number,
 *   budget: ReturnType<typeof checkSizeBudget>,
 *   selfSufficient: ReturnType<typeof assertShellSelfSufficient>,
 *   written: string[]
 * }}
 */
export function packageClient({
  packDir,
  clientName,
  url,
  slug,
  clientsRoot,
  shellPath,
} = {}) {
  if (!packDir) throw new Error("packageClient: packDir is required");
  const pack = resolve(packDir);

  const rawPath = join(pack, "raw.json");
  let raw = {};
  if (existsSync(rawPath)) {
    raw = JSON.parse(readFileSync(rawPath, "utf8"));
  }

  const resolvedUrl = url ?? raw?.url;
  const resolvedSlug = slug ?? slugFor(resolvedUrl);
  const resolvedClientName =
    clientName ?? raw?.siteName ?? resolvedSlug;

  const root = resolve(clientsRoot ?? join(process.cwd(), "clients"));
  const clientDir = join(root, resolvedSlug);
  const packOut = join(clientDir, "pack");

  const shellSrc = shellPath ? resolve(shellPath) : join(pack, "shell.html");
  if (!existsSync(shellSrc)) {
    throw new Error(`packageClient: assembled shell not found at ${shellSrc}`);
  }
  const shellHtml = readFileSync(shellSrc, "utf8");

  // Validate before writing anything.
  const selfSufficient = assertShellSelfSufficient(shellHtml);
  if (!selfSufficient.ok) {
    throw new Error(
      `packageClient: shell.html is not self-sufficient: ${selfSufficient.problems.join("; ")}`,
    );
  }
  const shellBytes = Buffer.byteLength(shellHtml);
  const budget = checkSizeBudget(shellBytes);
  if (budget.overCeiling) {
    throw new Error(
      `packageClient: shell.html is ${shellBytes} bytes, over the ${SIZE_CEILING}-byte ceiling — ` +
        `embed less (e.g. keep imagery referenced, not base64).`,
    );
  }

  // Create the tree.
  mkdirSync(packOut, { recursive: true });
  const written = [];

  // Top-level deliverables.
  writeFileSync(join(clientDir, "shell.html"), shellHtml);
  written.push(join(clientDir, "shell.html"));

  const refSrc = join(pack, "reference.png");
  if (existsSync(refSrc)) {
    copyFileSync(refSrc, join(clientDir, "reference.png"));
    written.push(join(clientDir, "reference.png"));
  }

  writeFileSync(join(clientDir, "HOW-TO-USE.md"), renderHowToUse(resolvedClientName));
  written.push(join(clientDir, "HOW-TO-USE.md"));

  // pack/ — regeneration sources + assets.
  for (const name of ["tokens.css", "components.css", "raw.json"]) {
    const src = join(pack, name);
    if (existsSync(src)) {
      copyFileSync(src, join(packOut, name));
      written.push(join(packOut, name));
    }
  }
  const assetsSrc = join(pack, "assets");
  if (existsSync(assetsSrc) && statSync(assetsSrc).isDirectory()) {
    cpSync(assetsSrc, join(packOut, "assets"), { recursive: true });
    written.push(join(packOut, "assets"));
  }

  return {
    slug: resolvedSlug,
    clientDir,
    shellBytes,
    budget,
    selfSufficient,
    written,
  };
}

// ---------------------------------------------------------------------------
// CLI: node scripts/package-client.mjs <packDir> [clientName] [clientsRoot]
// ---------------------------------------------------------------------------

function main(argv) {
  const packDir = argv[2];
  if (!packDir) {
    console.error(
      "usage: node scripts/package-client.mjs <packDir> [clientName] [clientsRoot]\n" +
        "  packages pack/ into clients/<slug>/ (slug derived from raw.json url).",
    );
    process.exit(1);
  }
  const clientName = argv[3];
  const clientsRoot = argv[4];

  const result = packageClient({ packDir, clientName, clientsRoot });
  const mb = (result.shellBytes / 1_000_000).toFixed(2);
  process.stderr.write(
    `packaged clients/${result.slug}/ — shell.html ${result.shellBytes} bytes (${mb} MB)` +
      `${result.budget.overTarget ? " [OVER ~2MB TARGET]" : ""}\n`,
  );
  for (const p of result.written) process.stderr.write(`  + ${p}\n`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main(process.argv);
}
