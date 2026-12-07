// A spring, for things that open and close.
//
// A folder that snaps open tells you nothing about where its contents came
// from; one that eases open on a timing curve tells you a designer picked
// 240ms. A spring tells you the panel has weight: it starts fast, settles, and
// if you close it half way through it carries its own speed into the other
// direction instead of jumping back to the start. That last part is why this
// is an integrator and not a CSS transition -- the velocity is state, and an
// interrupted animation keeps it.
//
// Pure, and framework-free: one step of the integration, given where the thing
// is and where it is going. `useFolderSpring` in the view drives it off
// `requestAnimationFrame`.

export interface SpringState {
  /** Where it is now: 0 closed, 1 open, and every value between while it moves. */
  value: number;
  /** How fast it is going, per second. Carried across a change of target. */
  velocity: number;
}

export interface SpringTuning {
  stiffness: number;
  damping: number;
}

/**
 * Firm and barely overshooting: a folder is chrome, not a toy.
 *
 * `damping` is just below critical for this stiffness (2 * sqrt(stiffness) is
 * ~34.6), so it arrives with the faintest settle rather than a bounce.
 */
export const FOLDER_SPRING: SpringTuning = { stiffness: 300, damping: 32 };

/** The point past which a difference is not worth another frame. */
const EPSILON = 0.001;

/** The integration's own step. Smaller than a frame, and fixed. */
const SLICE = 1 / 120;
/** The most real time one call may carry, however long the frame took. */
const MOST = 1 / 15;

/**
 * One frame, by semi-implicit Euler over fixed slices.
 *
 * Fixed slices rather than one step of `seconds`, for two reasons. A window
 * behind another hands back a first frame worth hundreds of milliseconds, and
 * this spring integrated in one such step lands at 1.33 -- a folder thrown
 * open past its own height before it settles back. And a 144Hz screen would
 * otherwise damp differently from a 60Hz one, which is a spring whose weight
 * depends on the monitor.
 *
 * The total is clamped as well: time a hidden window did not draw is time the
 * user did not watch, and replaying it is worse than dropping it.
 */
export function stepSpring(
  state: SpringState,
  target: number,
  seconds: number,
  tuning: SpringTuning = FOLDER_SPRING,
): SpringState {
  let left = Math.min(Math.max(seconds, 0), MOST);
  if (!left) {
    return state;
  }
  let now = state;
  while (left > 0) {
    const dt = Math.min(SLICE, left);
    const force = -tuning.stiffness * (now.value - target) - tuning.damping * now.velocity;
    const velocity = now.velocity + force * dt;
    now = { value: now.value + velocity * dt, velocity };
    left -= dt;
  }
  return now;
}

/** True once it has arrived and stopped, so the loop can let the frame go. */
export function atRest(state: SpringState, target: number): boolean {
  return Math.abs(state.value - target) < EPSILON && Math.abs(state.velocity) < EPSILON;
}

/** Snapped exactly onto the target, for when motion is switched off. */
export function settled(target: number): SpringState {
  return { value: target, velocity: 0 };
}
