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

import { readFileSync, writeFileSync, existsSync } from "node:fs";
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
 * The editable feature region. It sits BETWEEN the header and footer so the
 * prototype renders in-context within the chrome. A reconstructed chromeHtml
 * (Phase 3) supplies its own header → main → footer ordering; the placeholder
 * default below interleaves this slot for the Phase-1/2 path.
 */
export const MAIN_SLOT = `  <main class="page-container">
    <!-- ▼▼▼ BUILD THE FEATURE HERE — this is the only region you edit ▼▼▼ -->
    <div id="prototype-slot"></div>
    <!-- ▲▲▲ -->
  </main>`;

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

  // Phase 1 default: placeholder header → main slot → footer, so the empty
  // #prototype-slot renders in-context between the chrome regions. A
  // caller-supplied chromeHtml (Phase 3) owns the whole body and supplies its
  // own header → main → footer ordering.
  const bodyChrome =
    chromeHtml !== undefined
      ? chromeHtml
      : `${PLACEHOLDER_CHROME}\n\n${MAIN_SLOT}\n\n${PLACEHOLDER_FOOTER}`;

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
// Pack-derived asset loading (CLI only — keeps the pure assembleShell()
// signature unchanged; only the CLI/skill path reads the captured pack).
// ---------------------------------------------------------------------------

/**
 * Read the Step-2 capture artifacts that live alongside `raw.json` in the pack
 * directory and turn them into the `fontFaces` / `faviconDataUri` strings
 * assembleShell() accepts. Everything is optional: a missing artifact just
 * yields an empty value (the shell still assembles, falling back to the
 * template defaults).
 *
 * - fontFaces: the contents of `pack/fontfaces.css` (the base64 @font-face
 *   block produced by the font licensing ladder; empty when every family is
 *   commercial, as on Halfords).
 * - faviconDataUri: prefers a pre-computed `pack/favicon.datauri.txt`; else
 *   base64-encodes the captured raster (`pack/assets/favicon.png`, then
 *   `pack/favicon.png`) into a `data:image/png;base64,…` URI.
 * - chromeHtml: the reconstructed header/footer fragment (Phase 3, Step 4) from
 *   `pack/chrome.html`. Absent in Phase 1/2, so the placeholder chrome is used
 *   (returned as `undefined`, NOT "", so assembleShell() falls back correctly).
 *
 * @param {string} packDir
 * @returns {{ fontFaces: string, faviconDataUri: string, chromeHtml: string|undefined }}
 */
export function loadPackAssets(packDir) {
  let fontFaces = "";
  const fontFacesPath = join(packDir, "fontfaces.css");
  if (existsSync(fontFacesPath)) {
    fontFaces = readFileSync(fontFacesPath, "utf8").trim();
    // A pack may carry only an explanatory comment (no real @font-face rule)
    // when every captured family is commercial — inject nothing in that case.
    if (!/@font-face/i.test(fontFaces)) fontFaces = "";
  }

  let faviconDataUri = "";
  const dataUriPath = join(packDir, "favicon.datauri.txt");
  if (existsSync(dataUriPath)) {
    faviconDataUri = readFileSync(dataUriPath, "utf8").trim();
  } else {
    const rasterCandidates = [
      join(packDir, "assets", "favicon.png"),
      join(packDir, "favicon.png"),
    ];
    const raster = rasterCandidates.find((p) => existsSync(p));
    if (raster) {
      const b64 = readFileSync(raster).toString("base64");
      faviconDataUri = `data:image/png;base64,${b64}`;
    }
  }

  // Reconstructed chrome (Phase 3). Left undefined when absent so assembleShell()
  // falls back to the placeholder chrome rather than emitting an empty body.
  let chromeHtml;
  const chromePath = join(packDir, "chrome.html");
  if (existsSync(chromePath)) {
    const fragment = readFileSync(chromePath, "utf8").trim();
    if (fragment) chromeHtml = fragment;
  }

  return { fontFaces, faviconDataUri, chromeHtml };
}

// ---------------------------------------------------------------------------
// CLI: node scripts/assemble-shell.mjs <raw.json> [outFile] [clientName]
//   Generates tokens + components from raw.json and writes an assembled
//   shell.html. When raw.json lives inside a capture pack, the Step-2 assets
//   (fontfaces.css + favicon) are read from that pack dir and injected so the
//   documented command yields a shell carrying the real favicon + @font-face.
// ---------------------------------------------------------------------------

function main(argv) {
  const inputPath = argv[2] ?? join(HERE, "..", "fixtures", "halfords.raw.json");
  const outFile = argv[3] ?? join(process.cwd(), "shell.html");
  const clientName = argv[4] ?? "Halfords";

  const raw = JSON.parse(readFileSync(inputPath, "utf8"));
  const tokensCss = generateTokensCss(raw);
  const componentsCss = generateComponentsCss(raw);

  // raw.json lives at the root of its capture pack; read the Step-2 assets from
  // that same directory so the documented Step-3 command injects them.
  const packDir = dirname(inputPath);
  const { fontFaces, faviconDataUri, chromeHtml } = loadPackAssets(packDir);

  const html = assembleShell({
    clientName,
    tokensCss,
    componentsCss,
    fontFaces,
    faviconDataUri,
    chromeHtml,
  });
  writeFileSync(outFile, html);
  process.stderr.write(
    `wrote ${outFile} (${html.length} bytes)` +
      `${faviconDataUri ? " [favicon]" : ""}` +
      `${fontFaces ? " [@font-face]" : ""}` +
      `${chromeHtml ? " [chrome]" : ""}\n`,
  );
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main(process.argv);
}
