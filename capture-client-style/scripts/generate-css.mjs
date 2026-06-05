// generate-css.mjs
//
// Deterministic core of the capture-client-style pipeline.
//
// Pure functions that read a dembrandt (v0.15.0) `raw.json` object and emit
// CSS strings, implementing the precedence rules fixed in the TDD:
//   - color-role precedence (manifest.themeColor -> palette roles -> semantic last-ditch)
//   - font derivation from typography.styles[] keyed by context (top-level font
//     fields are unreliable / undefined)
//   - scale filtering by confidence / count (drop low-confidence, count-1 noise)
//   - component classification by inferred brand role (not extraction position)
//   - empty-category skipping
//   - literal, hex-normalized component values (no var() indirection)
//
// No runtime dependencies. ESM. Node >= 20.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { fontPolicyFor } from "./font-policy.mjs";

// ---------------------------------------------------------------------------
// Color normalization
// ---------------------------------------------------------------------------

/**
 * Normalize a CSS color value to a lowercase #rrggbb (or #rrggbbaa) hex string.
 * Accepts: already-hex (`#abc`, `#aabbcc`), `rgb(r,g,b)`, `rgba(r,g,b,a)`.
 * Returns the input verbatim if it can't be parsed (e.g. `transparent`, keywords).
 */
export function normalizeColor(value) {
  if (value == null) return value;
  let v = String(value).trim();
  if (v === "") return v;

  // Expand #abc -> #aabbcc
  const shortHex = /^#([0-9a-fA-F])([0-9a-fA-F])([0-9a-fA-F])$/.exec(v);
  if (shortHex) {
    const [, r, g, b] = shortHex;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  if (/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v)) {
    return v.toLowerCase();
  }

  const rgb = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.%]+)\s*)?\)$/i.exec(
    v,
  );
  if (rgb) {
    const [, r, g, b, a] = rgb;
    const toHex = (n) =>
      Math.max(0, Math.min(255, Math.round(Number(n))))
        .toString(16)
        .padStart(2, "0");
    let hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    if (a != null && a !== "" && a !== "1" && a !== "1.0") {
      let alpha = a.endsWith("%") ? Number(a.slice(0, -1)) / 100 : Number(a);
      // Fully opaque -> drop alpha; otherwise append 2-digit alpha hex.
      if (alpha < 1) {
        hex += Math.max(0, Math.min(255, Math.round(alpha * 255)))
          .toString(16)
          .padStart(2, "0");
      }
    }
    return hex.toLowerCase();
  }

  return v;
}

/**
 * Normalize every rgb()/rgba()/short-hex color token found inside an arbitrary
 * CSS value string (e.g. a `border` shorthand or `box-shadow`). Non-color tokens
 * are left untouched.
 */
export function normalizeColorsInValue(value) {
  if (value == null) return value;
  return String(value)
    .replace(/rgba?\([^)]*\)/gi, (m) => normalizeColor(m))
    .replace(/#[0-9a-fA-F]{3}\b/g, (m) => normalizeColor(m));
}

// ---------------------------------------------------------------------------
// Color roles
// ---------------------------------------------------------------------------

const SURFACE_NEUTRAL = new Set(["surface", "neutral"]);

/**
 * Resolve semantic color roles from raw.json using the TDD precedence:
 *   --color-primary: manifest.themeColor
 *                    -> highest-confidence palette entry whose role is NOT
 *                       surface/neutral
 *                    -> colors.semantic.primary
 *                    -> palette[0].normalized
 *   --color-on-primary / --color-primary-hover: from the palette entry matched
 *                       to primary (entry.onColor / entry.hover)
 *   --color-background: manifest.backgroundColor
 *                    -> palette role=surface entry with highest count
 *   --color-foreground: chosen background palette entry's onColor
 *   --color-accent: next branded palette entry distinct from primary (omitted
 *                       if none)
 *
 * Returns a plain object of role -> hex (values already normalized). Roles that
 * can't be resolved are omitted.
 */
export function resolveColorRoles(raw) {
  const palette = Array.isArray(raw?.colors?.palette) ? raw.colors.palette : [];
  const semantic = raw?.colors?.semantic ?? {};
  const manifest = raw?.manifest ?? {};

  const confidenceRank = { high: 3, medium: 2, low: 1 };
  const scoreOf = (p) => (confidenceRank[p?.confidence] ?? 0) * 1e9 + (p?.count ?? 0);

  const branded = palette
    .filter((p) => p?.role && !SURFACE_NEUTRAL.has(p.role))
    .sort((a, b) => scoreOf(b) - scoreOf(a));

  // The "undefined"-role entries (e.g. themeColor seeded) still count as branded
  // candidates when role is missing/unknown; treat unknown role as branded too,
  // but rank known branded roles first.
  const unknownRole = palette
    .filter((p) => !p?.role || (!SURFACE_NEUTRAL.has(p.role) && !branded.includes(p)))
    .sort((a, b) => scoreOf(b) - scoreOf(a));

  const roles = {};

  // --- primary ---
  let primaryHex;
  if (manifest.themeColor) {
    primaryHex = normalizeColor(manifest.themeColor);
  } else if (branded.length) {
    primaryHex = normalizeColor(branded[0].normalized ?? branded[0].color);
  } else if (semantic.primary) {
    primaryHex = normalizeColor(semantic.primary);
  } else if (palette.length) {
    primaryHex = normalizeColor(palette[0].normalized ?? palette[0].color);
  }
  if (primaryHex) roles["--color-primary"] = primaryHex;

  // Match primary to a palette entry to harvest onColor / hover.
  const primaryEntry = palette.find(
    (p) => normalizeColor(p.normalized ?? p.color) === primaryHex,
  );
  if (primaryEntry) {
    if (primaryEntry.onColor)
      roles["--color-on-primary"] = normalizeColor(primaryEntry.onColor);
    if (primaryEntry.hover)
      roles["--color-primary-hover"] = normalizeColor(primaryEntry.hover);
  }

  // --- background / foreground ---
  let bgHex;
  let bgEntry;
  if (manifest.backgroundColor) {
    bgHex = normalizeColor(manifest.backgroundColor);
    bgEntry = palette.find((p) => normalizeColor(p.normalized ?? p.color) === bgHex);
  }
  if (!bgHex) {
    const surfaces = palette
      .filter((p) => p?.role === "surface")
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
    if (surfaces.length) {
      bgEntry = surfaces[0];
      bgHex = normalizeColor(bgEntry.normalized ?? bgEntry.color);
    }
  }
  if (bgHex) {
    roles["--color-background"] = bgHex;
    if (bgEntry?.onColor) roles["--color-foreground"] = normalizeColor(bgEntry.onColor);
  }

  // --- accent: next branded entry distinct from primary ---
  const accentEntry = branded.find(
    (p) => normalizeColor(p.normalized ?? p.color) !== primaryHex,
  );
  if (accentEntry) {
    roles["--color-accent"] = normalizeColor(accentEntry.normalized ?? accentEntry.color);
  }

  return roles;
}

// ---------------------------------------------------------------------------
// Font roles
// ---------------------------------------------------------------------------

/**
 * Build a CSS font-stack string from a typography style's family + fallbacks.
 * Quotes the primary family if it contains spaces; appends the fallback stack
 * verbatim, and ensures a generic family terminates the list.
 */
function fontStack(family, fallbacks, generic = "sans-serif") {
  const parts = [];
  if (family) {
    parts.push(/\s/.test(family) ? `"${family}"` : family);
  }
  if (fallbacks) {
    parts.push(String(fallbacks).trim().replace(/,\s*$/, ""));
  }
  const joined = parts.filter(Boolean).join(", ");
  const lower = joined.toLowerCase();
  if (!/(sans-serif|serif|monospace|system-ui|cursive|fantasy)\s*$/.test(lower)) {
    return `${joined}, ${generic}`;
  }
  return joined;
}

/**
 * Build the policy-aware stack for a resolved typography style. Applies the
 * font licensing ladder (scripts/font-policy.mjs) so the emitted `--font-*`
 * stack matches what references/asset-capture.md §3 documents:
 *   - commercial / unknown family (e.g. AktivGrotesk): use
 *     `fontPolicyFor(family, sources).stack` — real family first, then the
 *     classification-matched free Google substitute (Inter / Source Sans 3 / …),
 *     then system-ui → generic. The page's own fallbacks are intentionally
 *     dropped: the substitute is the deliberate, embeddable stand-in.
 *   - embeddable family (google / open): the binary is downloaded + embedded as
 *     an @font-face, so keep the real family first with the page's own fallback
 *     stack verbatim (terminated by a generic).
 */
function policyStack(family, fallbacks, sources, generic = "sans-serif") {
  const policy = fontPolicyFor(family, sources);
  if (policy.classification === "commercial") {
    // stack already terminates in `system-ui, <generic>` for sans; for a
    // non-default generic (mono) re-resolve with the right tail.
    if (generic !== "sans-serif") {
      const sub = policy.substitute;
      return `"${family}", "${sub}", system-ui, ${generic}`;
    }
    return policy.stack;
  }
  // Embeddable: real family first + the page's documented fallback stack.
  return fontStack(family, fallbacks, generic);
}

/**
 * Resolve font roles from typography.styles[] (top-level headingFont/bodyFont/
 * monoFont are unreliable and were undefined on Halfords), applying the font
 * licensing ladder so the emitted stacks match references/asset-capture.md §3.
 *   --font-heading: style with context heading-1 (or display/heading-*)
 *   --font-body:    style with context body (else first non-heading style)
 *   --font-mono:    any style whose family looks monospace (else omitted)
 * Returns role -> stack string; omits roles that can't be resolved.
 */
export function resolveFontRoles(raw) {
  const styles = Array.isArray(raw?.typography?.styles) ? raw.typography.styles : [];
  const sources = raw?.typography?.sources ?? {};
  const byContext = (ctx) => styles.find((s) => s?.context === ctx);
  const byContextPrefix = (prefix) =>
    styles.find((s) => typeof s?.context === "string" && s.context.startsWith(prefix));

  const roles = {};

  const headingStyle =
    byContext("heading-1") || byContext("display") || byContextPrefix("heading");
  if (headingStyle?.family) {
    roles["--font-heading"] = policyStack(headingStyle.family, headingStyle.fallbacks, sources);
  }

  const bodyStyle =
    byContext("body") || styles.find((s) => s?.family && s.context !== headingStyle?.context);
  if (bodyStyle?.family) {
    roles["--font-body"] = policyStack(bodyStyle.family, bodyStyle.fallbacks, sources);
  }

  const monoStyle = styles.find(
    (s) => typeof s?.family === "string" && /mono|courier|consol/i.test(s.family),
  );
  if (monoStyle?.family) {
    roles["--font-mono"] = policyStack(monoStyle.family, monoStyle.fallbacks, sources, "monospace");
  }

  return roles;
}

// ---------------------------------------------------------------------------
// Scale tokens (spacing / radius / shadow)
// ---------------------------------------------------------------------------

const confidenceRank = { high: 3, medium: 2, low: 1, undefined: 0 };

/**
 * Filter + order scale entries: drop low-confidence and count<=1 noise, keep
 * the rest ordered ascending by numeric value (spacing/radius) or by count
 * (shadows). `kind` selects the value/numeric accessors.
 */
function selectScale(entries, { keep, numericOf, valueOf }) {
  if (!Array.isArray(entries)) return [];
  return entries
    .filter((e) => keep(e))
    .map((e) => ({ value: valueOf(e), numeric: numericOf(e), count: e?.count ?? 0 }))
    .sort((a, b) =>
      a.numeric != null && b.numeric != null
        ? a.numeric - b.numeric
        : (b.count ?? 0) - (a.count ?? 0),
    );
}

function spacingVars(raw) {
  const entries = raw?.spacing?.commonValues ?? [];
  // Spacing entries carry no per-item confidence; filter pure count-1 noise and
  // non-integer/sub-pixel oddities (e.g. 9.92px, 36.3906px) that aren't a real
  // scale step. Keep clean, well-supported pixel steps.
  const selected = selectScale(entries, {
    keep: (e) =>
      (e?.count ?? 0) > 1 &&
      Number.isFinite(e?.numericValue) &&
      Number.isInteger(e.numericValue),
    numericOf: (e) => e.numericValue,
    valueOf: (e) => e.px,
  });
  return selected.map((s, i) => [`--space-${i + 1}`, s.value]);
}

function radiusVars(raw) {
  const entries = raw?.borderRadius?.values ?? [];
  // Drop low-confidence and count-1 noise (e.g. the one-off `0px 0px 12px 12px`),
  // and skip multi-value / percentage radii that aren't a single scale step.
  const selected = selectScale(entries, {
    keep: (e) => {
      if ((confidenceRank[e?.confidence] ?? 0) < 2) return false; // require medium+
      if ((e?.count ?? 0) <= 1) return false;
      const v = String(e?.value ?? "");
      if (/\s/.test(v)) return false; // multi-value shorthand
      if (v.includes("%")) return false; // 50% / 100% pills/circles, not a step
      return true;
    },
    numericOf: (e) => e.numericValue,
    valueOf: (e) => e.value,
  });
  return selected.map((s, i) => [`--radius-${i + 1}`, s.value]);
}

function shadowVars(raw) {
  const entries = Array.isArray(raw?.shadows) ? raw.shadows : [];
  const selected = entries
    .filter((e) => (confidenceRank[e?.confidence] ?? 0) >= 2 && (e?.count ?? 0) > 1)
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
  return selected.map((e, i) => [`--shadow-${i + 1}`, normalizeColorsInValue(e.shadow)]);
}

// ---------------------------------------------------------------------------
// tokens.css
// ---------------------------------------------------------------------------

/**
 * Emit the `:root{}` token block: --color-*, --font-*, --space-N, --radius-N,
 * --shadow-N. Also passes through the page's own colors.cssVariables verbatim.
 */
export function generateTokensCss(raw) {
  const lines = [];

  const colors = resolveColorRoles(raw);
  const fonts = resolveFontRoles(raw);

  lines.push(":root {");

  // Semantic color roles first.
  for (const [name, value] of Object.entries(colors)) {
    lines.push(`  ${name}: ${value};`);
  }

  // Full palette as positional --color-N (normalized hex).
  const palette = Array.isArray(raw?.colors?.palette) ? raw.colors.palette : [];
  palette.forEach((p, i) => {
    const hex = normalizeColor(p.normalized ?? p.color);
    if (hex) lines.push(`  --color-${i + 1}: ${hex};`);
  });

  // Page's own CSS custom properties, passed through verbatim (normalized).
  // dembrandt records each as an object ({ value, lch, oklch }); take .value.
  const cssVars = raw?.colors?.cssVariables ?? {};
  for (const [name, value] of Object.entries(cssVars)) {
    const prop = name.startsWith("--") ? name : `--${name}`;
    const resolved =
      value && typeof value === "object" && "value" in value ? value.value : value;
    if (resolved == null || resolved === "") continue;
    lines.push(`  ${prop}: ${normalizeColorsInValue(resolved)};`);
  }

  if (Object.keys(colors).length || palette.length) lines.push("");

  // Fonts.
  for (const [name, value] of Object.entries(fonts)) {
    lines.push(`  ${name}: ${value};`);
  }
  if (Object.keys(fonts).length) lines.push("");

  // Spacing / radius / shadow scales.
  for (const [name, value] of spacingVars(raw)) lines.push(`  ${name}: ${value};`);
  for (const [name, value] of radiusVars(raw)) lines.push(`  ${name}: ${value};`);
  for (const [name, value] of shadowVars(raw)) lines.push(`  ${name}: ${value};`);

  lines.push("}");
  lines.push("");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Component classification + components.css
// ---------------------------------------------------------------------------

/**
 * Classify a button into a variant name using the same brand logic as
 * --color-primary:
 *   - background matches the brand primary (manifest.themeColor or a high-conf
 *     branded palette entry) -> "primary"
 *   - neutral / dark / grey background -> "secondary"
 *   - transparent background + visible border -> "outline"
 *   - otherwise -> null (caller falls back to a positional suffix)
 *
 * `context` (optional) supplies { brandColors:Set<hex> } so the classifier can
 * recognise the brand. Without it, only structural (outline / dark) signals are
 * used.
 */
export function classifyButtonVariant(btn, context = {}) {
  const def = btn?.states?.default ?? btn?.states?.normal ?? {};
  const bgRaw = def.backgroundColor ?? def.background ?? "";
  const bg = normalizeColor(bgRaw);
  const border = def.border ?? "";

  const isTransparent =
    bg == null ||
    bg === "" ||
    /^transparent$/i.test(String(bgRaw)) ||
    /^#[0-9a-f]{6}00$/i.test(bg) || // fully-transparent rgba normalized
    // rgba() with an explicit zero alpha (4th component) — not a 3-arg rgb()
    // that merely ends in a 0 blue channel like rgb(25, 137, 0).
    /rgba\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*,\s*0?\.?0+\s*\)/i.test(String(bgRaw));
  const hasBorder = /\b[1-9]\d*px\b/.test(border) && !/\bnone\b/.test(border);

  const brandColors = context.brandColors instanceof Set ? context.brandColors : null;
  if (brandColors && bg && brandColors.has(bg)) {
    return "primary";
  }

  if (isTransparent && hasBorder) {
    return "outline";
  }

  if (bg) {
    // Dark / neutral grey -> secondary. Detect near-grey (r≈g≈b) and darkness.
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(bg);
    if (m) {
      const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const isGrey = max - min <= 24;
      const isDark = max <= 80;
      if (isGrey && (isDark || min >= 200 /* very light grey/white */)) {
        return "secondary";
      }
      if (isGrey) return "secondary";
    }
  }

  return null;
}

/**
 * Build the set of brand-primary candidate hexes (used to classify buttons).
 */
function brandColorSet(raw) {
  const set = new Set();
  const primary = resolveColorRoles(raw)["--color-primary"];
  if (primary) set.add(primary);
  if (raw?.manifest?.themeColor) set.add(normalizeColor(raw.manifest.themeColor));
  return set;
}

const STATE_TO_PSEUDO = {
  default: "",
  normal: "",
  hover: ":hover",
  focus: ":focus-visible",
  active: ":active",
};

// Properties we emit from a state object, mapped to CSS declarations.
const STATE_PROPS = [
  ["backgroundColor", "background"],
  ["background", "background"],
  ["color", "color"],
  ["border", "border"],
  ["borderColor", "border-color"],
  ["borderRadius", "border-radius"],
  ["padding", "padding"],
  ["boxShadow", "box-shadow"],
  ["outline", "outline"],
  ["fontSize", "font-size"],
  ["fontWeight", "font-weight"],
  ["textDecoration", "text-decoration"],
];

function emitStateRules(selectorBase, states) {
  const out = [];
  if (!states || typeof states !== "object") return out;
  for (const [stateName, state] of Object.entries(states)) {
    if (!state || typeof state !== "object") continue;
    const pseudo = STATE_TO_PSEUDO[stateName];
    if (pseudo === undefined) continue; // unknown state, skip
    const decls = [];
    const seen = new Set();
    for (const [key, cssProp] of STATE_PROPS) {
      if (!(key in state)) continue;
      if (seen.has(cssProp)) continue;
      const raw = state[key];
      if (raw == null || raw === "") continue;
      seen.add(cssProp);
      const value = /color|background|border|shadow|outline/i.test(cssProp)
        ? normalizeColorsInValue(raw)
        : raw;
      decls.push(`  ${cssProp}: ${value};`);
    }
    if (!decls.length) continue;
    out.push(`${selectorBase}${pseudo} {\n${decls.join("\n")}\n}`);
  }
  return out;
}

/**
 * Generate components.css from raw.components.* using literal, hex-normalized
 * measured values (no var() indirection). Empty categories are skipped.
 *   - buttons -> .btn--<variant> (brand-classified; positional fallback)
 *   - inputs  -> .input (+ .input--<specificType>) by type
 *   - links   -> .link (first link is .link; extras get positional .link--N)
 *   - badges  -> skipped entirely when empty
 */
export function generateComponentsCss(raw) {
  const c = raw?.components ?? {};
  const blocks = [];
  const brandColors = brandColorSet(raw);

  // --- buttons ---
  const buttons = Array.isArray(c.buttons) ? c.buttons : [];
  if (buttons.length) {
    const usedVariants = new Map(); // variant -> chosen button (first wins)
    let positional = 0;
    buttons.forEach((btn) => {
      let variant = classifyButtonVariant(btn, { brandColors });
      if (!variant || usedVariants.has(variant)) {
        if (variant && usedVariants.has(variant)) {
          // Variant already taken; demote this one to a positional suffix.
          variant = `${++positional}`;
        } else if (!variant) {
          variant = `${++positional}`;
        }
      }
      usedVariants.set(variant, btn);
      const cls = `.btn--${variant}`;
      const label = btn.text ? ` (${String(btn.text).trim()})` : "";
      blocks.push(`/* button — ${variant}${label} */`);
      blocks.push(...emitStateRules(cls, btn.states));
    });
  }

  // --- inputs (object keyed by type) ---
  const inputs = c.inputs;
  if (inputs && typeof inputs === "object" && !Array.isArray(inputs)) {
    for (const [type, arr] of Object.entries(inputs)) {
      if (!Array.isArray(arr) || arr.length === 0) continue;
      arr.forEach((inp, idx) => {
        // text/email/etc. -> .input (+ specificType modifier);
        // checkbox/radio/select -> .input-<type>
        let base;
        if (type === "text" || type === "email" || type === "password" || type === "number") {
          base = ".input";
          const specific = inp?.specificType;
          if (specific && specific !== type) base += `--${specific}`;
        } else {
          base = `.input-${type}`;
        }
        if (idx > 0) base += `-${idx + 1}`;
        const specificLabel = inp?.specificType ? ` (${inp.specificType})` : "";
        blocks.push(`/* input — ${type}${specificLabel} */`);
        blocks.push(...emitStateRules(base, inp.states));
      });
    }
  }

  // --- links ---
  const links = Array.isArray(c.links) ? c.links : [];
  links.forEach((link, i) => {
    const base = i === 0 ? ".link" : `.link--${i + 1}`;
    blocks.push(`/* link${i === 0 ? "" : ` ${i + 1}`} */`);
    if (link.states) {
      blocks.push(...emitStateRules(base, link.states));
    } else {
      // Flat link object (color/textDecoration/fontWeight at top level).
      const decls = [];
      if (link.color) decls.push(`  color: ${normalizeColor(link.color)};`);
      if (link.textDecoration) decls.push(`  text-decoration: ${link.textDecoration};`);
      if (link.fontWeight) decls.push(`  font-weight: ${link.fontWeight};`);
      if (decls.length) blocks.push(`${base} {\n${decls.join("\n")}\n}`);
    }
  });

  // --- badges: skipped when empty (Halfords case) ---
  const badges = c.badges?.all;
  if (Array.isArray(badges) && badges.length) {
    badges.forEach((badge, i) => {
      const base = i === 0 ? ".badge" : `.badge--${i + 1}`;
      blocks.push(`/* badge${i === 0 ? "" : ` ${i + 1}`} */`);
      blocks.push(...emitStateRules(base, badge.states));
    });
  }

  return blocks.filter(Boolean).join("\n") + (blocks.length ? "\n" : "");
}

// ---------------------------------------------------------------------------
// Thin-output detection
// ---------------------------------------------------------------------------

/**
 * Detect a "thin" / under-extracted dembrandt run from the raw.json plus the
 * process exit code and stderr. Returns { thin:boolean, reasons:string[] }.
 *
 * Triggers (any one flags thin; the stderr timeout is a soft signal that still
 * contributes a reason):
 *   - exit code !== 0
 *   - stderr matches "N timeout(s) occurred during extraction"
 *   - colors.palette.length < 3
 *   - typography.styles empty
 *   - ALL components.* empty
 *   - no manifest or no favicons
 */
export function detectThinOutput(raw, { exitCode = 0, stderr = "" } = {}) {
  const reasons = [];

  if (exitCode !== 0) {
    reasons.push(`dembrandt exited with code ${exitCode}`);
  }

  const timeoutMatch = /(\d+)\s+timeout\(s\)\s+occurred during extraction/i.exec(
    String(stderr),
  );
  if (timeoutMatch) {
    reasons.push(`${timeoutMatch[1]} timeout(s) occurred during extraction (soft signal)`);
  }

  const palette = raw?.colors?.palette;
  if (!Array.isArray(palette) || palette.length < 3) {
    reasons.push(`palette has fewer than 3 colors (${Array.isArray(palette) ? palette.length : 0})`);
  }

  const styles = raw?.typography?.styles;
  if (!Array.isArray(styles) || styles.length === 0) {
    reasons.push("typography.styles is empty");
  }

  const c = raw?.components ?? {};
  const countOf = (v) => {
    if (Array.isArray(v)) return v.length;
    if (v && typeof v === "object") {
      if (Array.isArray(v.all)) return v.all.length;
      return Object.values(v).reduce(
        (n, x) => n + (Array.isArray(x) ? x.length : 0),
        0,
      );
    }
    return 0;
  };
  const totalComponents =
    countOf(c.buttons) + countOf(c.inputs) + countOf(c.links) + countOf(c.badges);
  if (totalComponents === 0) {
    reasons.push("all component categories are empty");
  }

  if (!raw?.manifest || Object.keys(raw.manifest).length === 0) {
    reasons.push("no manifest");
  }
  if (!Array.isArray(raw?.favicons) || raw.favicons.length === 0) {
    reasons.push("no favicons");
  }

  // The timeout soft-signal alone should not, by itself, mark a rich extraction
  // as thin: require a structural reason OR a non-zero exit to flip `thin`.
  const structuralReasons = reasons.filter(
    (r) => !r.includes("timeout(s) occurred during extraction (soft signal)"),
  );
  const thin = structuralReasons.length > 0;

  return { thin, reasons };
}

// ---------------------------------------------------------------------------
// CLI: node scripts/generate-css.mjs <raw.json> [outDir]
// ---------------------------------------------------------------------------

function main(argv) {
  const inputPath = argv[2];
  if (!inputPath) {
    console.error(
      "usage: node scripts/generate-css.mjs <raw.json> [outDir]\n" +
        "  writes tokens.css and components.css to outDir (default: cwd).",
    );
    process.exit(1);
  }
  const outDir = argv[3] ?? process.cwd();
  const raw = JSON.parse(readFileSync(inputPath, "utf8"));

  const tokens = generateTokensCss(raw);
  const components = generateComponentsCss(raw);

  writeFileSync(join(outDir, "tokens.css"), tokens);
  writeFileSync(join(outDir, "components.css"), components);

  process.stderr.write(
    `wrote tokens.css (${tokens.length} bytes) + components.css (${components.length} bytes) to ${outDir}\n`,
  );
}

// Run as CLI only when invoked directly.
const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main(process.argv);
}

export const __dirnameOf = dirname(fileURLToPath(import.meta.url));
