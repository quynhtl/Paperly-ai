// Clicking a chip when the box already holds half an answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isVenueName,
  splitVenueText,
  venueYearChoices,
  withVenueName,
  withVenueYear,
} from "../../src/modules/research/venuePick.ts";

test("the box splits into the two halves a sweep needs", () => {
  assert.deepEqual(splitVenueText("ICML 2026"), { name: "ICML", year: "2026" });
  assert.deepEqual(splitVenueText("2026 ICML"), { name: "ICML", year: "2026" });
  assert.deepEqual(splitVenueText("  neurips   2026 "), { name: "neurips", year: "2026" });
  assert.deepEqual(splitVenueText("ICML"), { name: "ICML", year: "" });
  assert.deepEqual(splitVenueText("2026"), { name: "", year: "2026" });
  assert.deepEqual(splitVenueText(""), { name: "", year: "" });
  // 1999 is not a year this reads, exactly as resolveVenue does not read it.
  assert.deepEqual(splitVenueText("ICML 1999"), { name: "ICML 1999", year: "" });
});

test("clicking a conference keeps the year that is already there", () => {
  assert.equal(withVenueName("ICML 2026", "NeurIPS"), "NeurIPS 2026");
  assert.equal(withVenueName("2026", "ACL"), "ACL 2026");
  // Nothing to keep: the text ends where the year goes.
  assert.equal(withVenueName("", "ICML"), "ICML ");
  assert.equal(withVenueName("ICML", "UAI"), "UAI ");
  // Clicking the same chip twice changes nothing.
  assert.equal(withVenueName(withVenueName("ICML 2026", "ICML"), "ICML"), "ICML 2026");
});

test("clicking a year keeps the conference", () => {
  assert.equal(withVenueYear("ICML 2026", 2025), "ICML 2025");
  assert.equal(withVenueYear("ICML ", 2026), "ICML 2026");
  assert.equal(withVenueYear("", 2026), "2026");
  // Two clicks from an empty box, in either order, reach the same text.
  assert.equal(withVenueYear(withVenueName("", "UAI"), 2026), "UAI 2026");
  assert.equal(withVenueName(withVenueYear("", 2026), "UAI"), "UAI 2026");
});

test("a chip reads as chosen however the name was typed", () => {
  assert.ok(isVenueName("neurips 2026", "NeurIPS"));
  assert.ok(isVenueName("NeurIPS", "NeurIPS"));
  assert.ok(!isVenueName("2026", "NeurIPS"));
  assert.ok(!isVenueName("", "NeurIPS"));
  assert.ok(!isVenueName("ICML 2026", "ICLR"));
});

test("the years offered are this one and the two before it", () => {
  assert.deepEqual(venueYearChoices(Date.parse("2027-01-01T00:00:00Z")), [2027, 2026, 2025]);
  assert.deepEqual(venueYearChoices(Date.parse("2026-11-30T23:00:00Z")), [2026, 2025, 2024]);
});
