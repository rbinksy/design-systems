// assemble-shell.mjs
//
// Inject generated CSS (and, in later phases, fonts / favicon / reconstructed
// chrome) into the fixed starter-shell template, producing one self-contained
// `shell.html` string.
//
// Phase 1: chrome is a static placeholder and asset slots are empty. The
// load-bearing `<style>` order (tokens -> base -> components -> chrome), the
// leading how-to HTML comment, the semantic .site-header / .page-container /
// .site-footer regions, and the single empty #prototype-slot all live in the
// template at references/starter-shell.template.html.
//
// No runtime dependencies. ESM. Node >= 20.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { generateTokensCss, generateComponentsCss } from "./generate-css.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = join(HERE, "..", "references", "starter-shell.template.html");

/**
 * Static placeholder chrome used in Phase 1 (before live reconstruction).
 * Token-driven only — no literal brand values — so it adopts whatever tokens
 * the generator produced. Includes a header, nav, and footer so the shell
 * renders as a recognizable chrome frame around the empty slot.
 */
export const PLACEHOLDER_CHROME = `  <header class="site-header">
    <span class="brand">{{CLIENT_NAME}}</span>
    <nav class="site-nav" aria-label="Primary" style="margin-left:auto">
      <span>Placeholder nav</span>
    </nav>
  </header>`;

const PLACEHOLDER_FOOTER = `  <footer class="site-footer">
    <span>Placeholder footer — reconstructed chrome lands here in Phase 3.</span>
  </footer>`;

/**
 * Indent a multi-line CSS string by `pad` spaces so it nests cleanly inside the
 * template's <style> block.
 */
function indentBlock(css, pad = "    ") {
  if (!css) return "";
  return css
    .split("\n")
    .map((line) => (line.length ? pad + line : line))
    .join("\n");
}

/**
 * Assemble a complete shell.html string from generated CSS + assets.
 *
 * @param {object} opts
 * @param {string} opts.clientName        - display name (title + brand text)
 * @param {string} opts.tokensCss         - generated :root token block
 * @param {string} opts.componentsCss     - generated component rules
 * @param {string} [opts.fontFaces]       - @font-face block (base64), default ""
 * @param {string} [opts.faviconDataUri]  - data: URI for <link rel=icon>, default ""
 * @param {string} [opts.chromeHtml]      - reconstructed header (+ footer) HTML;
 *                                          default PLACEHOLDER_CHROME + footer
 * @returns {string} full shell.html
 */
export function assembleShell({
  clientName = "Client",
  tokensCss,
  componentsCss,
  fontFaces = "",
  faviconDataUri = "",
  chromeHtml,
} = {}) {
  const template = readFileSync(TEMPLATE_PATH, "utf8");

  // Phase 1 default: placeholder header + footer. A caller-supplied chromeHtml
  // (Phase 3) replaces the whole body chrome region.
  const bodyChrome =
    chromeHtml !== undefined
      ? chromeHtml
      : `${PLACEHOLDER_CHROME}\n\n${PLACEHOLDER_FOOTER}`;

  const replacements = {
    "{{CLIENT_NAME}}": clientName,
    "{{FAVICON_DATA_URI}}": faviconDataUri || "data:,",
    "{{FONT_FACES}}": indentBlock(fontFaces),
    "{{TOKENS_CSS}}": indentBlock(tokensCss ?? ""),
    "{{COMPONENTS_CSS}}": indentBlock(componentsCss ?? ""),
    "{{CHROME_HTML}}": bodyChrome,
  };

  let out = template;
  for (const [token, value] of Object.entries(replacements)) {
    out = out.split(token).join(value);
  }
  // Any {{CLIENT_NAME}} inside the chrome placeholder.
  out = out.split("{{CLIENT_NAME}}").join(clientName);
  return out;
}

// ---------------------------------------------------------------------------
// CLI: node scripts/assemble-shell.mjs <raw.json> [outFile] [clientName]
//   Generates tokens + components from the fixture and writes an assembled
//   shell.html (placeholder chrome).
// ---------------------------------------------------------------------------

function main(argv) {
  const inputPath = argv[2] ?? join(HERE, "..", "fixtures", "halfords.raw.json");
  const outFile = argv[3] ?? join(process.cwd(), "shell.html");
  const clientName = argv[4] ?? "Halfords";

  const raw = JSON.parse(readFileSync(inputPath, "utf8"));
  const tokensCss = generateTokensCss(raw);
  const componentsCss = generateComponentsCss(raw);

  const html = assembleShell({ clientName, tokensCss, componentsCss });
  writeFileSync(outFile, html);
  process.stderr.write(`wrote ${outFile} (${html.length} bytes)\n`);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main(process.argv);
}
