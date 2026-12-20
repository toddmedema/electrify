import type { LegacyScoreCategoryType, ScoreCategoryType } from "../../Types";
import ConceptIcon, { type ConceptNameType } from "./ConceptIcon";

const scoreConcepts = new Map<string, ConceptNameType>(
  Object.entries({
    service: "supply",
    financial: "finances",
    environmental: "danger",
    supply: "supply",
    netWorth: "finances",
    customers: "customers",
    rate: "rate",
    emissions: "danger",
    blackouts: "blackout",
  } satisfies Record<
    ScoreCategoryType | LegacyScoreCategoryType,
    ConceptNameType
  >),
);

/** Keep the same visual key from the mission briefing through saved results. */
export default function ScoreIcon({
  category,
}: {
  category: string;
}): React.JSX.Element {
  return (
    <ConceptIcon
      concept={scoreConcepts.get(category) ?? "goal"}
      fontSize="small"
      decorative
    />
  );
}
