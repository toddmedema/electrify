import * as React from "react";
import EventCard from "../base/EventCard";
import ConceptIcon from "../base/ConceptIcon";
import { UpcomingStoryEventType } from "./StoryEventSelectors";

type Props = Omit<
  React.ComponentProps<typeof EventCard>,
  "icon" | "heading" | "meta" | "children"
> & {
  event: UpcomingStoryEventType;
};

/** An ongoing or announced story event, in the same card as the Events history. */
export default function StoryEventCard({
  event,
  className,
  ...rest
}: Props): React.JSX.Element {
  return (
    <EventCard
      {...rest}
      className={`importance-${event.importance || "ROUTINE"}${className ? ` ${className}` : ""}`}
      // The header bar's event readout wears the calendar; the card beside it matches, so a
      // scenario choice never borrows the trophy meant for the goal it unlocks.
      icon={<ConceptIcon concept="forecast" fontSize="small" weight="fill" />}
      heading={event.title}
      meta={event.label}
    >
      {event.detail ? `${event.detail} ${event.message}` : event.message}
    </EventCard>
  );
}
