import * as React from "react";
import type { DesktopInputAction, DesktopInputStick } from "../../Desktop";
import ControllerGlyph from "../../desktop/ControllerGlyph";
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
  controllerText?: React.ReactNode;
}

export default function TutorialPrompt({
  text,
  controllerText = text,
}: TutorialPromptProps): React.JSX.Element {
  // Scenarios also import these prompts in forecasting workers. Keep their markup independent
  // of the component library so workers don't ship its styling runtime just to hold a sentence.
  const controllerInput = useControllerInput();
  const content = controllerInput ? controllerText : text;
  return (
    <p className="tutorialPrompt">
      {typeof content === "string"
        ? tutorialInputText(content, controllerInput)
        : content}
    </p>
  );
}

export function TutorialBinding({
  action,
  fallback,
}: {
  action: DesktopInputAction | DesktopInputStick;
  fallback: string;
}): React.JSX.Element {
  const glyph = React.useSyncExternalStore(
    subscribeInputPresentation,
    () => getInputPresentation().glyphs[action],
    () => undefined,
  );
  return glyph ? <ControllerGlyph glyph={glyph} /> : <>{fallback}</>;
}

export function TutorialCoalPrompt(): React.JSX.Element {
  return (
    <TutorialPrompt
      text="You run a power company. Your coal and solar plants supply electricity to the grid."
      controllerText={
        <>
          Press{" "}
          <TutorialBinding action="confirm" fallback="the select button" /> to
          inspect the highlighted Coal plant. Move the tile highlight with
          either stick or the D-pad.
        </>
      }
    />
  );
}

export function TutorialFleetPrompt(): React.JSX.Element {
  return (
    <TutorialPrompt
      text="The map shows where your power plants are. Fleet shows their output and the grid’s demand in one list."
      controllerText={
        <>
          Press{" "}
          <TutorialBinding action="confirm" fallback="the select button" /> on
          Fleet, or press{" "}
          <TutorialBinding action="speedDown" fallback="the left bumper" /> or{" "}
          <TutorialBinding action="speedUp" fallback="the right bumper" />.
          Fleet shows plant output and the grid’s demand in one list.
        </>
      }
    />
  );
}

export function TutorialSupplyChartPrompt(): React.JSX.Element {
  const text = "Supply above demand is unused surplus.";
  return (
    <TutorialPrompt
      text={`The supply and demand chart shows how well your power plants are meeting demand. ${text}`}
      controllerText={
        <>
          {text} Press{" "}
          <TutorialBinding action="nextChart" fallback="the right stick in" />{" "}
          to focus a chart, then{" "}
          <TutorialBinding action="confirm" fallback="the select button" /> to
          inspect it. Move left or right to read points. Press{" "}
          <TutorialBinding action="back" fallback="the back button" /> to return
          to Next.
        </>
      }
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
function useMapPointerText(touch: string, mouse: string): string {
  const coarsePointer = React.useSyncExternalStore(
    subscribeCoarsePointer,
    readCoarsePointer,
    () => false,
  );
  return coarsePointer ? touch : mouse;
}

export function TutorialMapPanPrompt(): React.JSX.Element {
  return (
    <TutorialPrompt
      text={useMapPointerText(
        "Tap and drag to pan the map.",
        "Drag to pan the map, or use the arrow keys.",
      )}
      controllerText={
        <>
          Move{" "}
          <TutorialBinding action="rightStick" fallback="the right stick" /> to
          pan the map. Press <TutorialBinding action="back" fallback="Back" />,
          then <TutorialBinding action="up" fallback="Up" /> to return to Next.
        </>
      }
    />
  );
}

export function TutorialMapZoomPrompt(): React.JSX.Element {
  return (
    <TutorialPrompt
      text={useMapPointerText(
        "Pinch to zoom in and out.",
        "Pinch to zoom in and out, or scroll with the mouse wheel.",
      )}
      controllerText="The map fits the screen, so there's nothing to zoom. Select Next when you're ready."
    />
  );
}

export function TutorialMapLayersPrompt(): React.JSX.Element {
  return (
    <TutorialPrompt
      text="Open Map layers to show Facility status or Names on the map."
      controllerText={
        <>
          If the D-pad moves the map, press{" "}
          <TutorialBinding action="back" fallback="Back" /> to return to the map
          tools. Use the D-pad to reach Map layers. Select Facility status or
          Names to toggle it, then press{" "}
          <TutorialBinding action="back" fallback="Back" /> to close the list.
          Press <TutorialBinding action="up" fallback="Up" /> to reach Next.
        </>
      }
    />
  );
}
