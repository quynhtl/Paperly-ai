// Where an approval request goes: to the window, to the queue, or nowhere.
//
// Pure, and separate from the gate itself, because this is the one decision in
// Research Studio where getting it wrong means an agent acts on the user's
// library without being asked. It is four booleans and three outcomes; it
// belongs somewhere every case can be written down.

export type GateRoute =
  /** Park it for the window to ask about later. Nothing happens now. */
  | "queue"
  /** The turn it belongs to is gone. Nothing happens, nothing is kept. */
  | "no_turn"
  /** Draw the card and wait for a click. */
  | "ask";

export interface GateFlow {
  /** The run this flow is, as the MCP tool call names it. */
  turnId: string;
  stopRequested: boolean;
  /** Started by the scheduler, with nobody watching. */
  unattended: boolean;
}

/**
 * `flow` is the flow that is running, or null when none is.
 *
 * The order matters. Identity is checked before anything else, so a request
 * from a turn that has been replaced is refused rather than queued under the
 * current flow's name; and `unattended` is checked before "ask", so a scheduled
 * run can never reach a card. There is deliberately no argument that turns an
 * unattended run into an asking one.
 */
export function gateRoute(flow: GateFlow | null, turnId: string): GateRoute {
  if (!flow) {
    return "queue";
  }
  if (flow.turnId !== turnId || flow.stopRequested) {
    return "no_turn";
  }
  if (flow.unattended) {
    return "queue";
  }
  return "ask";
}
