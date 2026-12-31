import { forwardRef } from "react";
import SvgIcon, { type SvgIconProps } from "@mui/material/SvgIcon";
import type { Icon } from "@phosphor-icons/react/dist/lib/types";
import type iconWeights from "./IconWeights";

export type AppIconWeight = (typeof iconWeights)[number];

type AppIconProps = SvgIconProps & {
  glyph: Icon;
  weight?: AppIconWeight;
};

// Keep the app's icon sizes, theme colors and accessible titles on the same SVG.
const AppIcon = forwardRef<SVGSVGElement, AppIconProps>(function AppIcon(
  { glyph, weight, ...props },
  ref,
) {
  return (
    <SvgIcon
      component={glyph}
      data-glyph={glyph.displayName}
      inheritViewBox
      weight={weight}
      ref={ref}
      {...props}
    />
  );
});

export default AppIcon;
