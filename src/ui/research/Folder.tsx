// A folder in All papers: a project, or a venue or a day inside one.
//
// Two things make this more than a `<details>`. It moves on a spring, so
// opening has weight and a folder closed half way through an opening carries
// its own speed into the other direction rather than jumping; and it does not
// render what it is hiding, because a project folder holds a hundred and
// twenty-five cards and four closed projects would otherwise cost five hundred
// of them in the document for nothing.
//
// The integration is in `spring.ts`, where a test can hold it still. What is
// here is the part that needs a document: measuring how tall the contents are,
// and a frame loop.

import React from "react";
import { FOLDER_SPRING, type SpringState, atRest, settled, stepSpring } from "../../modules/research/spring";

/**
 * How open the folder is, 0 to 1, and the plumbing to draw it.
 *
 * Height is animated from a height measured once when the motion starts, not
 * re-measured every frame: a forced layout per frame over a hundred cards is
 * the one way to make a spring feel worse than no animation at all. Once it
 * has arrived the height goes back to `auto`, so a card that grows inside an
 * open folder is not clipped by a number from a second ago.
 */
function useFolderSpring(open: boolean): {
  openness: number;
  moving: boolean;
  /** True while the contents must exist: open, or on their way in or out. */
  mounted: boolean;
  innerRef: React.MutableRefObject<HTMLDivElement | null>;
  style: React.CSSProperties;
} {
  const innerRef = React.useRef<HTMLDivElement | null>(null);
  const spring = React.useRef<SpringState>(settled(open ? 1 : 0));
  const height = React.useRef(0);
  const frame = React.useRef(0);
  const [openness, setOpenness] = React.useState(open ? 1 : 0);
  const [moving, setMoving] = React.useState(false);
  // Rendered while open and while closing, so the contents are there to be
  // measured on the way in and to be seen on the way out.
  const [mounted, setMounted] = React.useState(open);

  // Only a *change* starts the motion. Without this the first render of a
  // shut folder animates it from shut to shut, which costs nothing to look at
  // and everything to build: its contents are mounted for that frame, and a
  // tree of four projects mounts five hundred cards to throw them away again.
  const first = React.useRef(true);
  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (open) {
      setMounted(true);
    }
    setMoving(true);
  }, [open]);

  React.useEffect(() => {
    if (!moving) {
      return undefined;
    }
    const view = innerRef.current?.ownerDocument?.defaultView;
    if (!view) {
      return undefined;
    }
    // Someone who has asked their system for less motion gets none: the
    // folder is open or closed, with the same state either way.
    const still = view.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    height.current = innerRef.current?.offsetHeight ?? 0;
    const target = open ? 1 : 0;
    if (still) {
      spring.current = settled(target);
      setOpenness(target);
      setMoving(false);
      setMounted(open);
      return undefined;
    }
    // The first frame's timestamp is the clock: taking it from
    // `performance.now()` here instead would mix two time bases whenever the
    // view hands back something else, and the first step would carry whatever
    // the difference was.
    let last = 0;
    const tick = (now: number) => {
      const seconds = last ? (now - last) / 1000 : 0;
      last = now;
      spring.current = stepSpring(spring.current, target, seconds, FOLDER_SPRING);
      setOpenness(spring.current.value);
      if (atRest(spring.current, target)) {
        spring.current = settled(target);
        setOpenness(target);
        setMoving(false);
        setMounted(open);
        return;
      }
      frame.current = view.requestAnimationFrame(tick);
    };
    frame.current = view.requestAnimationFrame(tick);
    return () => view.cancelAnimationFrame(frame.current);
    // `moving` starting the loop is deliberate: a second toggle mid-flight
    // re-enters here with the velocity the spring already has.
  }, [moving, open]);

  const style: React.CSSProperties = moving
    ? {
        height: Math.max(0, Math.round(height.current * openness)),
        opacity: Math.max(0, Math.min(1, openness)),
        overflow: "hidden",
      }
    : { height: open ? undefined : 0, overflow: open ? undefined : "hidden" };

  return { openness, moving, mounted: mounted || moving, innerRef, style };
}

/** The disclosure triangle, turned by the same spring that moves the body. */
function Chevron({ openness }: { openness: number }) {
  return (
    <svg
      aria-hidden="true"
      className="pr-folder-chevron"
      height="10"
      style={{ transform: `rotate(${openness * 90}deg)` }}
      viewBox="0 0 10 10"
      width="10"
    >
      <path d="M3 1.5 L7.5 5 L3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

export interface FolderProps {
  /**
   * `project` is the outer folder; `venue` and `day` sit inside one and are
   * quieter. A venue is drawn like a day on purpose: they are siblings in one
   * list, and making one louder would read as a hierarchy that is not there.
   */
  tone: "project" | "venue" | "day";
  open: boolean;
  onToggle: () => void;
  name: React.ReactNode;
  /** The counts, right-aligned: what the folder holds without opening it. */
  meta: React.ReactNode;
  children: React.ReactNode;
}

export function Folder({ tone, open, onToggle, name, meta, children }: FolderProps) {
  const { openness, mounted, innerRef, style } = useFolderSpring(open);
  const classes = ["pr-folder", `pr-folder--${tone}`];
  if (open) {
    classes.push("pr-folder--open");
  }
  return (
    <li className={classes.join(" ")}>
      <button aria-expanded={open} className="pr-folder-head" onClick={onToggle} type="button">
        <Chevron openness={openness} />
        <span className="pr-folder-name">{name}</span>
        <span className="pr-folder-meta">{meta}</span>
      </button>
      <div className="pr-folder-body" style={style}>
        <div className="pr-folder-inner" ref={innerRef}>
          {mounted ? children : null}
        </div>
      </div>
    </li>
  );
}
