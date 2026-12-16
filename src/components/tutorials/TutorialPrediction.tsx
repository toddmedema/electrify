import { useState } from "react";
import { Button } from "@mui/material";
import { useAppSelector } from "../../Store";
import { STORAGE_DEMO_HYDRO } from "../../data/StorageTutorial";
import { currentTick } from "../../helpers/GameSelectors";
import { formatWattHours } from "../../helpers/Format";
import { isStorage, type GameType, type TutorialStepId } from "../../Types";
import "./TutorialPrediction.scss";

type Experiment = {
  ask: TutorialStepId;
  observe: TutorialStepId;
  question: string;
  choices: [string, string];
  predictions: [string, string];
  result: (game: GameType) => string | undefined;
};
const experiments: Experiment[] = [
  {
    ask: "electricity.pauseSolar",
    observe: "electricity.resumeSolar",
    question: "Will Coal cover demand alone?",
    choices: ["Yes", "No"],
    predictions: ["Coal would cover demand", "Coal would fall short"],
    result(game) {
      const tick = currentTick(game);
      if (!tick) return;
      return tick.supplyW < tick.demandW
        ? "Coal alone fell short."
        : "Coal covered demand.";
    },
  },
  {
    ask: "generators.openBuild",
    observe: "generators.watchConstruction",
    question: "When can a new peaker run?",
    choices: ["On order", "When built"],
    predictions: [
      "the peaker could run immediately",
      "the peaker would need time to open",
    ],
    result(game) {
      const peaker = game.facilities.find(
        (f) =>
          f.name === "Natural Gas Peaker" && f.startingAssetId === undefined,
      );
      if (!peaker) return;
      return peaker.yearsToBuildLeft > 0
        ? "The peaker is still under construction."
        : "The peaker has opened.";
    },
  },
  {
    ask: "storage.inspectCharge",
    observe: "storage.prepareChallenge",
    question: "If Coal runs first, will Pumped Hydro charge?",
    choices: ["Yes", "No"],
    predictions: ["Pumped Hydro would charge", "Pumped Hydro wouldn’t charge"],
    result(game) {
      const hydro = game.facilities.find(
        (f) => f.startingAssetId === STORAGE_DEMO_HYDRO,
      );
      if (!hydro || !isStorage(hydro)) return;
      return "Pumped Hydro stored " + formatWattHours(hydro.currentWh) + ".";
    },
  },
];

/** Optional, local predictions never move the clock or complete a tutorial gate. */
export default function TutorialPrediction({
  step,
  reviewing,
}: {
  step?: TutorialStepId;
  reviewing: boolean;
}) {
  const [answer, setAnswer] = useState<{
    experiment: Experiment;
    choice: string;
  }>();
  if (reviewing || !step) return null;
  if (answer?.experiment.observe === step) return <Observation {...answer} />;
  const experiment = experiments.find((item) => item.ask === step);
  if (!experiment) return null;
  return (
    <div
      className="tutorialPrediction"
      role="group"
      aria-label="Optional prediction"
    >
      <span>{experiment.question} (optional)</span>
      <div>
        {experiment.choices.map((choice) => (
          <Button
            key={choice}
            size="small"
            aria-pressed={
              answer?.experiment === experiment && answer.choice === choice
            }
            onClick={() => setAnswer({ experiment, choice })}
          >
            {choice}
          </Button>
        ))}
      </div>
    </div>
  );
}
function Observation({
  experiment,
  choice,
}: {
  experiment: Experiment;
  choice: string;
}) {
  const result = useAppSelector(({ game }) => experiment.result(game));
  return result ? (
    <p className="tutorialObservation">
      You predicted {experiment.predictions[experiment.choices.indexOf(choice)]}
      . {result}
    </p>
  ) : null;
}
