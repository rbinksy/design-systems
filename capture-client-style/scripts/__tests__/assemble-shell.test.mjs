import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { generateTokensCss, generateComponentsCss } from "../generate-css.mjs";
import { assembleShell, PLACEHOLDER_CHROME } from "../assemble-shell.mjs";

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
