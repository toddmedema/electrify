import type { KeyboardEvent } from "react";
import { FormControl, InputLabel, MenuItem, Select } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { LockIcon } from "@phosphor-icons/react/dist/csr/Lock";
import { QuestionMarkIcon } from "@phosphor-icons/react/dist/csr/QuestionMark";
import AppIcon from "./AppIcon";
import {
  UTILITY_LOGOS,
  UTILITY_COLORS,
  type UtilityColor,
  isUtilityLogo,
  type UtilityLogoId,
} from "../../data/UtilityLogos";

import UtilityLogoIcon from "./UtilityLogoIcon";
import { playerColor } from "./PlayerColor";

const sortedLogos = UTILITY_LOGOS.toSorted((a, b) =>
  a.name.localeCompare(b.name),
);

function Choice({
  logo,
  swatch,
  color,
  selected = false,
  taken = false,
}: {
  logo?: UtilityLogoId;
  swatch?: boolean;
  color: string;
  selected?: boolean;
  taken?: boolean;
}) {
  return (
    <span className="utilityLogoChoice">
      {swatch ? (
        <span
          className="utilityColorSwatch"
          style={{ backgroundColor: color }}
        />
      ) : logo ? (
        <UtilityLogoIcon logo={logo} color={color} />
      ) : (
        <AppIcon
          glyph={QuestionMarkIcon}
          weight="bold"
          className="utilityLogoIcon"
          style={{ color }}
          aria-hidden
        />
      )}
      {taken ? (
        <AppIcon
          glyph={LockIcon}
          weight="fill"
          className="utilityLogoState"
          aria-hidden
        />
      ) : selected ? (
        <AppIcon
          glyph={CheckCircleIcon}
          weight="fill"
          className="utilityLogoState utilityLogoSelected"
          aria-hidden
        />
      ) : null}
    </span>
  );
}

const gridKeys = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

function handleGridKeyDown(event: KeyboardEvent<HTMLUListElement>) {
  if (
    !gridKeys.has(event.key) ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  const current = (event.target as HTMLElement).closest<HTMLElement>(
    '[role="option"]',
  );
  if (!current) return;

  event.preventDefault();
  event.stopPropagation();
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'),
  );
  const index = options.indexOf(current);
  let next: number | undefined;
  if (index === 0) {
    if (event.key === "ArrowDown") next = 1;
  } else {
    const column = (index - 1) % 4;
    if (event.key === "ArrowLeft" && column > 0) next = index - 1;
    if (event.key === "ArrowRight" && column < 3 && index + 1 < options.length)
      next = index + 1;
    if (event.key === "ArrowUp") next = index <= 4 ? 0 : index - 4;
    if (event.key === "ArrowDown" && index + 4 < options.length)
      next = index + 4;
  }
  if (next !== undefined) options[next]?.focus();
}

type Owner = { name: string; color: string };
function Picker<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  taken,
  automatic,
  color,
  swatch = false,
}: {
  label: string;
  options: readonly { id: T; name: string }[];
  value?: T;
  onChange: (value: T | null) => void;
  disabled?: boolean;
  taken?: ReadonlyMap<T, Owner>;
  automatic: string;
  color: (value?: T) => string;
  swatch?: boolean;
}) {
  const name = options.find((option) => option.id === value)?.name ?? automatic;
  function choice(id?: T, menu = false) {
    const owner = id ? taken?.get(id) : undefined;
    return (
      <Choice
        logo={!swatch && isUtilityLogo(id) ? id : undefined}
        swatch={swatch && (!!id || !menu)}
        color={owner?.color ?? color(id)}
        selected={menu && id === value}
        taken={!!owner}
      />
    );
  }
  return (
    <FormControl size="small" className="utilityLogoPicker" disabled={disabled}>
      <InputLabel>{label}</InputLabel>
      <Select<string>
        label={label}
        value={value ?? "random"}
        onChange={({ target }) =>
          onChange(
            options.find((option) => option.id === target.value)?.id ?? null,
          )
        }
        renderValue={() =>
          swatch ? (
            <span className="utilityColorValue">
              {choice(value)}
              {name}
            </span>
          ) : (
            choice(value)
          )
        }
        SelectDisplayProps={{ "aria-label": label + ": " + name, title: name }}
        MenuProps={{
          slotProps: {
            paper: { sx: { maxHeight: 320 } },
            list: {
              className: swatch
                ? "utilityLogoGrid utilityColorGrid"
                : "utilityLogoGrid",
              "aria-label": label,
              disabledItemsFocusable: true,
              onKeyDownCapture: handleGridKeyDown,
            },
          },
        }}
      >
        <MenuItem
          value="random"
          className="utilityLogoOption utilityLogoRandomOption"
          aria-label={automatic}
        >
          {choice(undefined, true)}
          <span
            className={swatch ? "utilityColorName" : "srOnly utilityLogoName"}
          >
            {automatic}
          </span>
        </MenuItem>
        {options.map(({ id, name }) => {
          const owner = taken?.get(id);
          return (
            <MenuItem
              key={id}
              value={id}
              disabled={!!owner}
              className="utilityLogoOption"
              aria-label={owner ? name + " · Taken by " + owner.name : name}
            >
              {choice(id, true)}
              <span
                className={
                  swatch ? "utilityColorName" : "srOnly utilityLogoName"
                }
              >
                {name}
              </span>
            </MenuItem>
          );
        })}
      </Select>
    </FormControl>
  );
}
const colors = UTILITY_COLORS.map((id) => ({ id, name: id }));
export default function UtilityLogoPicker({
  logo,
  color,
  onChange,
  taken,
  disabled,
  label = "Company logo",
  utilityColor,
  onColor,
  takenColors,
}: {
  logo?: UtilityLogoId;
  color?: string;
  onChange: (logo: UtilityLogoId | null) => void;
  taken?: ReadonlyMap<UtilityLogoId, Owner>;
  disabled?: boolean;
  label?: string;
  utilityColor?: UtilityColor;
  onColor?: (color: UtilityColor | null) => void;
  takenColors?: ReadonlyMap<UtilityColor, Owner>;
}) {
  const mode = useTheme().palette.mode;
  const ownColor = color ?? playerColor(mode, 0, undefined, utilityColor);
  return (
    <div className="utilityPickers">
      <Picker
        label={label}
        options={sortedLogos}
        value={logo}
        onChange={onChange}
        taken={taken}
        disabled={disabled}
        automatic="Random"
        color={() => ownColor}
      />
      {onColor && (
        <Picker
          label="Player color"
          options={colors}
          value={utilityColor}
          onChange={onColor}
          taken={takenColors}
          disabled={disabled}
          automatic="Auto"
          swatch
          color={(id) => (id ? playerColor(mode, 0, undefined, id) : ownColor)}
        />
      )}
    </div>
  );
}
