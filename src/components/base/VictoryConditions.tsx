import { currencyForLocation } from "../../helpers/Currency";
import { getScenarioLocation } from "../../helpers/Locations";
import * as React from "react";
import { DifficultyType, ScenarioType } from "../../Types";
import { Box, Typography } from "@mui/material";
import { objectiveGoalGroups } from "../../helpers/ObjectivePresentation";
import { formatLargeMassApprox, KG_PER_MEGATONNE } from "../../helpers/Units";
import { useUnits } from "./UnitsContext";
import {
  scoredPublicRateTarget,
  scoreLabel,
  scoreRuleText,
} from "../../helpers/Scoring";
import { scenarioObjectiveDefinitions } from "../../helpers/ObjectiveRules";
import {
  reliabilityRuleText,
  SOLVENCY_GOAL,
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
  const currency = currencyForLocation(
    getScenarioLocation(scenario),
    scenario.startingYear,
  );
  const rules = scoreRuleText(
    scenario.ownership,
    scoredPublicRateTarget(scenario),
    formatLargeMassApprox(KG_PER_MEGATONNE, units),
    currency,
  );
  const requirementsId = React.useId();
  const optionalId = React.useId();
  const scoringId = React.useId();
  const required = objectives.filter((objective) => objective.required);
  const optional = objectives.filter((objective) => !objective.required);
  const objectiveRows = (goals: typeof objectives) => (
    <ul className="victoryObjectiveList">
      {objectiveGoalGroups(
        goals,
        scenario.startingYear,
        scenario.durationMonths,
        (scenario.startingMonth ?? 1) - 1,
        currency,
      ).map((objective) => (
        <li key={objective.id}>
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
        </li>
      ))}
    </ul>
  );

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
        <ul className="victorySurvivalList">
          <li>{SOLVENCY_GOAL}</li>
          <li>{reliabilityRuleText(difficulty, scenario)}</li>
        </ul>
        {required.length > 0 && objectiveRows(required)}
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
          {objectiveRows(optional)}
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
              <dt>{scoreLabel(category)}</dt>
              <dd>{rule}</dd>
            </div>
          ))}
        </dl>
      </Box>
    </div>
  );
}
