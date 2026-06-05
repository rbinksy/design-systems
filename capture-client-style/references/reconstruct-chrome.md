# Chrome Reconstruction (Claude, multimodal) — Step 4

This is the templated reconstruction prompt for the capture-client-style
**Step 4**: rebuild the client's **header / nav / footer** as clean,
token-driven HTML and **bake it into the shell**, so product & design never
reconstruct chrome (the shell *ships* with chrome applied).

This is a **model judgment step**, not a deterministic one — you are multimodal
and rebuild a clean chrome from the screenshot rather than scraping brittle
markup. Raw scraping stays the opt-in escalation (Phase 4 fallback ladder).

## Inputs you are given

- **`pack/reference.png`** — the full-page screenshot. Primary ground truth for
  layout, proportion, banding, and which chrome elements exist.
- **`pack/tokens.css` + `pack/components.css`** — so chrome is built **purely
  from `var(--token)` and the generated component classes**, never literal
  values.
- **The logo** — `pack/assets/logo.svg` (inline SVG, preferred) or
  `pack/assets/logo.png` (base64 raster). Plus dembrandt's logo **metadata**
  from `raw.json` (`logo` / `logoInstances`: e.g. `300×62`, `type:"wordmark"`,
  `reversed:true`, on background `#242424`) for placement and sizing.
- **The header + footer accessibility snapshot** — run `browser_snapshot` (the
  Playwright-MCP a11y tree) on the live page and read the **real nav labels and
  link structure** from it (e.g. "Cycling", "Bikes", "Bike Parts"), so the nav
  reads as the real site rather than lorem text.

## What to build

Rebuild **only** the chrome visible in `reference.png`:

**Header (`<header class="site-header">`)** — typically, in banded order:
- the **logo** (inline the captured SVG directly; size/position per the metadata
  and the screenshot);
- the **search** bar (use the generated `.input` / `.input--search` class);
- the **primary nav** (`<nav class="site-nav">`) with the **real labels from the
  accessibility snapshot**;
- **utility icons** (account / basket / store finder etc.) as the screenshot
  shows them.

**Footer (`<footer class="site-footer">`)** —
- the **link columns** (group headings + links, real labels from the snapshot);
- the **legal strip** (copyright / policy links).

## Rules (non-negotiable)

1. **Tokens & classes only — never literals.** Every color, spacing, radius,
   type, and shadow value comes from `var(--token)`; every interactive element
   (buttons, inputs, links) uses a generated component class. If the screenshot
   shows a value that has no matching token, pick the nearest token rather than
   hard-coding a hex/px — a wrong auto-pick is caught by the QA gate (Step 5) and
   corrected there.
2. **Reproduce banding & spacing** from the screenshot — the dark/light bands,
   the header height, the nav row, the footer columns. Proportion is what makes
   it read as "their site."
3. **Real labels** from the `browser_snapshot` accessibility tree, not invented
   copy.
4. **Fixed output regions:** semantic `.site-header` / `.site-nav` /
   `.site-footer`. These are the regions the template and QA gate expect.
5. **Leave `<main>` / `#prototype-slot` empty.** You are building chrome only;
   the slot is product & design's editable surface.
6. **Imagery is referenced, not embedded** — any decorative chrome image uses
   its original CDN URL (see the asset-embedding policy); the brand marks (logo,
   favicon, fonts) are already embedded by the assembler.

## Output → assemble the final shell

Produce one HTML fragment containing, in order, the `<header class="site-header">`
…, the empty editable region
`<main class="page-container"><div id="prototype-slot"></div></main>`, and the
`<footer class="site-footer">` … — so the prototype slot renders **in-context
between the chrome regions**. Pass it to the assembler as `chromeHtml`:

```bash
node scripts/assemble-shell.mjs pack/raw.json pack/shell.html "<Client Name>"
```

The pure `assembleShell({ chromeHtml, … })` entry point embeds the reconstructed
chrome in place of the Phase-1 placeholder, keeping the load-bearing `<style>`
order (tokens → base → components → chrome) and the hybrid embed policy
(tokens / components / fonts / logo / favicon embedded; imagery referenced).

When invoking the CLI, write the reconstructed chrome to `pack/chrome.html`
first; the CLI reads it from the pack dir (alongside `raw.json`) and injects it
as `chromeHtml`. If no `pack/chrome.html` exists, the placeholder chrome is used
(the Phase-1/2 behaviour).

Then proceed to the **QA gate** ([qa-gate.md](qa-gate.md), Step 5).
