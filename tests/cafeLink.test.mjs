// The owner login (/owner) turns whatever the owner types into their café's slug.

import test from "node:test";
import assert from "node:assert/strict";
import { slugFromLink } from "../src/lib/cafeLink.js";

test("a bare slug is accepted, tidied to lowercase", () => {
  assert.equal(slugFromLink("chai-kona"), "chai-kona");
  assert.equal(slugFromLink("  Chai-Kona/ "), "chai-kona");
});

test("the slug is taken from any pasted café link", () => {
  assert.equal(slugFromLink("https://cornerqr.in/c/chai-kona"), "chai-kona");
  assert.equal(slugFromLink("cornerqr.in/c/chai-kona/"), "chai-kona");
  assert.equal(slugFromLink("https://cornerqr.in/c/chai-kona/menu"), "chai-kona");
  assert.equal(slugFromLink("https://cornerqr.in/c/chai-kona/t/4?x=1"), "chai-kona");
  assert.equal(slugFromLink("https://cornerqr.in/c/chai-kona/owner#top"), "chai-kona");
});

test("anything that is not a valid slug gives null", () => {
  for (const input of ["", "   ", null, undefined, "cornerqr.in", "https://cornerqr.in/", "chai kona", "café", "../etc", "a".repeat(61), "https://cornerqr.in/c/"]) {
    assert.equal(slugFromLink(input), null, String(input));
  }
});
