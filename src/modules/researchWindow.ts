// Opening and closing the Research Studio window, and the two entries that get
// you there: a toolbar button and a menu item.
//
// The whole of the multi-agent surface lives behind this: a separate window,
// opened with openDialog the way the bot's character editor is
// (botCharacterEditor.ts), resizable and large. Nothing is added to the
// Paperly AI column, the Conversation view or the item pane -- the running
// layout is left exactly as it is (ADR-0007, docs/RESEARCH-STUDIO.md).

import React from "react";

import { config } from "../../package.json";
import { bindReactDomGlobals } from "../utils/reactGlobals";
import { isChineseLocale } from "../utils/locale";
import { getSidebarTheme, isDarkTheme } from "../ui/theme";
import { ResearchStudio } from "../ui/research/ResearchStudio";
import {
  loadResearchState,
  refreshResearchCli,
  unwatchLibrary,
  watchLibrary,
} from "./research/researchService";

const STUDIO_URL = `chrome://${config.addonRef}/content/researchStudio.xhtml`;
const MENU_ITEM_ID = "zotero-webai-research-menuitem";
const TOOLBAR_BUTTON_ID = "zotero-webai-research-toolbarbutton";
const ROOT_ID = "paperly-research-root";
const STYLESHEET_LINK_ID = "zotero-webai-research-stylesheet";

interface StudioState {
  window: Window;
  root: { render(node: React.ReactNode): void; unmount(): void } | null;
}

/** One studio window per application; a second request focuses the first. */
let state: StudioState | null = null;
let reactDomClientPromise: Promise<typeof import("react-dom/client")> | null = null;

function getReactDomClient(win: Window) {
  if (!reactDomClientPromise) {
    bindReactDomGlobals(win);
    reactDomClientPromise = import("react-dom/client");
  }
  return reactDomClientPromise;
}

/**
 * The window is a dialog of its own, so the plugin's stylesheet is not in it;
 * `.paperly-research` lives in the same file as every other Paperly rule, and
 * this is the <link> that brings it in.
 */
function loadStylesheet(win: Window): void {
  const doc = win.document;
  if (doc.getElementById(STYLESHEET_LINK_ID)) {
    return;
  }
  const link = doc.createElementNS("http://www.w3.org/1999/xhtml", "link") as HTMLLinkElement;
  link.id = STYLESHEET_LINK_ID;
  link.rel = "stylesheet";
  link.href = `chrome://${config.addonRef}/content/styles.css`;
  (doc.documentElement || doc.body)?.appendChild(link);
}

/** Opens the studio, or focuses the one already open. */
export function openResearchStudio(opener: Window): void {
  if (state && !state.window.closed) {
    state.window.focus();
    return;
  }
  // Modeless and resizable: a flow runs for minutes, and the user keeps
  // working in the library while it does.
  opener.openDialog(STUDIO_URL, "", "chrome,centerscreen,resizable=yes,dialog=no,all", {});
}

/** Called back from the window's own onload, through hooks.onResearchEvent. */
export function registerResearchStudioWindow(win: Window): void {
  loadStylesheet(win);
  const mount = win.document.getElementById(ROOT_ID);
  if (!mount) {
    Zotero.debug("Paperly Research Studio: the window has no root to render into");
    return;
  }
  state = { window: win, root: null };
  const current = state;
  void (async () => {
    try {
      const { createRoot } = await getReactDomClient(win);
      if (current.window.closed) {
        return;
      }
      const root = createRoot(mount);
      current.root = root;
      // createElement, not a direct call: a called function component runs
      // its hooks outside any render and React throws.
      root.render(
        React.createElement(ResearchStudio, {
          theme: getSidebarTheme(win),
          isDark: isDarkTheme(win),
          isZh: isChineseLocale(),
          onClose: () => current.window.close(),
        }),
      );
      refreshResearchCli();
      // While the window is open, a paper taken out of the project's
      // collection has to lose its marker without waiting for a reopen.
      watchLibrary();
      void loadResearchState();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  })();
}

/** Called back from the window's own onunload. */
export function unregisterResearchStudioWindow(win: Window): void {
  if (!state || state.window !== win) {
    return;
  }
  unwatchLibrary();
  try {
    state.root?.unmount();
  } catch (error) {
    Zotero.logError(error as Error);
  }
  state = null;
}

/** Closes the studio, if it is open. Used on window unload and on shutdown. */
export function closeResearchStudio(): void {
  const open = state;
  if (!open) {
    return;
  }
  unwatchLibrary();
  try {
    open.root?.unmount();
  } catch {
    // The window may already be tearing down.
  }
  state = null;
  if (!open.window.closed) {
    open.window.close();
  }
}

export function registerResearchMenu(win: Window): void {
  const doc = win.document;
  if (doc.getElementById(MENU_ITEM_ID)) {
    return;
  }
  const popup = doc.getElementById("menu_viewPopup");
  if (!popup) {
    return;
  }
  const makeXUL = (tag: string) =>
    (doc as Document & { createXULElement?: (t: string) => Element }).createXULElement?.(tag) ??
    doc.createElement(tag);

  const item = makeXUL("menuitem") as HTMLElement;
  item.id = MENU_ITEM_ID;
  item.setAttribute("label", "Paperly Research Studio");
  item.addEventListener("command", () => {
    openResearchStudio(win);
  });
  popup.appendChild(item);
}

export function removeResearchMenu(win: Window): void {
  win.document.getElementById(MENU_ITEM_ID)?.remove();
}

/**
 * The button in the collections toolbar, beside the marketplace one.
 *
 * The menu item on its own was not enough: View holds seventeen entries and
 * the three Paperly ones sit at the bottom of it, so the studio was there and
 * nobody found it. This goes next to `zotero-tb-extensions`, which is the
 * other app-level Paperly surface and already lives in that toolbar, rather
 * than into the item pane's toolbar where it would compete with the buttons
 * that act on the selected item.
 *
 * Nothing in the running layout moves: one button is appended, and ADR-0007
 * still holds -- the AI column, the Conversation view and the item pane are
 * untouched.
 */
export function registerResearchToolbarButton(win: Window): void {
  const doc = win.document;
  if (doc.getElementById(TOOLBAR_BUTTON_ID)) {
    return;
  }
  const toolbar = doc.getElementById("zotero-collections-toolbar");
  if (!toolbar) {
    return;
  }
  const makeXUL = (tag: string) =>
    (doc as Document & { createXULElement?: (t: string) => Element }).createXULElement?.(tag) ??
    doc.createElement(tag);

  const button = makeXUL("toolbarbutton") as HTMLElement;
  button.id = TOOLBAR_BUTTON_ID;
  button.className = "zotero-tb-button";
  button.setAttribute("tabindex", "-1");
  button.setAttribute(
    "tooltiptext",
    isChineseLocale() ? "Paperly 研究工作室" : "Paperly Research Studio",
  );
  button.addEventListener("command", () => {
    openResearchStudio(win);
  });

  // After the marketplace button when it is there, and before the spacer that
  // pushes the search box to the far end either way.
  const after = doc.getElementById("zotero-tb-extensions");
  if (after && after.parentElement === toolbar) {
    after.after(button);
  } else {
    toolbar.firstElementChild?.after(button);
  }
}

export function removeResearchToolbarButton(win: Window): void {
  win.document.getElementById(TOOLBAR_BUTTON_ID)?.remove();
}
