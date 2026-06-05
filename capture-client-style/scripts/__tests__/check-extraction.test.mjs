import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  checkExtraction,
  EXPECTED_TOP_LEVEL_KEYS,
} from "../check-extraction.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "..", "fixtures");

const halfordsRaw = readFileSync(join(FIXTURES, "halfords.raw.json"), "utf8");

function makePack(rawJson, { withReference = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ccs-pack-"));
  if (rawJson !== null) writeFileSync(join(dir, "raw.json"), rawJson);
  if (withReference) writeFileSync(join(dir, "reference.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  return dir;
}

test("the real Halfords fixture carries all 20 expected top-level keys", () => {
  const raw = JSON.parse(halfordsRaw);
  const missing = EXPECTED_TOP_LEVEL_KEYS.filter((k) => !(k in raw));
  assert.deepEqual(missing, []);
  assert.equal(EXPECTED_TOP_LEVEL_KEYS.length, 20);
});

test("checkExtraction passes for a complete pack (raw.json + reference.png)", () => {
  const dir = makePack(halfordsRaw, { withReference: true });
  try {
    const { ok, problems } = checkExtraction(dir);
    assert.equal(ok, true, problems.join("; "));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("checkExtraction fails when reference.png is missing", () => {
  const dir = makePack(halfordsRaw, { withReference: false });
  try {
    const { ok, problems } = checkExtraction(dir);
    assert.equal(ok, false);
    assert.ok(problems.some((p) => /reference\.png/.test(p)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("checkExtraction fails and lists missing keys for a sparse raw.json", () => {
  const sparse = JSON.stringify({ url: "https://x.test", colors: {} });
  const dir = makePack(sparse, { withReference: true });
  try {
    const { ok, problems } = checkExtraction(dir);
    assert.equal(ok, false);
    assert.ok(problems.some((p) => /missing top-level keys/.test(p)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("checkExtraction fails when raw.json is absent", () => {
  const dir = makePack(null, { withReference: true });
  try {
    const { ok, problems } = checkExtraction(dir);
    assert.equal(ok, false);
    assert.ok(problems.some((p) => /raw\.json/.test(p)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
