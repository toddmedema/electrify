import type { SvgIconProps } from "@mui/material/SvgIcon";
import { CaretDownIcon } from "@phosphor-icons/react/dist/csr/CaretDown";
import { CaretLeftIcon } from "@phosphor-icons/react/dist/csr/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import { CaretUpIcon } from "@phosphor-icons/react/dist/csr/CaretUp";
import { DotsThreeVerticalIcon } from "@phosphor-icons/react/dist/csr/DotsThreeVertical";
import { DotsSixVerticalIcon } from "@phosphor-icons/react/dist/csr/DotsSixVertical";
import { ListIcon } from "@phosphor-icons/react/dist/csr/List";
import AppIcon from "./AppIcon";

// Use one chevron family for disclosure and navigation throughout the app.
export function ChevronLeftGlyph(props: SvgIconProps) {
  return <AppIcon glyph={CaretLeftIcon} weight="bold" {...props} />;
}

export function ChevronRightGlyph(props: SvgIconProps) {
  return <AppIcon glyph={CaretRightIcon} weight="bold" {...props} />;
}

export function ChevronDownGlyph(props: SvgIconProps) {
  return <AppIcon glyph={CaretDownIcon} weight="bold" {...props} />;
}

export function ChevronUpGlyph(props: SvgIconProps) {
  return <AppIcon glyph={CaretUpIcon} weight="bold" {...props} />;
}

export function OverflowMenuGlyph(props: SvgIconProps) {
  return <AppIcon glyph={DotsThreeVerticalIcon} weight="regular" {...props} />;
}

export function ListGlyph(props: SvgIconProps) {
  return <AppIcon glyph={ListIcon} weight="regular" {...props} />;
}

export function DragHandleGlyph(props: SvgIconProps) {
  return <AppIcon glyph={DotsSixVerticalIcon} weight="regular" {...props} />;
}
