import * as React from "react";
import type { DesktopInputAction } from "../../Desktop";
import {
  getInputPresentation,
  subscribeInputPresentation,
  useControllerInput,
} from "../../desktop/InputPresentation";

/** Authored touch wording follows the current input without changing tutorial rules. */
export function tutorialInputText(
  text: string,
  controllerInput: boolean,
): string {
  if (!controllerInput) return text;
  // A controller moves sliders with directions rather than dragging them.
  const words: Record<string, string> = { tap: "select", drag: "move" };
  return text.replace(/\b(tap|drag)\b/gi, (word) => {
    const replacement = words[word.toLowerCase()];
    return word[0] === word[0].toUpperCase()
      ? replacement[0].toUpperCase() + replacement.slice(1)
      : replacement;
  });
}

export interface TutorialPromptProps {
  // Why the step matters and any details the player needs to act.
  text: string;
  controllerText?: string;
}

export default function TutorialPrompt({
  text,
  controllerText = text,
}: TutorialPromptProps): React.JSX.Element {
  // Scenarios also import these prompts in forecasting workers. Keep their markup independent
  // of the component library so workers don't ship its styling runtime just to hold a sentence.
  const controllerInput = useControllerInput();
  return (
    <p className="tutorialPrompt">
      {tutorialInputText(
        controllerInput ? controllerText : text,
        controllerInput,
      )}
    </p>
  );
}

function useBinding(action: DesktopInputAction, fallback: string) {
  return React.useSyncExternalStore(
    subscribeInputPresentation,
    () => getInputPresentation().glyphs[action]?.label ?? fallback,
    () => fallback,
  );
}

export function TutorialCoalPrompt(): React.JSX.Element {
  const confirm = useBinding("confirm", "the select button");
  return (
    <TutorialPrompt
      text="You run a power company. Your coal and solar plants supply electricity to the grid."
      controllerText={`Press ${confirm} to inspect the highlighted Coal plant. Move the tile highlight with either stick or the D-pad.`}
    />
  );
}

export function TutorialFleetPrompt(): React.JSX.Element {
  const confirm = useBinding("confirm", "the select button");
  const previous = useBinding("speedDown", "the left bumper");
  const next = useBinding("speedUp", "the right bumper");
  return (
    <TutorialPrompt
      text="The map shows where your power plants are. Fleet shows their output and the grid’s demand in one list."
      controllerText={`Press ${confirm} on Fleet, or press ${previous} or ${next}. Fleet shows plant output and the grid’s demand in one list.`}
    />
  );
}

export function TutorialSupplyChartPrompt(): React.JSX.Element {
  const chart = useBinding("nextChart", "the right stick in");
  const confirm = useBinding("confirm", "the select button");
  const back = useBinding("back", "the back button");
  const text = "Supply above demand is unused surplus.";
  return (
    <TutorialPrompt
      text={`The supply and demand chart shows how well your power plants are meeting demand. ${text}`}
      controllerText={`${text} Press ${chart} to focus a chart, then ${confirm} to inspect it. Move left or right to read points. Press ${back} to close the details.`}
    />
  );
}

const coarsePointerQuery = "(pointer: coarse)";
const readCoarsePointer = () =>
  window.matchMedia?.(coarsePointerQuery).matches ?? false;
const subscribeCoarsePointer = (notify: () => void) => {
  const media = window.matchMedia?.(coarsePointerQuery);
  media?.addEventListener("change", notify);
  return () => media?.removeEventListener("change", notify);
};

/**
 * Each map step names a control in the words of the player's current input.
 */
function useMapInputText(
  controller: string,
  touch: string,
  mouse: string,
): string {
  const isController = useControllerInput();
  const coarsePointer = React.useSyncExternalStore(
    subscribeCoarsePointer,
    readCoarsePointer,
    () => false,
  );
  const text = isController ? controller : coarsePointer ? touch : mouse;
  return tutorialInputText(text, isController);
}

export function TutorialMapPanPrompt(): React.JSX.Element {
  return (
    <TutorialPrompt
      text={useMapInputText(
        "Move the right stick to pan the map.",
        "Tap and drag to pan the map.",
        "Drag to pan the map, or use the arrow keys.",
      )}
    />
  );
}

export function TutorialMapZoomPrompt(): React.JSX.Element {
  return (
    <TutorialPrompt
      text={useMapInputText(
        "The map fits the screen, so there's nothing to zoom. Select Next when you're ready.",
        "Pinch to zoom in and out.",
        "Scroll to zoom in and out.",
      )}
    />
  );
}

export function TutorialMapLayersPrompt(): React.JSX.Element {
  return (
    <TutorialPrompt
      text="Open Map layers to show Facility status or Names on the map."
      controllerText="Use the D-pad to reach Map layers. Select Facility status or Names to toggle it, then press Back to close the list."
    />
  );
}
