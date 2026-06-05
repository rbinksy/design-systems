# {{CLIENT_NAME}} — Prototype Shell

This folder is a **client-styled starter shell**: a single self-contained
`shell.html` carrying {{CLIENT_NAME}}'s real brand chrome (header / nav /
footer), design tokens, and component styles, wrapping one empty editable region
— `#prototype-slot`. Build a feature into that slot and it renders **in-brand and
in-context**, as if it lived on {{CLIENT_NAME}}'s own site.

> **Internal demo only.** The shell uses {{CLIENT_NAME}}'s real brand assets for
> internal prototyping and stakeholder demos — **not** for public or production
> use, and not to be redistributed outside the team.

## What's in this folder

| File | What it is |
|---|---|
| `shell.html` | The deliverable — open or upload this. Self-sufficient on its own. |
| `reference.png` | Full-page screenshot of the real site (QA baseline + Project knowledge). |
| `HOW-TO-USE.md` | This file. |
| `pack/` | Regeneration sources: `tokens.css`, `components.css`, `raw.json`, and downloaded `assets/`. **Not required to use the shell** — keep for audit / regeneration / the offline-imagery escalation. |

## How to use it (product & design — Phase 2)

1. Open `shell.html` in **browser chat** (upload it into a Claude Project, or as
   a bare file attachment in any chat — it works either way).
2. Prompt Claude to **build a feature into the slot**, e.g.:
   > "Build a tyre finder into `#prototype-slot`."
3. The feature renders styled with {{CLIENT_NAME}}'s brand, inside their chrome.

### The rules (also baked into the shell as an HTML comment)

- **Build the new feature INTO `<div id="prototype-slot">…</div>` ONLY.**
- **Do NOT edit** the header, footer, tokens, or component CSS — they **are** the
  client's brand.
- **Style new UI** with the existing component classes (`.btn--primary`,
  `.input`, `.card`, …) and design tokens (`var(--color-primary)`,
  `var(--space-4)`, `var(--radius-2)`, …) — never hard-coded values.
- Keep the feature inside `.page-container` so it sits in-context within the
  chrome.

### A note on imagery

Representative imagery in the chrome is **referenced by its original CDN URL**
(not embedded), so it may not render fully offline. That's intentional — those
images are placeholders for context; replace them with your feature's own
content. The brand itself (tokens, components, fonts, logo, favicon) is fully
embedded and always renders.

---

## Per-client Claude Project setup (one-time, by whoever creates the Project)

Populated by a **human upload** — Projects are not created programmatically.

- **Project name:** `Client Prototypes — {{CLIENT_NAME}}`
- **Project knowledge (upload):** `shell.html`, `reference.png`, `HOW-TO-USE.md`.
  (Optionally `pack/tokens.css` / `pack/components.css` for reference — the shell
  already inlines them.)
- **Project custom instructions** (paste verbatim):

  > You are prototyping inside {{CLIENT_NAME}}'s starter shell. Always build the
  > requested feature into `#prototype-slot`. Never edit the header, footer,
  > tokens, or component CSS — they are the client's brand. Style every new
  > element using the existing component classes (`.btn--primary`, `.input`,
  > `.card`, …) and design tokens (`var(--color-primary)`, `var(--space-4)`, …),
  > never hard-coded values. Keep the feature inside `.page-container`. This is
  > for internal demos only.

Because `shell.html` is fully self-contained, it also works as a **plain upload
into any chat** when Projects aren't available — the workflow never depends on
Projects.
