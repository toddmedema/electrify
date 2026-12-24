import { useCurrency } from "./CurrencyContext";
import { currencyForLocation } from "../../helpers/Currency";
import { getScenarioLocation } from "../../helpers/Locations";
import * as React from "react";
import { DifficultyType, ScenarioType } from "../../Types";
import { Box, Typography } from "@mui/material";
import { objectiveGoalGroups } from "../../helpers/ObjectivePresentation";
import { formatLargeMassApprox } from "../../helpers/Units";
import ConceptIcon from "./ConceptIcon";
import ScoreIcon from "./ScoreIcon";
import { useUnits } from "./UnitsContext";
import {
  scoredPublicRateTarget,
  scoreLabel,
  scoreRuleText,
} from "../../helpers/Scoring";
import { scenarioObjectiveDefinitions } from "../../helpers/ObjectiveRules";
import {
  reliabilityRuleText,
  reliabilityGoalText,
  RELIABILITY_GOAL_TITLE,
  SOLVENCY_GOAL_TITLE,
  SOLVENCY_GOAL_TEXT,
} from "../../helpers/ObjectiveGoalCopy";

export interface Props {
  scenario: ScenarioType;
  difficulty: DifficultyType;
}

/** Requirements lead, followed by optional goals and canonical scoring rules. */
export default function VictoryConditions({
  scenario,
  difficulty,
}: Props): React.JSX.Element {
  const objectives = scenarioObjectiveDefinitions(scenario);
  const units = useUnits();
  const currency = useCurrency(
    currencyForLocation(getScenarioLocation(scenario), scenario.startingYear),
  );
  const rules = scoreRuleText(
    scenario.ownership,
    scoredPublicRateTarget(scenario),
    (kg) => formatLargeMassApprox(kg, units),
    currency,
    scenario.scoreScale,
  );
  const requirementsId = React.useId();
  const optionalId = React.useId();
  const scoringId = React.useId();
  const required = objectives.filter((objective) => objective.required);
  const optional = objectives.filter((objective) => !objective.required);
  const objectiveRows = (goals: typeof objectives) =>
    objectiveGoalGroups(
      goals,
      scenario.startingYear,
      scenario.durationMonths,
      (scenario.startingMonth ?? 1) - 1,
      currency,
    ).map((objective) => (
      <li key={objective.id}>
        <ConceptIcon concept="goal" fontSize="small" decorative />
        <div>
          <Typography component="p" variant="body2" sx={{ fontWeight: 600 }}>
            {objective.label}
          </Typography>
          {objective.goals.map((goal) => (
            <Typography
              key={goal}
              component="p"
              variant="body2"
              color="textSecondary"
            >
              {goal}
            </Typography>
          ))}
        </div>
      </li>
    ));

  return (
    <div className="victoryConditions">
      <Box component="section" aria-labelledby={requirementsId}>
        <Typography
          id={requirementsId}
          component="h2"
          variant="subtitle1"
          sx={{ fontWeight: 600 }}
        >
          Requirements
        </Typography>
        <ul>
          <li>
            <ConceptIcon concept="finances" fontSize="small" decorative />
            <span className="victoryRule">
              {SOLVENCY_GOAL_TITLE}. <span>{SOLVENCY_GOAL_TEXT}</span>
            </span>
          </li>
          <li>
            <ConceptIcon concept="supply" fontSize="small" decorative />
            {scenario.reliabilityFailureDisabled ? (
              <span>{reliabilityRuleText(difficulty, scenario)}</span>
            ) : (
              <span className="victoryRule">
                {RELIABILITY_GOAL_TITLE}.{" "}
                <span>{reliabilityGoalText(difficulty)}</span>
              </span>
            )}
          </li>
          {objectiveRows(required)}
        </ul>
      </Box>

      {optional.length > 0 && (
        <Box component="section" aria-labelledby={optionalId}>
          <Typography
            id={optionalId}
            component="h2"
            variant="subtitle1"
            sx={{ fontWeight: 600 }}
          >
            Optional goals
          </Typography>
          <Typography variant="body2" color="textSecondary">
            Stretch goals; not required to win.
          </Typography>
          <ul>{objectiveRows(optional)}</ul>
        </Box>
      )}

      <Box
        component="section"
        className="victoryScoring"
        aria-labelledby={scoringId}
      >
        <Typography
          id={scoringId}
          component="h2"
          variant="subtitle1"
          sx={{ fontWeight: 600 }}
        >
          Scoring
        </Typography>
        <Typography variant="body2" color="textSecondary">
          Complete the mission to rank on the leaderboard.
        </Typography>
        <dl className="victoryScoringRules">
          {Object.entries(rules).map(([category, rule]) => (
            <div key={category}>
              <dt>
                <ScoreIcon category={category} />
                {scoreLabel(category)}
              </dt>
              <dd>{rule}</dd>
            </div>
          ))}
        </dl>
      </Box>
    </div>
  );
}
