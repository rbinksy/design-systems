// font-policy.mjs
//
// Font licensing ladder for the capture-client-style pipeline (TDD
// _Capturing real fonts & imagery_). Given a font family and dembrandt's
// typography.sources, decide whether the binary may be embedded and pick a
// classification-matched free Google substitute when it may not.
//
// Three buckets:
//   - "google"     : family appears in sources.googleFonts -> download .woff2
//                    from Google's CDN and base64-embed as @font-face.
//   - "open"       : self-hosted but on a known open-license (OFL/Apache)
//                    allowlist -> download .woff2 and base64-embed.
//   - "commercial" : not in googleFonts, not on the open allowlist (e.g.
//                    AktivGrotesk) -> DO NOT embed a binary. Emit a stack with
//                    the real family first, the closest free Google substitute,
//                    then system-ui.
//
// No runtime dependencies. ESM. Node >= 20.

// ---------------------------------------------------------------------------
// Allowlists
// ---------------------------------------------------------------------------

/**
 * A small allowlist of self-hosted families known to ship under an open
 * license (SIL OFL / Apache). Matched case-insensitively, ignoring the common
 * weight/style suffixes dembrandt leaves on filenames (e.g. "Inter-Regular").
 * This is intentionally conservative — anything not here and not a Google Font
 * is treated as commercial so we never redistribute a licensed binary.
 */
const OPEN_LICENSE_FAMILIES = new Set(
  [
    "Inter",
    "Roboto",
    "Open Sans",
    "Lato",
    "Montserrat",
    "Poppins",
    "Source Sans 3",
    "Source Sans Pro",
    "Source Serif 4",
    "Source Serif Pro",
    "Source Code Pro",
    "Noto Sans",
    "Noto Serif",
    "Nunito",
    "Nunito Sans",
    "Work Sans",
    "Rubik",
    "Mulish",
    "Manrope",
    "DM Sans",
    "DM Serif Display",
    "Archivo",
    "Public Sans",
    "IBM Plex Sans",
    "IBM Plex Serif",
    "IBM Plex Mono",
    "Fira Sans",
    "Fira Code",
    "JetBrains Mono",
    "Space Grotesk",
    "Libre Franklin",
    "Merriweather",
    "PT Sans",
    "PT Serif",
    "Karla",
    "Lora",
    "Hanken Grotesk",
    "Figtree",
    "Plus Jakarta Sans",
  ].map(normalizeFamilyName),
);

// ---------------------------------------------------------------------------
// Family-name normalization
// ---------------------------------------------------------------------------

/**
 * Normalize a family / filename token into a comparable family name:
 * strip a .woff2/.woff/.ttf/.otf extension, drop common weight & style
 * suffixes, replace separators with spaces, collapse whitespace, lowercase.
 *   "AktivGrotesk-Bold.woff2" -> "aktivgrotesk"
 *   "Source Sans 3"           -> "source sans 3"
 *   "Inter_Regular"           -> "inter"
 */
export function normalizeFamilyName(name) {
  if (name == null) return "";
  let s = String(name).trim();
  // Drop a font-file extension if present.
  s = s.replace(/\.(woff2?|ttf|otf|eot)$/i, "");
  // Split CamelCase boundaries so "AktivGrotesk" -> "Aktiv Grotesk".
  s = s.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  // Separators -> space.
  s = s.replace(/[-_]+/g, " ");
  // Strip trailing weight / style descriptors.
  const WEIGHTS =
    /\b(thin|hairline|extralight|ultralight|light|regular|normal|book|medium|semibold|demibold|bold|extrabold|ultrabold|black|heavy|italic|oblique|var|variable|web|wght)\b/gi;
  let prev;
  do {
    prev = s;
    s = s.replace(WEIGHTS, " ");
  } while (s !== prev);
  s = s.replace(/\s+/g, " ").trim().toLowerCase();
  return s;
}

function familiesEqual(a, b) {
  return normalizeFamilyName(a) === normalizeFamilyName(b);
}

function listIncludesFamily(list, family) {
  if (!Array.isArray(list)) return false;
  return list.some((entry) => familiesEqual(entry, family));
}

// ---------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------

/**
 * Classify a font family into "google" | "open" | "commercial".
 *
 * @param {string} family   - the family name (from typography.styles[].family)
 * @param {object} [sources] - dembrandt typography.sources
 *   { googleFonts:string[], selfHostedFonts:string[], customFonts:string[], ... }
 * @returns {"google"|"open"|"commercial"}
 *
 * Precedence: a Google Font always wins (it can be fetched from Google's CDN
 * regardless of how the page happened to serve it); otherwise an open-license
 * allowlist match is "open"; everything else — including any unknown
 * self-hosted face — is "commercial" (no embed).
 */
export function classifyFont(family, sources = {}) {
  if (!family) return "commercial";

  if (listIncludesFamily(sources.googleFonts, family)) {
    return "google";
  }

  const norm = normalizeFamilyName(family);
  if (OPEN_LICENSE_FAMILIES.has(norm)) {
    return "open";
  }

  return "commercial";
}

// ---------------------------------------------------------------------------
// Substitution (commercial fallback)
// ---------------------------------------------------------------------------

// Classification -> closest free Google substitute (TDD font ladder).
const SUBSTITUTE_BY_CLASSIFICATION = {
  "neo-grotesque": "Inter",
  grotesque: "Inter",
  humanist: "Source Sans 3",
  geometric: "Poppins",
  serif: "Source Serif 4",
  slab: "Roboto Slab",
  monospace: "Source Code Pro",
};

// Heuristic family-name -> typeface-classification hints, used when the caller
// doesn't pass an explicit classification. Order matters (first match wins).
const NAME_CLASSIFICATION_HINTS = [
  [/grotesk|grotesque|helvetica|arial|aktiv|akzidenz|neue|haas/i, "neo-grotesque"],
  [/garamond|georgia|times|serif|caslon|minion|merriweather|lora/i, "serif"],
  [/mono|code|courier|consol/i, "monospace"],
  [/futura|avenir|circular|poppins|geometric|gotham|proxima/i, "geometric"],
  [/segoe|frutiger|myriad|tahoma|verdana|humanist|source sans/i, "humanist"],
];

function inferClassification(family) {
  const name = String(family ?? "");
  for (const [re, cls] of NAME_CLASSIFICATION_HINTS) {
    if (re.test(name)) return cls;
  }
  return "neo-grotesque"; // safe default for an unknown sans
}

/**
 * Pick the closest free Google substitute family for a commercial face,
 * matched on typographic classification (not name).
 *
 * @param {string} family            - the real (commercial) family name
 * @param {string} [classification]  - optional explicit classification
 *   ("neo-grotesque" | "humanist" | "geometric" | "serif" | "monospace" | …);
 *   inferred from the family name when omitted.
 * @returns {string} a free Google family name (e.g. "Inter")
 */
export function substituteFor(family, classification) {
  const cls = classification
    ? String(classification).toLowerCase()
    : inferClassification(family);
  return SUBSTITUTE_BY_CLASSIFICATION[cls] ?? "Inter";
}

// ---------------------------------------------------------------------------
// Stack assembly
// ---------------------------------------------------------------------------

// Named font families are always quoted in the emitted stack (matching the
// TDD's `"AktivGrotesk", "Inter", system-ui, sans-serif` example) — quoting is
// always valid and avoids ambiguity with reserved keywords / digits.
function quoteFamily(name) {
  return `"${name}"`;
}

/**
 * Build the CSS font-stack for a commercial family: real family first, the
 * classification-matched free Google substitute second, then a generic.
 *   commercialStack("AktivGrotesk") ->
 *     '"AktivGrotesk", "Inter", system-ui, sans-serif'
 *
 * @param {string} family
 * @param {string} [classification]
 * @param {string} [generic]
 * @returns {string}
 */
export function commercialStack(family, classification, generic = "sans-serif") {
  const sub = substituteFor(family, classification);
  const parts = [quoteFamily(family), quoteFamily(sub), "system-ui", generic];
  return parts.join(", ");
}

/**
 * One-stop policy resolution for a single family.
 *
 * @param {string} family
 * @param {object} [sources]
 * @param {string} [classification]
 * @returns {{
 *   family: string,
 *   classification: "google"|"open"|"commercial",
 *   embed: boolean,
 *   substitute: string|null,
 *   stack: string|null
 * }}
 *   - embed: whether the .woff2 binary may be downloaded + base64-embedded.
 *   - substitute / stack: only set for commercial faces (no embed).
 */
export function fontPolicyFor(family, sources = {}, classification) {
  const bucket = classifyFont(family, sources);
  if (bucket === "commercial") {
    return {
      family,
      classification: bucket,
      embed: false,
      substitute: substituteFor(family, classification),
      stack: commercialStack(family, classification),
    };
  }
  return {
    family,
    classification: bucket,
    embed: true,
    substitute: null,
    stack: null,
  };
}
