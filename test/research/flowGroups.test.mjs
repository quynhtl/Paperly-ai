// The rail's four groups against the nine flows they are drawn from.
//
// The rail stopped being a flat list of nine so that it would read as an order
// -- a paper is found, then read, then thought about. The cost of that is a
// second list which can fall out of step with the first, and a flow missing
// from FLOW_GROUPS is a flow with no way to reach it in the window at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FLOW_GROUPS, FLOW_IDS } from "../../src/modules/research/types.ts";

const grouped = FLOW_GROUPS.flatMap((group) => group.flows);

test("every flow is in exactly one group", () => {
  assert.deepEqual([...grouped].sort(), [...FLOW_IDS].sort());
  assert.equal(new Set(grouped).size, grouped.length, "a flow listed twice would draw twice");
});

test("the groups keep the flows in the order a project goes through them", () => {
  // FLOW_IDS is already in that order, and the rail must not quietly reorder
  // it: "Read papers" above "Daily digest" would be telling the user to read
  // papers nothing has found yet.
  assert.deepEqual(grouped, FLOW_IDS);
});

test("no group is empty, because an empty group draws a heading over nothing", () => {
  for (const group of FLOW_GROUPS) {
    assert.ok(group.flows.length, group.id);
  }
});
