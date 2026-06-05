# Fallback Ladder — Handling Thin or Failing Extractions

The fallback ladder is entered whenever `detectThinOutput` returns `thin: true`
(any structural reason) **or** the QA gate fails after an otherwise clean run.
`reference.png` is the **guaranteed backstop** — chrome reconstruction works
from the screenshot alone even when CSS extraction yields nothing.

**After each rung, re-run the QA gate** ([qa-gate.md](qa-gate.md), Step 5). If
the gate passes, skip the remaining rungs and proceed to packaging (Step 6).

---

## When to enter the ladder

Enter immediately after Step 1 if `detectThinOutput` fires a structural reason:

```
node -e "
  import('./scripts/generate-css.mjs').then(m => {
    const raw = JSON.parse(require('fs').readFileSync('pack/raw.json','utf8'));
    const stderr = require('fs').readFileSync('pack/stderr.log','utf8');
    const r = m.detectThinOutput(raw, { exitCode: Number(process.env.EXIT), stderr });
    if (r.thin) { console.log('THIN:', r.reasons.join('; ')); process.exit(1); }
  });
"
```

Or equivalently: capture the exit code when running dembrandt, read
`pack/stderr.log`, parse `pack/raw.json`, and call `detectThinOutput(raw, {
exitCode, stderr })`. See [SKILL.md](../SKILL.md) Step 1 for the documented
branching point.

The **timeout soft-signal** (`N timeout(s) occurred during extraction`) surfaces
as a reason but does **not** alone flip `thin: true` — it lowers confidence and
you should weigh it alongside the sparse-count checks. A rich Halfords extraction
produced the timeout warning and still passed all structural checks.

---

## Rung 1 — Re-extract harder

Re-run dembrandt with flags that give the extractor more time and breadth. This
resolves most SPA / slow-hydration thin cases.

```bash
# Triples the hydration wait — the engine's own remedy for timeout signals.
npx dembrandt <url> --slow --json-only > pack/raw.json 2> pack/stderr.log
echo "dembrandt exit: $?"

# When a single page is thin, add --crawl N to boost token confidence across
# multiple pages (N = 2–5 is usually enough).
npx dembrandt <url> --slow --crawl 3 --json-only > pack/raw.json 2> pack/stderr.log
```

After a successful Rung 1 re-extract, re-run Steps 2–4 (asset capture, CSS
generation, chrome reconstruction) with the new `raw.json`, then re-run the QA
gate.

---

## Rung 2 — Live Playwright-MCP inspection

When dembrandt still produces thin output after `--slow`, use the Playwright MCP
to read design values directly from the live page and feed them as overrides into
the generators / `pack/tokens.css`.

### 2a — Measure computed styles

Navigate to the page, then use `browser_evaluate` to read `getComputedStyle` on
key elements:

```javascript
// Read computed styles on header, body, and the first primary button.
const result = await browser_evaluate({
  expression: `({
    header: (() => {
      const el = document.querySelector('header, [role="banner"]');
      if (!el) return null;
      const s = getComputedStyle(el);
      return { background: s.backgroundColor, color: s.color, fontFamily: s.fontFamily };
    })(),
    body: (() => {
      const s = getComputedStyle(document.body);
      return { background: s.backgroundColor, color: s.color, fontFamily: s.fontFamily };
    })(),
    primaryBtn: (() => {
      const el = document.querySelector('button[class*="primary"], [class*="btn-primary"], a[class*="primary"]');
      if (!el) return null;
      const s = getComputedStyle(el);
      return { background: s.backgroundColor, color: s.color, borderRadius: s.borderRadius, padding: s.padding };
    })()
  })`
});
```

Use the measured values to override the offending `--color-*` and `.btn--*`
lines in `pack/tokens.css` / `pack/components.css`, then re-assemble:

```bash
node scripts/assemble-shell.mjs pack/raw.json pack/shell.html "<Client Name>"
```

### 2b — Enumerate CSS custom properties

```javascript
// List all CSS custom properties defined on :root.
const cssVars = await browser_evaluate({
  expression: `Object.fromEntries(
    [...document.styleSheets].flatMap(ss => {
      try { return [...ss.cssRules]; } catch { return []; }
    })
    .filter(r => r instanceof CSSStyleRule && r.selectorText === ':root')
    .flatMap(r => [...r.style])
    .filter(p => p.startsWith('--'))
    .map(p => [p, getComputedStyle(document.documentElement).getPropertyValue(p).trim()])
  )`
});
```

Paste any missing `--color-*` / `--font-*` values into `pack/tokens.css`.

### 2c — Recover missed assets

Use `browser_network_requests` to enumerate requests the thin extraction missed:

```
browser_network_requests { resourceTypes: ["font", "image"] }
```

Download any fonts / images that weren't captured in Step 2 and update
`pack/fontfaces.css` / `pack/assets/` accordingly.

### 2d — Capture a fresh reference screenshot

If `pack/reference.png` was incomplete (e.g. the page hadn't fully loaded when
it was captured), take a clean full-page screenshot now:

```
browser_navigate  { url: "<client url>" }
browser_take_screenshot { fullPage: true, filename: "pack/reference.png" }
```

After Rung 2 patches, re-run the QA gate. If it passes, skip Rung 3.

---

## Rung 3 — Manual correction (human-in-the-loop)

When programmatic inspection still can't pin down the right values, the engineer
hand-edits the specific offending lines in `pack/shell.html` (or the underlying
`pack/tokens.css` / `pack/components.css` before re-assembling).

Common targets:

| Symptom | Fix |
|---|---|
| Wrong `--color-primary` | Replace the one `--color-primary:` line in `:root{}` with the hex seen in the reference screenshot. |
| Wrong primary-button color | Adjust the `background:` in the `.btn--primary {}` rule. |
| Missing or wrong font | Add / correct the `--font-body:` / `--font-heading:` line. |
| Chrome banding wrong | Re-run the chrome reconstruction prompt (Step 4) with a tighter crop of the offending region from `reference.png`. |

After manual edits, re-run the QA gate. If it still fails, start the ladder from
Rung 1 again with different flags (e.g. `--crawl N` on a multi-page site) or
escalate to a full Rung-2 computed-style sweep.

---

## Optional add-ons

These flags can be appended to any dembrandt run and the results merged into the
same pack. They are opt-in — the happy-path pipeline does not require them.

### `--dark-mode` — capture dark-palette variant

```bash
npx dembrandt <url> --dark-mode --json-only > pack/raw-dark.json 2> pack/stderr-dark.log
```

Merge the dark `colors.palette` and any dark-variant component states from
`raw-dark.json` into the main `pack/tokens.css` as a
`@media (prefers-color-scheme: dark) { :root { … } }` block. The assembled shell
then adapts to the viewer's OS dark-mode preference.

### `--mobile` — capture mobile-viewport variant

```bash
npx dembrandt <url> --mobile --json-only > pack/raw-mobile.json 2> pack/stderr-mobile.log
```

Merge any mobile-specific token overrides (spacing / type scale / component
layout changes) into the shell as a `@media (max-width: 768px) { :root { … } }`
block. Useful when the mobile breakpoint has a substantially different design.

### `--dtcg` — strict W3C Design Token Community Group export

```bash
npx dembrandt <url> --dtcg --json-only > pack/raw-dtcg.json
```

Produces a strict W3C DTCG `$value` / `$type` token tree for downstream tooling
(Style Dictionary, Token Studio, etc.). Not needed for the shell workflow but
useful if a strict token export is ever required.
