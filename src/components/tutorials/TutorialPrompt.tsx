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

/**
 * Each map step names one control, in the words of the player's current input. A controller
 * moves the map with its direction controls but has no zoom, so each branch stays honest about
 * what that step can do on the device in hand.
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
        "Use the direction controls to pan the map.",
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
    />
  );
}
