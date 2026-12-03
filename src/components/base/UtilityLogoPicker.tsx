import type { KeyboardEvent } from "react";
import { FormControl, InputLabel, MenuItem, Select } from "@mui/material";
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

const sortedLogos = UTILITY_LOGOS.toSorted((a, b) =>
  a.name.localeCompare(b.name),
);

function Choice({
  logo,
  selected = false,
  taken = false,
}: {
  logo?: UtilityLogoId;
  selected?: boolean;
  taken?: boolean;
}) {
  return (
    <span className="utilityLogoChoice">
      {logo ? (
        <UtilityLogoIcon logo={logo} />
      ) : (
        <AppIcon
          glyph={QuestionMarkIcon}
          weight="bold"
          className="utilityLogoIcon"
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
  onChange,
  taken,
  disabled,
  label = "Company logo",
}: {
  logo?: UtilityLogoId;
  onChange: (logo: UtilityLogoId | null) => void;
  taken?: ReadonlyMap<UtilityLogoId, string>;
  disabled?: boolean;
  label?: string;
}) {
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
          <Choice logo={isUtilityLogo(value) ? value : undefined} />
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
          <Choice selected={!logo} />
          <span className="srOnly utilityLogoName">Random</span>
        </MenuItem>
        {sortedLogos.map(({ id }) => (
          <MenuItem
            key={id}
            value={id}
            disabled={taken?.has(id)}
            className="utilityLogoOption"
            aria-label={
              taken?.has(id)
                ? `${utilityLogoName(id)} · Taken by ${taken.get(id)}`
                : utilityLogoName(id)
            }
          >
            <Choice logo={id} selected={logo === id} taken={taken?.has(id)} />
            <span className="srOnly utilityLogoName">
              {utilityLogoName(id)}
            </span>
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );
}
