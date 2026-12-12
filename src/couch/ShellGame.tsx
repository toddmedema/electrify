import { useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { couchShellPlaying, subscribeCouchShellPlaying } from "./ShellPlay";

/**
 * The setup screen stays mounted only while players are still choosing a game.
 * Once company views cover the window, leaving it mounted paints its text through
 * the split and any transparent edge of those views.
 */
export default function ShellGame({
  children,
}: {
  children: ReactNode;
}): React.JSX.Element | null {
  const playing = useSyncExternalStore(
    subscribeCouchShellPlaying,
    couchShellPlaying,
  );
  if (playing) return null;
  return <>{children}</>;
}
