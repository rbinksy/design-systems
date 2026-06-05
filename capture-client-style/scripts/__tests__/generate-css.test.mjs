import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  normalizeColor,
  resolveColorRoles,
  resolveFontRoles,
  classifyButtonVariant,
  generateTokensCss,
  generateComponentsCss,
  detectThinOutput,
} from "../generate-css.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "..", "fixtures");

const halfords = JSON.parse(
  readFileSync(join(FIXTURES, "halfords.raw.json"), "utf8"),
);
const halfordsStderr = readFileSync(
  join(FIXTURES, "halfords.stderr.log"),
  "utf8",
);

// ---------------------------------------------------------------------------

test("normalizeColor converts rgb() and short hex to #rrggbb", () => {
  assert.equal(normalizeColor("rgb(36, 36, 36)"), "#242424");
  assert.equal(normalizeColor("rgb(255, 255, 255)"), "#ffffff");
  assert.equal(normalizeColor("#ED1C24"), "#ed1c24");
  assert.equal(normalizeColor("#abc"), "#aabbcc");
});

test("--color-primary resolves to brand red from manifest.themeColor, not the semantic green", () => {
  const roles = resolveColorRoles(halfords);
  assert.equal(roles["--color-primary"], "#ed1c24");
  // Guard against regressing to colors.semantic.primary (rgb(25,137,0) -> #198900).
  assert.notEqual(roles["--color-primary"], "#198900");
});

test("--color-background comes from manifest.backgroundColor", () => {
  const roles = resolveColorRoles(halfords);
  assert.equal(roles["--color-background"], "#ffffff");
});

test("font roles derive AktivGrotesk from typography.styles[] and apply the font-policy substitute stack", () => {
  // Top-level font fields are undefined on Halfords.
  assert.equal(halfords.typography.headingFont, undefined);
  assert.equal(halfords.typography.bodyFont, undefined);

  const fonts = resolveFontRoles(halfords);
  assert.ok(fonts["--font-body"], "expected --font-body");
  assert.ok(fonts["--font-heading"], "expected --font-heading");
  // The family is derived from typography.styles[] (real family first)…
  assert.match(fonts["--font-body"], /^"AktivGrotesk"/);
  assert.match(fonts["--font-heading"], /^"AktivGrotesk"/);
  // …and because AktivGrotesk is commercial (not Google, not on the open
  // allowlist), the font licensing ladder replaces the page's own fallbacks
  // with the classification-matched free Google substitute (Inter) → system-ui,
  // exactly as references/asset-capture.md §3 documents.
  assert.equal(fonts["--font-body"], '"AktivGrotesk", "Inter", system-ui, sans-serif');
  assert.equal(fonts["--font-heading"], '"AktivGrotesk", "Inter", system-ui, sans-serif');
  // The page's commercial-only Arial fallback chain is intentionally dropped.
  assert.doesNotMatch(fonts["--font-body"], /Arial/);
});

test('the dark #242424 "Load more" button classifies as secondary, not primary', () => {
  const loadMore = halfords.components.buttons.find((b) => b.text === "Load more");
  assert.ok(loadMore, "fixture should contain a Load more button");
  const brandColors = new Set(["#ed1c24"]);
  const variant = classifyButtonVariant(loadMore, { brandColors });
  assert.equal(variant, "secondary");
});

test('the brand-colored "Add to Basket" button (green, matches no brand set) does not become secondary', () => {
  const addToBasket = halfords.components.buttons.find(
    (b) => b.text === "Add to Basket",
  );
  // With the brand set = themeColor red, the green button is neither brand-match
  // nor neutral-grey, so it falls through to a positional variant (null here).
  const variant = classifyButtonVariant(addToBasket, {
    brandColors: new Set(["#ed1c24"]),
  });
  assert.notEqual(variant, "secondary");
});

test("generateComponentsCss skips empty badges and flattens inputs to .input + .input--search", () => {
  const css = generateComponentsCss(halfords);
  // badges.all is empty -> no .badge rules at all.
  assert.ok(!/\.badge\b/.test(css), "should not emit any .badge rules");
  // text input with specificType search -> .input--search.
  assert.match(css, /\.input--search\s*\{/);
  // The Load more dark button -> .btn--secondary.
  assert.match(css, /\.btn--secondary\s*\{/);
  // Values are literal hex-normalized, not var() indirection.
  assert.match(css, /#242424/);
  assert.ok(!/var\(--/.test(css), "component values must be literal, not var()");
});

test("generateComponentsCss maps focus state to :focus-visible for the search input", () => {
  const css = generateComponentsCss(halfords);
  assert.match(css, /\.input--search:focus-visible\s*\{/);
});

test("generateTokensCss emits --color-primary brand red and palette + scale vars", () => {
  const css = generateTokensCss(halfords);
  assert.match(css, /--color-primary:\s*#ed1c24;/);
  assert.match(css, /--font-body:/);
  assert.match(css, /--space-1:/);
  assert.match(css, /--radius-1:/);
  assert.match(css, /--shadow-1:/);
  // Passes through the page's own CSS custom properties.
  assert.match(css, /--color-blue-700:/);
});

test("scale vars drop low-confidence / count-1 noise", () => {
  const css = generateTokensCss(halfords);
  // The one-off low-confidence radius `0px 0px 12px 12px` (count 1) must be gone.
  assert.ok(
    !/--radius-\d+:\s*0px 0px 12px 12px;/.test(css),
    "low-confidence count-1 radius should be filtered out",
  );
  // Sub-pixel count-2 spacing noise (e.g. 9.92px) must not appear as a scale step.
  assert.ok(!/--space-\d+:\s*9\.92px;/.test(css), "sub-pixel spacing noise filtered");
  // A real high-confidence radius step survives.
  assert.match(css, /--radius-\d+:\s*4px;/);
});

test("detectThinOutput returns thin:false for the rich Halfords fixture (timeout is a soft signal)", () => {
  const result = detectThinOutput(halfords, {
    exitCode: 0,
    stderr: halfordsStderr,
  });
  assert.equal(result.thin, false);
  // But the real timeout soft-signal from stderr is still surfaced as a reason.
  assert.ok(
    result.reasons.some((r) => /timeout\(s\) occurred during extraction/.test(r)),
    "should surface the timeout soft-signal reason from the real stderr log",
  );
});

test("detectThinOutput returns thin:true with reasons for a sparse synthetic input", () => {
  const sparse = {
    colors: { palette: [{ normalized: "#000000" }] },
    typography: { styles: [] },
    components: { buttons: [], inputs: {}, links: [], badges: { all: [] } },
    favicons: [],
  };
  const result = detectThinOutput(sparse, { exitCode: 0, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(result.reasons.length >= 3, "expected multiple thin reasons");
  assert.ok(result.reasons.some((r) => /palette/.test(r)));
  assert.ok(result.reasons.some((r) => /typography\.styles/.test(r)));
  assert.ok(result.reasons.some((r) => /component categories are empty/.test(r)));
});

test("detectThinOutput flags non-zero exit code as thin", () => {
  const result = detectThinOutput(halfords, { exitCode: 1, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(result.reasons.some((r) => /exited with code 1/.test(r)));
});

// ---------------------------------------------------------------------------
// Phase 4: granular sparse-count conditions + thin.raw.json fixture
// ---------------------------------------------------------------------------

// Load the thin fixture committed in Phase 4.
const thin = JSON.parse(
  readFileSync(join(FIXTURES, "thin.raw.json"), "utf8"),
);

test("thin.raw.json fixture trips detectThinOutput (thin:true) while halfords.raw.json does not", () => {
  const thinResult = detectThinOutput(thin, { exitCode: 0, stderr: "" });
  assert.equal(thinResult.thin, true, "thin.raw.json must be detected as thin");

  // Confirm halfords still passes even with its real stderr timeout signal.
  const richResult = detectThinOutput(halfords, { exitCode: 0, stderr: halfordsStderr });
  assert.equal(richResult.thin, false, "halfords.raw.json must not be detected as thin");
});

test("detectThinOutput: palette < 3 is a thin trigger", () => {
  const raw = {
    colors: { palette: [{ normalized: "#aaaaaa" }, { normalized: "#bbbbbb" }] },
    typography: { styles: [{ context: "body", family: "Arial" }] },
    components: { buttons: [{ states: { default: { backgroundColor: "#aaaaaa" } } }], inputs: {}, links: [], badges: { all: [] } },
    favicons: [{ url: "https://example.com/favicon.png" }],
    manifest: { themeColor: "#aaaaaa" },
  };
  const result = detectThinOutput(raw, { exitCode: 0, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(
    result.reasons.some((r) => /palette has fewer than 3 colors/.test(r)),
    `expected palette reason, got: ${result.reasons.join("; ")}`,
  );
});

test("detectThinOutput: empty typography.styles is a thin trigger", () => {
  const raw = {
    colors: {
      palette: [
        { normalized: "#111111" },
        { normalized: "#222222" },
        { normalized: "#333333" },
      ],
    },
    typography: { styles: [] },
    components: { buttons: [{ states: { default: { backgroundColor: "#111111" } } }], inputs: {}, links: [], badges: { all: [] } },
    favicons: [{ url: "https://example.com/favicon.png" }],
    manifest: { themeColor: "#111111" },
  };
  const result = detectThinOutput(raw, { exitCode: 0, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(
    result.reasons.some((r) => /typography\.styles is empty/.test(r)),
    `expected typography reason, got: ${result.reasons.join("; ")}`,
  );
});

test("detectThinOutput: all components empty is a thin trigger", () => {
  const raw = {
    colors: {
      palette: [
        { normalized: "#111111" },
        { normalized: "#222222" },
        { normalized: "#333333" },
      ],
    },
    typography: { styles: [{ context: "body", family: "Arial" }] },
    components: { buttons: [], inputs: {}, links: [], badges: { all: [] } },
    favicons: [{ url: "https://example.com/favicon.png" }],
    manifest: { themeColor: "#111111" },
  };
  const result = detectThinOutput(raw, { exitCode: 0, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(
    result.reasons.some((r) => /all component categories are empty/.test(r)),
    `expected components reason, got: ${result.reasons.join("; ")}`,
  );
});

test("detectThinOutput: missing manifest is a thin trigger", () => {
  const raw = {
    colors: {
      palette: [
        { normalized: "#111111" },
        { normalized: "#222222" },
        { normalized: "#333333" },
      ],
    },
    typography: { styles: [{ context: "body", family: "Arial" }] },
    components: { buttons: [{ states: { default: { backgroundColor: "#111111" } } }], inputs: {}, links: [], badges: { all: [] } },
    favicons: [{ url: "https://example.com/favicon.png" }],
    // manifest intentionally absent
  };
  const result = detectThinOutput(raw, { exitCode: 0, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(
    result.reasons.some((r) => /no manifest/.test(r)),
    `expected manifest reason, got: ${result.reasons.join("; ")}`,
  );
});

test("detectThinOutput: missing favicons is a thin trigger", () => {
  const raw = {
    colors: {
      palette: [
        { normalized: "#111111" },
        { normalized: "#222222" },
        { normalized: "#333333" },
      ],
    },
    typography: { styles: [{ context: "body", family: "Arial" }] },
    components: { buttons: [{ states: { default: { backgroundColor: "#111111" } } }], inputs: {}, links: [], badges: { all: [] } },
    favicons: [], // empty
    manifest: { themeColor: "#111111" },
  };
  const result = detectThinOutput(raw, { exitCode: 0, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(
    result.reasons.some((r) => /no favicons/.test(r)),
    `expected favicons reason, got: ${result.reasons.join("; ")}`,
  );
});

test("detectThinOutput: timeout soft-signal alone does NOT flip thin to true", () => {
  // A structurally-rich raw.json + only the timeout stderr should stay thin:false.
  const result = detectThinOutput(halfords, {
    exitCode: 0,
    stderr: "1 timeout(s) occurred during extraction: • Main content selector",
  });
  assert.equal(result.thin, false, "timeout alone must not flag thin");
  assert.ok(
    result.reasons.some((r) => /timeout\(s\) occurred during extraction \(soft signal\)/.test(r)),
    "timeout must still appear in reasons[] as a soft signal",
  );
});

test("detectThinOutput: exit code != 0 produces the expected reason message", () => {
  const result = detectThinOutput(halfords, { exitCode: 2, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(
    result.reasons.some((r) => /dembrandt exited with code 2/.test(r)),
    `expected exit-code reason, got: ${result.reasons.join("; ")}`,
  );
});

test("detectThinOutput: thin.raw.json produces reasons for palette, typography.styles, components, manifest, and favicons", () => {
  const result = detectThinOutput(thin, { exitCode: 0, stderr: "" });
  assert.equal(result.thin, true);
  assert.ok(result.reasons.some((r) => /palette has fewer than 3 colors/.test(r)), "palette reason");
  assert.ok(result.reasons.some((r) => /typography\.styles is empty/.test(r)), "typography reason");
  assert.ok(result.reasons.some((r) => /all component categories are empty/.test(r)), "components reason");
  assert.ok(result.reasons.some((r) => /no manifest/.test(r)), "manifest reason");
  assert.ok(result.reasons.some((r) => /no favicons/.test(r)), "favicons reason");
});
