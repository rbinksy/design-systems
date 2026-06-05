import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { generateTokensCss, generateComponentsCss } from "../generate-css.mjs";
import { assembleShell } from "../assemble-shell.mjs";
import {
  slugFor,
  checkSizeBudget,
  assertShellSelfSufficient,
  renderHowToUse,
  packageClient,
  SIZE_TARGET,
  SIZE_CEILING,
} from "../package-client.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "..", "fixtures");

const halfords = JSON.parse(
  readFileSync(join(FIXTURES, "halfords.raw.json"), "utf8"),
);

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "pkg-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildHalfordsShell(extra = {}) {
  return assembleShell({
    clientName: "Halfords",
    tokensCss: generateTokensCss(halfords),
    componentsCss: generateComponentsCss(halfords),
    ...extra,
  });
}

// ---------------------------------------------------------------------------
// slugFor — registrable domain, lowercased, dots -> hyphens
// ---------------------------------------------------------------------------

test("slugFor derives the registrable domain from the Halfords URL", () => {
  assert.equal(
    slugFor("https://www.halfords.com/cycling/bike-parts/bike-tyres/"),
    "halfords",
  );
});

test("slugFor strips www and the public suffix", () => {
  assert.equal(slugFor("https://www.example.com"), "example");
  assert.equal(slugFor("https://example.com/path?q=1"), "example");
  assert.equal(slugFor("https://shop.example.co.uk"), "example");
});

test("slugFor lowercases and hyphenates multi-word brands", () => {
  assert.equal(slugFor("https://www.Acme-Corp.com"), "acme-corp");
});

test("slugFor tolerates a bare hostname without a scheme", () => {
  assert.equal(slugFor("halfords.com"), "halfords");
});

// ---------------------------------------------------------------------------
// checkSizeBudget — flags over target / over ceiling
// ---------------------------------------------------------------------------

test("checkSizeBudget is ok under the target", () => {
  const b = checkSizeBudget(500_000);
  assert.equal(b.ok, true);
  assert.equal(b.overTarget, false);
  assert.equal(b.overCeiling, false);
  assert.equal(b.target, SIZE_TARGET);
  assert.equal(b.ceiling, SIZE_CEILING);
});

test("checkSizeBudget flags over the ~2MB target but under the ceiling", () => {
  const b = checkSizeBudget(SIZE_TARGET + 1);
  assert.equal(b.ok, false);
  assert.equal(b.overTarget, true);
  assert.equal(b.overCeiling, false);
});

test("checkSizeBudget flags over the ~5MB ceiling", () => {
  const b = checkSizeBudget(SIZE_CEILING + 1);
  assert.equal(b.overTarget, true);
  assert.equal(b.overCeiling, true);
});

// ---------------------------------------------------------------------------
// assertShellSelfSufficient
// ---------------------------------------------------------------------------

test("assertShellSelfSufficient passes for an assembled shell", () => {
  const { ok, problems } = assertShellSelfSufficient(buildHalfordsShell());
  assert.equal(ok, true, problems.join("; "));
});

test("assertShellSelfSufficient fails when the shell links out to tokens.css", () => {
  const bad =
    '<!DOCTYPE html><html><head><link rel="stylesheet" href="pack/tokens.css">' +
    '</head><body><header class="site-header"></header>' +
    '<div id="prototype-slot"></div><footer class="site-footer"></footer></body></html>';
  const { ok, problems } = assertShellSelfSufficient(bad);
  assert.equal(ok, false);
  assert.ok(problems.some((p) => /tokens\.css\/components\.css/.test(p)));
});

// ---------------------------------------------------------------------------
// renderHowToUse
// ---------------------------------------------------------------------------

test("renderHowToUse substitutes the client name and carries the slot contract", () => {
  const md = renderHowToUse("Halfords");
  assert.match(md, /Halfords/);
  assert.ok(!md.includes("{{CLIENT_NAME}}"), "no unreplaced template token");
  assert.match(md, /#prototype-slot/);
  assert.match(md, /Internal demo only/i);
  assert.match(md, /custom instructions/i);
});

// ---------------------------------------------------------------------------
// packageClient — writes the full clients/<slug>/ tree
// ---------------------------------------------------------------------------

function seedPack(dir, { shell, withAssets = true, withImage = true } = {}) {
  writeFileSync(join(dir, "raw.json"), JSON.stringify(halfords));
  writeFileSync(join(dir, "tokens.css"), generateTokensCss(halfords));
  writeFileSync(join(dir, "components.css"), generateComponentsCss(halfords));
  writeFileSync(join(dir, "shell.html"), shell ?? buildHalfordsShell());
  if (withImage) writeFileSync(join(dir, "reference.png"), Buffer.from([0x89, 0x50]));
  if (withAssets) {
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "assets", "logo.svg"), "<svg></svg>");
    writeFileSync(join(dir, "assets", "favicon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  }
}

test("packageClient writes every required file into clients/<slug>/", () => {
  withTempDir((root) => {
    withTempDir((pack) => {
      seedPack(pack);
      const result = packageClient({
        packDir: pack,
        clientName: "Halfords",
        clientsRoot: root,
      });

      assert.equal(result.slug, "halfords");
      const dir = join(root, "halfords");
      for (const rel of [
        "shell.html",
        "reference.png",
        "HOW-TO-USE.md",
        "pack/tokens.css",
        "pack/components.css",
        "pack/raw.json",
        "pack/assets/logo.svg",
        "pack/assets/favicon.png",
      ]) {
        assert.ok(existsSync(join(dir, rel)), `missing ${rel}`);
      }
    });
  });
});

test("packageClient derives the slug from raw.json url when none is passed", () => {
  withTempDir((root) => {
    withTempDir((pack) => {
      seedPack(pack);
      const result = packageClient({ packDir: pack, clientsRoot: root });
      assert.equal(result.slug, "halfords"); // raw.url is the Halfords URL
    });
  });
});

test("packaged shell inlines (does not link) tokens/components and keeps an empty slot", () => {
  withTempDir((root) => {
    withTempDir((pack) => {
      seedPack(pack);
      const { clientDir } = packageClient({
        packDir: pack,
        clientName: "Halfords",
        clientsRoot: root,
      });
      const shell = readFileSync(join(clientDir, "shell.html"), "utf8");
      assert.match(shell, /<style/);
      assert.match(shell, /--color-primary:\s*#ed1c24;/);
      assert.match(shell, /\.btn--/);
      assert.match(shell, /<div id="prototype-slot"><\/div>/);
      assert.match(shell, /class="site-header"/);
      assert.match(shell, /class="site-footer"/);
      assert.ok(
        !/<link[^>]+(tokens|components)\.css/.test(shell),
        "shell must not link out to the generated CSS",
      );
    });
  });
});

test("packageClient reports the shell size within the budget", () => {
  withTempDir((root) => {
    withTempDir((pack) => {
      seedPack(pack);
      const { shellBytes, budget } = packageClient({
        packDir: pack,
        clientName: "Halfords",
        clientsRoot: root,
      });
      assert.ok(shellBytes > 0);
      assert.equal(budget.overCeiling, false);
      // The fixture-driven Halfords shell is comfortably under the 2 MB target.
      assert.equal(budget.ok, true);
    });
  });
});

test("packageClient refuses a shell that is not self-sufficient", () => {
  withTempDir((root) => {
    withTempDir((pack) => {
      const bad =
        '<!DOCTYPE html><html><head><link rel="stylesheet" href="tokens.css">' +
        "</head><body></body></html>";
      seedPack(pack, { shell: bad });
      assert.throws(
        () => packageClient({ packDir: pack, clientName: "Halfords", clientsRoot: root }),
        /not self-sufficient/,
      );
    });
  });
});

test("packageClient refuses a shell over the size ceiling", () => {
  withTempDir((root) => {
    withTempDir((pack) => {
      // A self-sufficient shell padded past the 5 MB ceiling with an inline comment.
      const padded = buildHalfordsShell().replace(
        "</style>",
        "/*" + "x".repeat(SIZE_CEILING + 1) + "*/</style>",
      );
      seedPack(pack, { shell: padded });
      assert.throws(
        () => packageClient({ packDir: pack, clientName: "Halfords", clientsRoot: root }),
        /ceiling/,
      );
    });
  });
});
