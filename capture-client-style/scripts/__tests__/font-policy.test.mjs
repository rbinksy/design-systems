import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  classifyFont,
  substituteFor,
  commercialStack,
  fontPolicyFor,
  normalizeFamilyName,
} from "../font-policy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "..", "..", "fixtures");

const halfords = JSON.parse(
  readFileSync(join(FIXTURES, "halfords.raw.json"), "utf8"),
);

// ---------------------------------------------------------------------------

test("normalizeFamilyName strips extensions, weight suffixes, and CamelCase", () => {
  assert.equal(normalizeFamilyName("AktivGrotesk-Bold.woff2"), "aktiv grotesk");
  assert.equal(normalizeFamilyName("Inter_Regular"), "inter");
  assert.equal(normalizeFamilyName("Source Sans 3"), "source sans 3");
});

test("AktivGrotesk classifies commercial with no embed and an Inter-led stack", () => {
  const sources = halfords.typography.sources;
  // Sanity-check the fixture shape this test depends on.
  assert.deepEqual(sources.googleFonts, []);
  assert.ok(!sources.googleFonts.includes("AktivGrotesk"));

  const classification = classifyFont("AktivGrotesk", sources);
  assert.equal(classification, "commercial");

  const policy = fontPolicyFor("AktivGrotesk", sources);
  assert.equal(policy.classification, "commercial");
  assert.equal(policy.embed, false, "commercial fonts must not embed a binary");
  assert.equal(policy.substitute, "Inter");
  assert.match(policy.stack, /^"AktivGrotesk", "Inter", system-ui, sans-serif$/);
});

test("a Google family classifies as google and is embeddable", () => {
  const sources = { googleFonts: ["Roboto"], selfHostedFonts: [] };
  assert.equal(classifyFont("Roboto", sources), "google");

  const policy = fontPolicyFor("Roboto", sources);
  assert.equal(policy.embed, true);
  assert.equal(policy.substitute, null);
  assert.equal(policy.stack, null);
});

test("a self-hosted OFL/Apache family classifies as open and is embeddable", () => {
  // Self-hosted (not in googleFonts) but on the open-license allowlist.
  const sources = {
    googleFonts: [],
    selfHostedFonts: ["Inter-Regular.woff2", "Inter-Bold.woff2"],
  };
  assert.equal(classifyFont("Inter", sources), "open");

  const policy = fontPolicyFor("Inter", sources);
  assert.equal(policy.embed, true);
  assert.equal(policy.substitute, null);
});

test("an unknown self-hosted family is treated as commercial (no embed)", () => {
  const sources = {
    googleFonts: [],
    selfHostedFonts: ["ProprietarySans-Regular.woff2"],
  };
  assert.equal(classifyFont("ProprietarySans", sources), "commercial");
  assert.equal(fontPolicyFor("ProprietarySans", sources).embed, false);
});

test("substituteFor matches classification, not name", () => {
  assert.equal(substituteFor("AktivGrotesk", "neo-grotesque"), "Inter");
  assert.equal(substituteFor("SomeHumanist", "humanist"), "Source Sans 3");
  assert.equal(substituteFor("SomeGeometric", "geometric"), "Poppins");
  assert.equal(substituteFor("SomeSerif", "serif"), "Source Serif 4");
});

test("substituteFor infers a neo-grotesque substitute for AktivGrotesk by name", () => {
  // No explicit classification -> inferred from the family name.
  assert.equal(substituteFor("AktivGrotesk"), "Inter");
});

test("commercialStack quotes multi-word families and terminates with a generic", () => {
  const stack = commercialStack("Aktiv Grotesk", "neo-grotesque");
  assert.match(stack, /^"Aktiv Grotesk", "Inter", system-ui, sans-serif$/);
});

test("a missing family is commercial with no embed", () => {
  assert.equal(classifyFont(undefined, {}), "commercial");
  assert.equal(fontPolicyFor("", {}).embed, false);
});
