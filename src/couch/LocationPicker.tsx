import { useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
} from "@mui/material";
import type { CityType } from "../data/Cities";
import { cityPickerName } from "../helpers/CityNames";
import { ChevronLeftGlyph, ChevronRightGlyph } from "../components/base/Glyphs";
import { revealControl } from "../components/base/RevealControl";

type Page =
  | { level: "region" }
  | { level: "country"; region: string }
  | { level: "city"; region: string; country: string };

const otherLocations = "Other locations";
const countryOf = (city: CityType) => city.country ?? otherLocations;

export default function CouchLocationPicker({
  cities,
  value,
  loading,
  isUnavailable,
  onChange,
}: {
  cities: readonly CityType[];
  value?: CityType;
  loading: boolean;
  isUnavailable?: (city: CityType) => boolean;
  onChange: (city: CityType) => void;
}) {
  const [page, setPage] = useState<Page>();
  const [highlight, setHighlight] = useState<string>();
  const trigger = useRef<HTMLButtonElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const region = page && page.level !== "region" ? page.region : value?.region;
  const regionCities = cities.filter((city) => city.region === region);
  const regions = [...new Set(cities.map((city) => city.region))];
  const countries = [...new Set(regionCities.map(countryOf))].sort();
  const focusEntry = () => {
    if (!page || !entry.current) return;
    entry.current.focus({ preventScroll: true });
    revealControl(entry.current);
  };
  useLayoutEffect(focusEntry, [page]);
  useLayoutEffect(() => {
    const button = trigger.current;
    if (
      button &&
      document.documentElement.hasAttribute("data-controller-input")
    ) {
      button.focus({ preventScroll: true });
      revealControl(button);
    }
  }, []);

  const close = () => {
    setPage(undefined);
  };
  const back = () => {
    if (!page || page.level === "region") close();
    else if (
      page.level === "country" ||
      (page.country === otherLocations && countries.length === 1)
    ) {
      setHighlight(page.region);
      setPage({ level: "region" });
    } else {
      setHighlight(page.country);
      setPage({ level: "country", region: page.region });
    }
  };

  const chooseRegion = (region: string) => {
    const countries = new Set(
      cities.filter((city) => city.region === region).map(countryOf),
    );
    const onlyCountry = countries.size === 1 ? [...countries][0] : undefined;
    if (onlyCountry && onlyCountry === otherLocations) {
      setHighlight(value?.region === region ? value.id : undefined);
      setPage({ level: "city", region, country: onlyCountry });
      return;
    }
    setHighlight(value?.region === region ? countryOf(value) : undefined);
    setPage({ level: "country", region });
  };

  const rows =
    page?.level === "country"
      ? countries.map((country) => ({
          key: country,
          label: country,
          select: () => {
            setHighlight(
              value && countryOf(value) === country ? value.id : undefined,
            );
            setPage({ level: "city", region: page.region, country });
          },
        }))
      : page?.level === "city"
        ? regionCities
            .filter((city) => countryOf(city) === page.country)
            .map((city) => ({
              key: city.id,
              label: cityPickerName(city),
              disabled: isUnavailable?.(city),
              select: () => {
                onChange(city);
                close();
              },
            }))
        : regions.map((region) => ({
            key: region,
            label: region,
            select: () => chooseRegion(region),
          }));
  const initial =
    rows.find(
      (row) => row.key === highlight && !("disabled" in row && row.disabled),
    ) ?? rows.find((row) => !("disabled" in row && row.disabled));

  const locationLabel = value ? cityPickerName(value) : "Choose a city";

  return (
    <>
      <Button
        ref={trigger}
        className="couchLocationTrigger"
        variant="outlined"
        aria-label={`Location: ${locationLabel}`}
        aria-haspopup="dialog"
        onClick={() => {
          setHighlight(value?.region);
          setPage({ level: "region" });
        }}
        endIcon={<ChevronRightGlyph />}
      >
        {locationLabel}
      </Button>
      <Dialog
        open={!!page}
        fullWidth
        maxWidth="xs"
        aria-labelledby="couch-location-heading"
        onClose={(_event, reason) =>
          reason === "escapeKeyDown" ? back() : close()
        }
        slotProps={{
          transition: {
            onEntered: () => {
              if (
                !entry.current
                  ?.closest('[role="dialog"]')
                  ?.contains(document.activeElement)
              )
                focusEntry();
            },
            onExited: () => trigger.current?.focus({ preventScroll: true }),
          },
        }}
      >
        <DialogTitle
          id="couch-location-heading"
          className="couchLocationHeading"
        >
          <IconButton
            ref={!initial ? entry : undefined}
            aria-label="Back"
            color="primary"
            onClick={back}
          >
            <ChevronLeftGlyph />
          </IconButton>
          {page?.level === "country"
            ? `Choose a country in ${page.region}`
            : page?.level === "city"
              ? "Choose a city"
              : "Choose a region"}
        </DialogTitle>
        <DialogContent className="couchLocationList">
          {loading && <p role="status">Loading more locations…</p>}
          {rows.map((row) => {
            const disabled = "disabled" in row && !!row.disabled;
            return (
              <Button
                key={row.key}
                ref={row === initial ? entry : undefined}
                autoFocus={row === initial}
                disabled={disabled}
                onClick={row.select}
                endIcon={
                  page?.level !== "city" ? <ChevronRightGlyph /> : undefined
                }
              >
                {row.label}
                {disabled && " · Unavailable offline"}
              </Button>
            );
          })}
        </DialogContent>
      </Dialog>
    </>
  );
}
