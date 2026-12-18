import { createContext, useContext, type ReactNode } from "react";
import { useTheme } from "@mui/material/styles";
import type { UtilityColors } from "../data/UtilityLogos";
import { playerColor } from "../components/base/PlayerColor";

export const CouchColors = createContext<UtilityColors | undefined>(undefined);

export function useCouchPlayerColor(seatId?: string) {
  const colors = useContext(CouchColors);
  const mode = useTheme().palette.mode;
  return seatId && /^local-p[1-4]$/.test(seatId)
    ? playerColor(mode, 0, seatId, colors?.[seatId])
    : undefined;
}
export function CouchPlayerText({
  seatId,
  children,
  className,
  useSeatColor = true,
}: {
  seatId?: string;
  children: ReactNode;
  className?: string;
  useSeatColor?: boolean;
}) {
  const color = useCouchPlayerColor(seatId);
  return color || className ? (
    <span
      className={className}
      data-couch-player={color ? seatId : undefined}
      style={color && useSeatColor ? { color } : undefined}
    >
      {children}
    </span>
  ) : (
    <>{children}</>
  );
}
