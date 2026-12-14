import type { KeyboardEvent } from "react";
import { FormControl, InputLabel, MenuItem, Select } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { LockIcon } from "@phosphor-icons/react/dist/csr/Lock";
import { QuestionMarkIcon } from "@phosphor-icons/react/dist/csr/QuestionMark";
import AppIcon from "./AppIcon";
import {
  UTILITY_LOGOS,
  isUtilityLogo,
  utilityLogoName,
  type UtilityLogoId,
} from "../../data/UtilityLogos";

import UtilityLogoIcon from "./UtilityLogoIcon";
import { playerColor } from "./PlayerColor";

const sortedLogos = UTILITY_LOGOS.toSorted((a, b) =>
  a.name.localeCompare(b.name),
);

function Choice({
  logo,
  color,
  selected = false,
  taken = false,
}: {
  logo?: UtilityLogoId;
  color: string;
  selected?: boolean;
  taken?: boolean;
}) {
  return (
    <span className="utilityLogoChoice">
      {logo ? (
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

export default function UtilityLogoPicker({
  logo,
  color,
  onChange,
  taken,
  disabled,
  label = "Company logo",
}: {
  logo?: UtilityLogoId;
  color?: string;
  onChange: (logo: UtilityLogoId | null) => void;
  taken?: ReadonlyMap<UtilityLogoId, { name: string; color: string }>;
  disabled?: boolean;
  label?: string;
}) {
  const mode = useTheme().palette.mode;
  const ownColor = color ?? playerColor(mode, 0);
  return (
    <FormControl size="small" className="utilityLogoPicker" disabled={disabled}>
      <InputLabel>{label}</InputLabel>
      <Select
        label={label}
        value={logo ?? "random"}
        onChange={({ target: { value } }) =>
          onChange(isUtilityLogo(value) ? value : null)
        }
        renderValue={(value) => (
          <Choice
            logo={isUtilityLogo(value) ? value : undefined}
            color={ownColor}
          />
        )}
        SelectDisplayProps={{
          "aria-label": `${label}: ${logo ? utilityLogoName(logo) : "Random"}`,
        }}
        MenuProps={{
          slotProps: {
            paper: { sx: { maxHeight: 320 } },
            list: {
              className: "utilityLogoGrid",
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
          aria-label="Random"
        >
          <Choice color={ownColor} selected={!logo} />
          <span className="srOnly utilityLogoName">Random</span>
        </MenuItem>
        {sortedLogos.map(({ id }) => {
          const owner = taken?.get(id);
          return (
            <MenuItem
              key={id}
              value={id}
              disabled={!!owner}
              className="utilityLogoOption"
              aria-label={
                owner
                  ? `${utilityLogoName(id)} · Taken by ${owner.name}`
                  : utilityLogoName(id)
              }
            >
              <Choice
                logo={id}
                color={owner?.color ?? ownColor}
                selected={logo === id}
                taken={!!owner}
              />
              <span className="srOnly utilityLogoName">
                {utilityLogoName(id)}
              </span>
            </MenuItem>
          );
        })}
      </Select>
    </FormControl>
  );
}
