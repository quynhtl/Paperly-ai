// The spring a folder opens on.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FOLDER_SPRING,
  atRest,
  settled,
  stepSpring,
} from "../../src/modules/research/spring.ts";

const FRAME = 1 / 60;

/** Runs the spring until it stops, or gives up. Returns every value it passed. */
function run(state, target, limit = 600) {
  const seen = [state.value];
  let now = state;
  for (let frame = 0; frame < limit; frame += 1) {
    now = stepSpring(now, target, FRAME);
    seen.push(now.value);
    if (atRest(now, target)) {
      return { state: now, seen, frames: frame + 1 };
    }
  }
  return { state: now, seen, frames: limit };
}

test("it arrives, and then it stops", () => {
  const { state, frames } = run({ value: 0, velocity: 0 }, 1);
  assert.ok(atRest(state, 1), `did not settle: ${state.value}`);
  // Fast enough to feel like a response, slow enough to be seen.
  assert.ok(frames > 6, `too fast: ${frames} frames`);
  assert.ok(frames < 60, `too slow: ${frames} frames`);
});

test("it does not fly past the target", () => {
  // Barely-underdamped: a folder may settle, it may not bounce.
  const { seen } = run({ value: 0, velocity: 0 }, 1);
  assert.ok(Math.max(...seen) < 1.03, `overshot to ${Math.max(...seen)}`);
});

test("closing is the same motion in reverse", () => {
  const { state } = run({ value: 1, velocity: 0 }, 0);
  assert.ok(atRest(state, 0));
  assert.ok(state.value < 0.001);
});

test("an interrupted opening keeps the speed it had", () => {
  // The point of integrating rather than transitioning: close a folder while
  // it is still opening and it carries its own motion into the new direction
  // instead of restarting from where a timing curve would.
  let state = { value: 0, velocity: 0 };
  for (let frame = 0; frame < 5; frame += 1) {
    state = stepSpring(state, 1, FRAME);
  }
  assert.ok(state.velocity > 0);
  const turned = stepSpring(state, 0, FRAME);
  // Still rising for this one frame, because the velocity is real.
  assert.ok(turned.value > state.value, "the momentum was thrown away");
  assert.ok(turned.velocity < state.velocity, "the target change did nothing");
  assert.ok(atRest(run(turned, 0).state, 0));
});

test("a frame that took half a second does not throw it across the screen", () => {
  // What a window hidden behind another hands back on its first frame.
  const state = stepSpring({ value: 0, velocity: 0 }, 1, 0.5);
  assert.ok(state.value <= 1, `jumped to ${state.value}`);
  assert.ok(state.value > 0);
});

test("no time passed, nothing moved", () => {
  const start = { value: 0.3, velocity: 2 };
  assert.deepEqual(stepSpring(start, 1, 0), start);
  assert.deepEqual(stepSpring(start, 1, -1), start);
});

test("at rest means arrived and still, not just close", () => {
  assert.ok(atRest({ value: 1, velocity: 0 }, 1));
  assert.ok(!atRest({ value: 1, velocity: 5 }, 1));
  assert.ok(!atRest({ value: 0.5, velocity: 0 }, 1));
});

test("settled is the target exactly, for when motion is off", () => {
  assert.deepEqual(settled(1), { value: 1, velocity: 0 });
  assert.ok(atRest(settled(0), 0));
});

test("the tuning is the one the folders use", () => {
  assert.equal(FOLDER_SPRING.stiffness, 300);
  // Just under critical (2 * sqrt(300) ~ 34.6), so it settles without a bounce.
  assert.ok(FOLDER_SPRING.damping < 2 * Math.sqrt(FOLDER_SPRING.stiffness));
});
