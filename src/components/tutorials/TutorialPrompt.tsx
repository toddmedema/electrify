import * as React from "react";
import { useControllerInput } from "../../desktop/InputPresentation";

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
}

export default function TutorialPrompt({
  text,
}: TutorialPromptProps): React.JSX.Element {
  // Scenarios also import these prompts in forecasting workers. Keep their markup independent
  // of the component library so workers don't ship its styling runtime just to hold a sentence.
  const controllerInput = useControllerInput();
  return (
    <p className="tutorialPrompt">{tutorialInputText(text, controllerInput)}</p>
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

/** Orient players with the controls their current device supports. */
export function TutorialMapOrientationPrompt(): React.JSX.Element {
  const controller = useControllerInput();
  const coarsePointer = React.useSyncExternalStore(
    subscribeCoarsePointer,
    readCoarsePointer,
    () => false,
  );
  const controls = controller
    ? "Use the direction controls to move between tiles."
    : coarsePointer
      ? "Swipe to move the map. Pinch to zoom."
      : "Drag to move the map and scroll to zoom. Arrow keys move between focused tiles.";
  return (
    <TutorialPrompt
      text={`${controls} Open Map layers to show Facility status or Names.`}
    />
  );
}
