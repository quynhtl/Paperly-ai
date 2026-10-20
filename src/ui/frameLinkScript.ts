// The frame script that turns a `target="_blank"` click in the Web AI
// browser into an ordinary navigation of that frame (interceptFrameLinks in
// WebAIWorkspace.tsx loads it). It is written with String.raw so that what the
// page runs is exactly what is written here: in a plain template literal the
// regex's `\/\/` was cooked to `//`, which turned the rest of the line into a
// comment, and the script failed to parse from the day it was added.
export const FRAME_LINK_SCRIPT = String.raw`
    (function () {
      if (this.__zoteroWebAILinksHooked) {
        return;
      }
      this.__zoteroWebAILinksHooked = true;
      addEventListener(
        "click",
        function (event) {
          try {
            if (event.defaultPrevented || event.button !== 0) {
              return;
            }
            // Let the platform shortcuts through untouched.
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
              return;
            }
            // composedPath crosses shadow roots, which provider UIs use.
            var path =
              typeof event.composedPath === "function" ? event.composedPath() : [];
            var anchor = null;
            for (var i = 0; i < path.length; i++) {
              if (path[i] && path[i].localName === "a" && path[i].href) {
                anchor = path[i];
                break;
              }
            }
            if (!anchor) {
              return;
            }
            var target = String(anchor.getAttribute("target") || "").toLowerCase();
            if (
              !target ||
              target === "_self" ||
              target === "_top" ||
              target === "_parent"
            ) {
              return;
            }
            var href = String(anchor.href || "");
            if (!/^https?:\/\//i.test(href)) {
              return;
            }
            event.preventDefault();
            var view = anchor.ownerDocument && anchor.ownerDocument.defaultView;
            var top = view && view.top ? view.top : content;
            top.location.href = href;
          } catch (error) {
            // Never break a page over one link.
          }
        },
        true,
      );
    }).call(this);
  `;
