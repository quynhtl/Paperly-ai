// Where an approval request goes. Every case, because the wrong answer here is
// an agent acting on the user's library without being asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gateRoute } from "../../src/modules/research/gateRoute.ts";

const flow = (patch = {}) => ({ turnId: "t1", stopRequested: false, unattended: false, ...patch });

test("a watched run is asked", () => {
  assert.equal(gateRoute(flow(), "t1"), "ask");
});

test("an unattended run is never asked, it is queued", () => {
  assert.equal(gateRoute(flow({ unattended: true }), "t1"), "queue");
});

test("no flow at all queues, so a finished run's request is still kept", () => {
  assert.equal(gateRoute(null, "t1"), "queue");
});

test("a request from another turn is refused, not queued under this one", () => {
  assert.equal(gateRoute(flow(), "t9"), "no_turn");
  assert.equal(gateRoute(flow({ unattended: true }), "t9"), "no_turn");
});

test("a run being stopped answers nothing and keeps nothing", () => {
  assert.equal(gateRoute(flow({ stopRequested: true }), "t1"), "no_turn");
  assert.equal(gateRoute(flow({ stopRequested: true, unattended: true }), "t1"), "no_turn");
});

test("no combination of flags makes an unattended run ask", () => {
  for (const stopRequested of [true, false]) {
    for (const turnId of ["t1", "t9"]) {
      const route = gateRoute(flow({ unattended: true, stopRequested }), turnId);
      assert.notEqual(route, "ask");
    }
  }
});
