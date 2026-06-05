# QA Gate — "Looks Like Their Site" — Step 5

This is the templated procedure for the capture-client-style **Step 5**: the
multimodal "does it look like their site?" check that gates packaging. It is the
PRD's success bar. Comparison is **Claude's visual judgment** with both images
in context — no pixel-diff tool is required (though a crop overlay can sharpen a
specific mismatch).

## Procedure

1. **Render the assembled shell** via the Playwright MCP from the local file:

   ```
   browser_navigate { url: "file:///<abs-path>/pack/shell.html" }
   ```

2. **Capture a full-page screenshot** of the rendered shell:

   ```
   browser_take_screenshot { fullPage: true, filename: "pack/shell.png" }
   ```

3. **Compare `pack/shell.png` side-by-side against `pack/reference.png`.** Focus
   on, in priority order:
   - **Chrome** — header / nav / footer layout, banding (the dark/light bands),
     and proportion. This is the strongest "is it their site?" signal.
   - **Primary brand color** — the brand red/blue/etc. is present and dominant in
     the right places (e.g. Halfords' `#ed1c24`, not the extracted green).
   - **Type** — the correct face, or an acceptable classification-matched
     substitute (a commercial face renders its free stand-in).
   - **Component fidelity** — buttons, inputs, cards read like the real controls
     (shape, fill, radius, weight).
   - **Logo** — placed and sized per the metadata (e.g. the `300×62` wordmark),
     not a hamburger / search icon.
   - **Nav labels** — match the accessibility-snapshot labels, not lorem text.

## Pass / fail

- **Pass** = it reads **unmistakably as the client's site** at the
  chrome/token/component level (Option B fidelity — not a pixel-perfect clone).
  → Proceed to packaging ([Step 6](../SKILL.md)).
- **Fail** = enter the **fallback ladder** (Phase 4,
  [fallback-ladder.md](fallback-ladder.md)). Re-run the QA gate after each rung.
  `reference.png` is the guaranteed backstop — chrome reconstructs from the image
  even when CSS extraction was thin.

## Common, quickly-fixable mismatches

- **Wrong primary color** (the deterministic pick lost the green-vs-red trap) →
  override the one `--color-*` line by hand in `pack/tokens.css` and re-assemble.
- **A dark utility button mislabeled** → adjust the offending `.btn--*` rule.
- **Logo is the menu/search icon** → re-run the logo selector heuristic in
  [asset-capture.md §4](asset-capture.md) with a sharper candidate.
- **Chrome banding off** → re-prompt reconstruction with a tighter crop of the
  header/footer from `reference.png`.
