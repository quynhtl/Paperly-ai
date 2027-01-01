// The conferences a sweep can actually read, as chips above the box.
//
// Typing the venue was the whole input, and a name Paperly does not know is
// only found out once a flow has started and spent a minute fetching: "ICLR
// 2027" works, "iclr27" does not, and nothing in the window said which names
// exist. The chips are that list, and they come from the same registry
// `resolveVenue` reads, so a chip can never offer a name the sweep refuses.
//
// The venues that cannot be swept are here too, greyed, each carrying the
// measurement that rules it out. Leaving them out would be tidier and would
// answer none of "where is CVPR" -- the question that gets asked of a list
// that quietly omits the biggest vision conference there is.

import React from "react";
import { isVenueName, splitVenueText, venueYearChoices, withVenueName, withVenueYear } from "../../modules/research/venuePick";
import { venueChoices } from "../../modules/research/venueProgram";
import type { VenueChoice } from "../../modules/research/venueProgram";
import { researchStrings } from "./researchStrings";

export interface VenuePickerProps {
  /** What is in the box now. */
  value: string;
  disabled: boolean;
  isZh: boolean;
  onChange: (value: string) => void;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="pr-venue-row">
      <span className="pr-side-label">{label}</span>
      <span className="pr-venue-chips">{children}</span>
    </div>
  );
}

export function VenuePicker({ value, disabled, isZh, onChange }: VenuePickerProps) {
  const strings = researchStrings(isZh);
  const choices = venueChoices();
  const year = splitVenueText(value).year;
  const of = (kind: VenueChoice["kind"]) => choices.filter((choice) => choice.kind === kind);

  const venueChip = (choice: VenueChoice) => (
    <button
      aria-pressed={isVenueName(value, choice.name)}
      className={isVenueName(value, choice.name) ? "pr-chip pr-chip--on" : "pr-chip"}
      disabled={disabled}
      key={choice.name}
      onClick={() => onChange(withVenueName(value, choice.name))}
      type="button"
    >
      {choice.name}
    </button>
  );

  return (
    <div className="pr-venues">
      <Row label={strings.venues.withDecision}>{of("miniconf").map(venueChip)}</Row>
      <Row label={strings.venues.volumeOnly}>{of("anthology").map(venueChip)}</Row>
      <Row label={strings.venues.titlesOnly}>{of("pmlr").map(venueChip)}</Row>
      <Row label={strings.venues.year}>
        {venueYearChoices(Date.now()).map((choice) => (
          <button
            aria-pressed={year === String(choice)}
            className={year === String(choice) ? "pr-chip pr-chip--on" : "pr-chip"}
            disabled={disabled}
            key={choice}
            onClick={() => onChange(withVenueYear(value, choice))}
            type="button"
          >
            {choice}
          </button>
        ))}
      </Row>
      <Row label={strings.venues.blocked}>
        {of("blocked").map((choice) => (
          // Not a button: there is nothing behind it to press. The reason is
          // the tool's own wording, measurement and date included.
          <span className="pr-chip pr-chip--blocked" key={choice.name} title={choice.reason}>
            {choice.name}
          </span>
        ))}
      </Row>
    </div>
  );
}
