// The frame script that keeps target="_blank" links inside the Web AI frame,
// run against a stand-in for the frame's globals: addEventListener, content
// and the anchors a click's composedPath() reaches.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FRAME_LINK_SCRIPT } from "../../src/ui/frameLinkScript.ts";

function loadInto(frameGlobal = {}) {
  const listeners = [];
  const content = { location: { href: "https://claude.ai/new" } };
  const run = new Function("addEventListener", "content", FRAME_LINK_SCRIPT);
  const addEventListener = (type, fn, capture) => listeners.push({ type, fn, capture });
  run.call(frameGlobal, addEventListener, content);
  return { listeners, content, again: () => run.call(frameGlobal, addEventListener, content) };
}

function click(listener, options = {}) {
  const {
    target = "_blank",
    href = "https://arxiv.org/abs/2106.09685",
    button = 0,
    defaultPrevented = false,
    modifiers = {},
    pathBefore = [],
    top = { location: { href: "https://claude.ai/new" } },
  } = options;
  const anchor = {
    localName: "a",
    href,
    getAttribute: (name) => (name === "target" ? target : null),
    ownerDocument: { defaultView: top ? { top } : null },
  };
  let prevented = false;
  listener.fn({
    defaultPrevented,
    button,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
    composedPath: () => [...pathBefore, anchor, { localName: "body" }],
    preventDefault() {
      prevented = true;
    },
  });
  return { prevented, location: top ? top.location.href : null };
}

test("the script parses as the frame receives it", () => {
  assert.doesNotThrow(() => new Function(FRAME_LINK_SCRIPT));
  assert.match(FRAME_LINK_SCRIPT, /\^https\?:\\\/\\\//);
});

test("one capture-phase click listener per frame, however often it is loaded", () => {
  const frame = loadInto();
  frame.again();
  assert.equal(frame.listeners.length, 1);
  assert.equal(frame.listeners[0].type, "click");
  assert.equal(frame.listeners[0].capture, true);
});

test("a target=_blank link navigates the frame itself", () => {
  const [listener] = loadInto().listeners;
  const result = click(listener);
  assert.equal(result.prevented, true);
  assert.equal(result.location, "https://arxiv.org/abs/2106.09685");
});

test("an anchor inside a shadow root is found through composedPath", () => {
  const [listener] = loadInto().listeners;
  const result = click(listener, {
    pathBefore: [{ localName: "span" }, { localName: "svg" }],
  });
  assert.equal(result.prevented, true);
  assert.equal(result.location, "https://arxiv.org/abs/2106.09685");
});

test("without a window to navigate, it navigates the frame's content", () => {
  const frame = loadInto();
  const result = click(frame.listeners[0], { top: null });
  assert.equal(result.prevented, true);
  assert.equal(frame.content.location.href, "https://arxiv.org/abs/2106.09685");
});

test("links that stay in the same frame are left to the page", () => {
  const [listener] = loadInto().listeners;
  for (const target of ["", "_self", "_top", "_parent"]) {
    const result = click(listener, { target });
    assert.equal(result.prevented, false, `target="${target}"`);
    assert.equal(result.location, "https://claude.ai/new", `target="${target}"`);
  }
});

test("only http and https are taken over", () => {
  const [listener] = loadInto().listeners;
  for (const href of ["mailto:someone@example.org", "javascript:void(0)", "zotero://select"]) {
    const result = click(listener, { href });
    assert.equal(result.prevented, false, href);
    assert.equal(result.location, "https://claude.ai/new", href);
  }
});

test("modified clicks, other buttons and handled clicks pass through", () => {
  const [listener] = loadInto().listeners;
  const cases = [
    { modifiers: { metaKey: true } },
    { modifiers: { ctrlKey: true } },
    { modifiers: { shiftKey: true } },
    { modifiers: { altKey: true } },
    { button: 1 },
    { defaultPrevented: true },
  ];
  for (const options of cases) {
    const result = click(listener, options);
    assert.equal(result.prevented, false, JSON.stringify(options));
    assert.equal(result.location, "https://claude.ai/new", JSON.stringify(options));
  }
});
