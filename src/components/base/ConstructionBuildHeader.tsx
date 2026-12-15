import * as React from "react";
import {
  FormControl,
  IconButton,
  Menu,
  MenuItem,
  Select,
  Slider,
  Typography,
  useMediaQuery,
} from "@mui/material";
import type { SvgIconProps } from "@mui/material/SvgIcon";
import AppIcon from "./AppIcon";
import { SortDescendingIcon } from "@phosphor-icons/react/dist/csr/SortDescending";

function SortGlyph(props: SvgIconProps) {
  return <AppIcon glyph={SortDescendingIcon} {...props} />;
}

interface Props {
  capacity: string;
  capacityLabel?: string;
  capacityShortLabel?: string;
  sliderDisabled?: boolean;
  sliderValueText?: (value: number) => string;
  sortLabel?: string;
  sliderValue: number;
  sliderMin: number;
  sliderMax: number;
  sort: string;
  sortOptions: ReadonlyArray<readonly [string, string]>;
  onSliderChange: (value: number) => void;
  onSliderCommit?: (value: number) => void;
  onSortChange: (value: string) => void;
}

/**
 * The size and sort controls shared by the construction catalogs. The title, cash and
 * close button belong to the Build screen's CatalogTitleBar above them.
 */
export default function ConstructionBuildHeader(
  props: Props,
): React.JSX.Element {
  const [sortAnchorEl, setSortAnchorEl] = React.useState<HTMLElement | null>(
    null,
  );
  // Keep the compact icon-only sort control on phones to preserve usable slider width.
  const showSortSelect = useMediaQuery("(min-width:600px)");
  const currentSortLabel =
    props.sortOptions.find(([value]) => value === props.sort)?.[1] ||
    props.sort;

  const updateSort = (value: string) => {
    props.onSortChange(value);
    setSortAnchorEl(null);
  };

  return (
    <header className="constructionHeader">
      <div className="constructionControls">
        <Typography
          id="construction-capacity"
          className="constructionCapacity"
          variant="body2"
        >
          {props.capacityShortLabel ? (
            <span>{props.capacityShortLabel} </span>
          ) : (
            <span className="srOnly">{props.capacityLabel || "Capacity"} </span>
          )}
          <Typography component="strong">{props.capacity}</Typography>
        </Typography>
        {/* MUI positions the thumb by dividing by the range. A fixed size has no range. */}
        {props.sliderMin === props.sliderMax ? (
          <input
            className="constructionCapacitySlider"
            type="range"
            style={{ minWidth: 0 }}
            disabled
            aria-label={props.capacityLabel}
            aria-labelledby={
              props.capacityLabel ? undefined : "construction-capacity"
            }
            aria-valuetext={props.capacity}
            min={props.sliderMin}
            max={props.sliderMax}
            value={props.sliderMin}
          />
        ) : (
          <Slider
            className="constructionCapacitySlider"
            value={props.sliderValue}
            disabled={props.sliderDisabled}
            getAriaValueText={props.sliderValueText}
            aria-label={props.capacityLabel}
            aria-labelledby={
              props.capacityLabel ? undefined : "construction-capacity"
            }
            valueLabelDisplay="off"
            min={props.sliderMin}
            step={1}
            max={props.sliderMax}
            onChangeCommitted={
              props.onSliderCommit &&
              ((_event, value) =>
                props.onSliderCommit?.(Array.isArray(value) ? value[0] : value))
            }
            onChange={(_event: Event, newValue: number | number[]) =>
              props.onSliderChange(
                Array.isArray(newValue) ? newValue[0] : newValue,
              )
            }
          />
        )}
        {showSortSelect ? (
          <FormControl className="constructionSortSelect" size="small">
            <Select
              value={props.sort}
              onChange={(event) => updateSort(event.target.value)}
              renderValue={() => currentSortLabel}
              IconComponent={SortGlyph}
              inputProps={{
                "aria-label": props.sortLabel || "Sort facilities",
              }}
            >
              {props.sortOptions.map(([value, label]) => (
                <MenuItem value={value} key={value}>
                  {label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        ) : (
          <>
            <IconButton
              className="constructionSortButton"
              color="primary"
              onClick={(event) => setSortAnchorEl(event.currentTarget)}
              aria-label={`${props.sortLabel || "Sort facilities"}: ${currentSortLabel}`}
              size="large"
            >
              <SortGlyph />
            </IconButton>
            <Menu
              id="sort-menu"
              anchorEl={sortAnchorEl}
              keepMounted
              open={Boolean(sortAnchorEl)}
              onClose={() => setSortAnchorEl(null)}
            >
              {props.sortOptions.map(([value, label]) => (
                <MenuItem onClick={() => updateSort(value)} key={value}>
                  {props.sort === value ? (
                    <strong>{label}</strong>
                  ) : (
                    <span>{label}</span>
                  )}
                </MenuItem>
              ))}
            </Menu>
          </>
        )}
      </div>
    </header>
  );
}
