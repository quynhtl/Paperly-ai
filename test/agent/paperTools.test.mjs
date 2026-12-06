// One rule about the look-up tools' HTTP, asserted against the source.
//
// paperTools.ts needs a Zotero global to import, so this reads the file rather
// than calling it. That is enough for the thing worth protecting: whether the
// request is allowed to retry on its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SOURCE = readFileSync(new URL("../../src/modules/agent/paperTools.ts", import.meta.url), "utf8");

test("the look-up GET refuses Zotero's own retry, which is an hour long", () => {
  // Zotero.HTTP.request retries a throwing status by itself -- 2.5 s, 5, 10,
  // 20, 40, 60, 120, 240, 300 -- for up to an hour. Inside an MCP tool that is
  // not a retry, it is a hang: a real research flow sat on Semantic Scholar's
  // 429 until it had stalled, with nothing on screen to say why. The tool has
  // to come back with the rate limit and let the model carry on.
  const httpGet = /async function httpGet\([\s\S]*?\n}/.exec(SOURCE);
  assert.ok(httpGet, "httpGet is where every look-up request goes");
  assert.match(httpGet[0], /errorDelayMax:\s*0/, "a rate limit has to come back as an answer");
  assert.match(httpGet[0], /timeout:\s*\d+/, "and one request still needs a timeout of its own");
});
