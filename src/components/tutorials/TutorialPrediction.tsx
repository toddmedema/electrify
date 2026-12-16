import { useId, useState } from "react";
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
  result: (game: GameType, initialWh?: number) => string | undefined;
};
function storedEnergy(game: GameType) {
  const hydro = game.facilities.find(
    (f) => f.startingAssetId === STORAGE_DEMO_HYDRO,
  );
  return hydro && isStorage(hydro) ? hydro.currentWh : undefined;
}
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
        ? "Forecast: Coal alone would fall short."
        : "Forecast: Coal would cover demand.";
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
    result(game, initialWh) {
      const current = storedEnergy(game);
      if (current === undefined || initialWh === undefined) return;
      if (current === initialWh)
        return "Charge stayed at " + formatWattHours(current) + ".";
      return `Charge ${current > initialWh ? "rose" : "fell"} from ${formatWattHours(initialWh)} to ${formatWattHours(current)}.`;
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
  const questionId = useId();
  const [answer, setAnswer] = useState<{
    experiment: Experiment;
    choice: string;
    initialWh?: number;
  }>();
  if (reviewing || !step) return null;
  if (answer?.experiment.observe === step) return <Observation {...answer} />;
  const experiment = experiments.find((item) => item.ask === step);
  if (!experiment) return null;
  return (
    <Question
      {...{ experiment, questionId }}
      selected={answer?.experiment === experiment ? answer.choice : undefined}
      choose={(choice, initialWh) =>
        setAnswer({ experiment, choice, initialWh })
      }
    />
  );
}
function Question({
  experiment,
  questionId,
  selected,
  choose,
}: {
  experiment: Experiment;
  questionId: string;
  selected?: string;
  choose: (choice: string, initialWh?: number) => void;
}) {
  const initialWh = useAppSelector(({ game }) =>
    experiment.ask === "storage.inspectCharge" ? storedEnergy(game) : undefined,
  );
  return (
    <div
      className="tutorialPrediction"
      role="group"
      aria-labelledby={questionId}
    >
      <span id={questionId}>{experiment.question} (optional)</span>
      <div>
        {experiment.choices.map((choice) => (
          <Button
            key={choice}
            aria-describedby={questionId}
            size="small"
            aria-pressed={selected === choice}
            onClick={() => choose(choice, initialWh)}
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
  initialWh,
}: {
  experiment: Experiment;
  choice: string;
  initialWh?: number;
}) {
  const result = useAppSelector(({ game }) =>
    experiment.result(game, initialWh),
  );
  return result ? (
    <p className="tutorialObservation">
      <strong>{result}</strong>
      <br />
      You predicted {experiment.predictions[experiment.choices.indexOf(choice)]}
      .
    </p>
  ) : null;
}
