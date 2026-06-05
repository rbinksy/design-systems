import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { generateTokensCss, generateComponentsCss } from "../generate-css.mjs";
import { assembleShell, PLACEHOLDER_CHROME, loadPackAssets } from "../assemble-shell.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "..", "fixtures");

const halfords = JSON.parse(
  readFileSync(join(FIXTURES, "halfords.raw.json"), "utf8"),
);

function buildHalfordsShell() {
  return assembleShell({
    clientName: "Halfords",
    tokensCss: generateTokensCss(halfords),
    componentsCss: generateComponentsCss(halfords),
  });
}

test("assembled shell carries the leading how-to comment", () => {
  const html = buildHalfordsShell();
  assert.match(html, /HOW TO USE THIS SHELL/);
  assert.match(html, /id="prototype-slot"/);
});

test("assembled shell has the four <style> blocks in load-bearing order", () => {
  const html = buildHalfordsShell();
  const idxTokens = html.indexOf("(1) TOKENS");
  const idxBase = html.indexOf("(2) BASE");
  const idxComponents = html.indexOf("(3) COMPONENTS");
  const idxChrome = html.indexOf("(4) CHROME");
  assert.ok(idxTokens > -1, "tokens block present");
  assert.ok(idxBase > idxTokens, "base after tokens");
  assert.ok(idxComponents > idxBase, "components after base");
  assert.ok(idxChrome > idxComponents, "chrome after components");
});

test("assembled shell contains an empty #prototype-slot", () => {
  const html = buildHalfordsShell();
  assert.match(html, /<div id="prototype-slot"><\/div>/);
});

test("assembled shell injects the brand --color-primary", () => {
  const html = buildHalfordsShell();
  assert.match(html, /--color-primary:\s*#ed1c24;/);
});

test("assembled shell uses the client name in the title and placeholder chrome", () => {
  const html = buildHalfordsShell();
  assert.match(html, /<title>Halfords — Prototype Shell<\/title>/);
  assert.ok(!html.includes("{{"), "no unreplaced template tokens should remain");
});

test("placeholder chrome renders semantic chrome regions", () => {
  const html = buildHalfordsShell();
  assert.match(html, /class="site-header"/);
  assert.match(html, /class="site-footer"/);
  assert.ok(PLACEHOLDER_CHROME.includes("site-header"));
});

test("a caller-supplied chromeHtml overrides the placeholder", () => {
  const html = assembleShell({
    clientName: "Halfords",
    tokensCss: generateTokensCss(halfords),
    componentsCss: generateComponentsCss(halfords),
    chromeHtml: '<header class="site-header">CUSTOM</header>',
  });
  assert.match(html, /CUSTOM/);
  assert.ok(!html.includes("Placeholder footer"));
});

// ---------------------------------------------------------------------------
// Pack-derived asset loading (the CLI wiring that reaches the documented
// Step-3 command). This is the integration glue between Step-2 capture and
// assembleShell()'s fontFaces / faviconDataUri inputs.
// ---------------------------------------------------------------------------

function withTempPack(fn) {
  const dir = mkdtempSync(join(tmpdir(), "pack-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("loadPackAssets reads a precomputed favicon.datauri.txt", () => {
  withTempPack((dir) => {
    const uri = "data:image/png;base64,AAAA";
    writeFileSync(join(dir, "favicon.datauri.txt"), uri + "\n");
    const { faviconDataUri } = loadPackAssets(dir);
    assert.equal(faviconDataUri, uri);
  });
});

test("loadPackAssets base64-encodes assets/favicon.png when no data URI file exists", () => {
  withTempPack((dir) => {
    mkdirSync(join(dir, "assets"));
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]); // PNG magic
    writeFileSync(join(dir, "assets", "favicon.png"), bytes);
    const { faviconDataUri } = loadPackAssets(dir);
    assert.equal(faviconDataUri, `data:image/png;base64,${bytes.toString("base64")}`);
  });
});

test("loadPackAssets injects a real @font-face block but ignores a comment-only fontfaces.css", () => {
  withTempPack((dir) => {
    writeFileSync(
      join(dir, "fontfaces.css"),
      "/* No embeddable font faces: commercial family. */\n",
    );
    assert.equal(loadPackAssets(dir).fontFaces, "", "comment-only pack injects nothing");

    const realFace = '@font-face { font-family: "X"; src: url(data:font/woff2;base64,AA); }';
    writeFileSync(join(dir, "fontfaces.css"), realFace + "\n");
    assert.match(loadPackAssets(dir).fontFaces, /@font-face/);
  });
});

test("loadPackAssets returns empties for a pack with no captured assets", () => {
  withTempPack((dir) => {
    // chromeHtml is undefined (not "") when no pack/chrome.html exists so the
    // assembler falls back to the placeholder chrome rather than an empty body.
    assert.deepEqual(loadPackAssets(dir), {
      fontFaces: "",
      faviconDataUri: "",
      chromeHtml: undefined,
    });
  });
});

test("loadPackAssets reads reconstructed chrome from pack/chrome.html", () => {
  withTempPack((dir) => {
    assert.equal(loadPackAssets(dir).chromeHtml, undefined, "absent -> undefined");
    const fragment =
      '<header class="site-header">RECON</header>\n<footer class="site-footer"></footer>';
    writeFileSync(join(dir, "chrome.html"), fragment + "\n");
    const { chromeHtml } = loadPackAssets(dir);
    assert.equal(chromeHtml, fragment);
    // and it flows through to the assembled shell, replacing the placeholder.
    const html = assembleShell({
      clientName: "Halfords",
      tokensCss: generateTokensCss(halfords),
      componentsCss: generateComponentsCss(halfords),
      chromeHtml,
    });
    assert.match(html, /RECON/);
    assert.ok(!html.includes("Placeholder footer"));
  });
});

test("assembled shell carries the pack favicon as a base64 <link rel=icon>", () => {
  withTempPack((dir) => {
    mkdirSync(join(dir, "assets"));
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    writeFileSync(join(dir, "assets", "favicon.png"), bytes);
    const { fontFaces, faviconDataUri } = loadPackAssets(dir);
    const html = assembleShell({
      clientName: "Halfords",
      tokensCss: generateTokensCss(halfords),
      componentsCss: generateComponentsCss(halfords),
      fontFaces,
      faviconDataUri,
    });
    assert.match(
      html,
      new RegExp(`<link rel="icon" href="data:image/png;base64,${bytes.toString("base64")}">`),
    );
    assert.ok(!html.includes('href="data:,"'), "no empty favicon placeholder remains");
  });
});
