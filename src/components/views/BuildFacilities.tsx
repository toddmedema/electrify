import * as React from "react";
import { useToolState } from "../base/GameToolMemory";
import { Tab, Tabs } from "@mui/material";
import { useAppDispatch, useAppSelector } from "../../Store";
import { navigate } from "../../reducers/Card";
import type { TutorialBuildGuide } from "../../data/TutorialMap";
import { getTutorialStep } from "../../data/Scenarios";
import type { FacilityShoppingType, TerritoryTileId } from "../../Types";
import BuildGeneratorsContainer from "./BuildGeneratorsContainer";
import { oceanBuildSite } from "../base/BuildAvailability";
import BuildStorageContainer from "./BuildStorageContainer";
const categories = [
  ["BUILD_GENERATORS", "Generators", "Generator"],
  ["BUILD_STORAGE", "Storage", "Storage"],
] as const;

function BuildFacilities({
  category,
  buildGuide,
  onCategoryChange,
  onPickSite,
  tileId,
}: {
  category?: string;
  buildGuide?: TutorialBuildGuide;
  onCategoryChange?: (category: (typeof categories)[number][0]) => void;
  onPickSite?: (facility: FacilityShoppingType) => void;
  tileId?: TerritoryTileId;
}): React.JSX.Element {
  const dispatch = useAppDispatch();
  const ocean = useAppSelector((state) => oceanBuildSite(state.game, tileId));
  const card = useAppSelector((state) => state.card.name);
  const introductoryChoices = useAppSelector(
    (state) => getTutorialStep(state.game)?.phase === "GENERATOR_CHOICES",
  );
  const guidedCategory = ocean
    ? "BUILD_GENERATORS"
    : buildGuide
      ? buildGuide.storage
        ? "BUILD_STORAGE"
        : "BUILD_GENERATORS"
      : undefined;
  const visibleCategories = categories.filter(
    ([name]) => !guidedCategory || name === guidedCategory,
  );
  const localCategory = !onCategoryChange && !!onPickSite;
  const [projectCategory, setProjectCategory] = useToolState<
    (typeof categories)[number][0]
  >(localCategory ? "project.category" : undefined, "BUILD_GENERATORS");
  const active =
    guidedCategory ??
    (introductoryChoices
      ? "BUILD_GENERATORS"
      : visibleCategories.find(
          ([name]) =>
            name === (localCategory ? projectCategory : (category ?? card)),
        )?.[0] || "BUILD_GENERATORS");
  const gesture = React.useRef<{ id: number; x: number; y: number } | null>(
    null,
  );
  const changeCategory = (name: (typeof categories)[number][0]) => {
    if (onCategoryChange) {
      onCategoryChange(name);
      return;
    }
    if (localCategory) {
      setProjectCategory(name);
      return;
    }
    dispatch(
      navigate({
        name,
        dontRemember: true,
        replaceCurrentCard: true,
      }),
    );
  };

  return (
    <div className="flexContainer screenCatalog buildFacilities">
      <header className="constructionHeader">
        {!introductoryChoices && (
          <Tabs
            key={visibleCategories.length}
            className="constructionTabs"
            value={active}
            variant="fullWidth"
            // Equal tabs let the indicator follow resize without animating measured pixels.
            slotProps={{
              indicator: {
                style: {
                  left: 0,
                  width: `${100 / visibleCategories.length}%`,
                  transform: `translateX(${visibleCategories.findIndex(([name]) => name === active) * 100}%)`,
                },
              },
            }}
            aria-label="Build categories"
            onChange={(_event, value) => changeCategory(value)}
          >
            {visibleCategories.map(([name, label, className]) => (
              <Tab
                key={name}
                id={`tab-${name}`}
                aria-controls={`panel-${name}`}
                value={name}
                label={label}
                className={`button-build${className}`}
              />
            ))}
          </Tabs>
        )}
      </header>
      <div
        role="tabpanel"
        id={`panel-${active}`}
        aria-labelledby={introductoryChoices ? undefined : `tab-${active}`}
        aria-label={introductoryChoices ? "Generators" : undefined}
        className="constructionPanel"
        style={{ touchAction: "pan-y pinch-zoom" }}
        onTouchStart={(event) => {
          gesture.current = null;
          if (
            introductoryChoices ||
            event.touches.length !== 1 ||
            (event.target as Element).closest(
              ".constructionHeader, .manual-popover, .MuiSlider-root, button:not(.manual-link), input, select, [role='slider']",
            )
          )
            return;
          const touch = event.touches[0];
          gesture.current = {
            id: touch.identifier,
            x: touch.clientX,
            y: touch.clientY,
          };
        }}
        onTouchMove={(event) => {
          const start = gesture.current;
          if (!start) return;
          const touch = event.touches[0];
          if (
            event.touches.length !== 1 ||
            Math.abs(touch.clientY - start.y) >
              Math.max(12, Math.abs(touch.clientX - start.x))
          )
            gesture.current = null;
        }}
        onTouchCancel={() => {
          gesture.current = null;
        }}
        onTouchEnd={(event) => {
          const start = gesture.current;
          gesture.current = null;
          if (!start || event.touches.length) return;
          const touch = Array.from(event.changedTouches).find(
            (touch) => touch.identifier === start.id,
          );
          if (!touch) return;
          const dx = touch.clientX - start.x;
          const dy = touch.clientY - start.y;
          if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
          const index = visibleCategories.findIndex(
            ([name]) => name === active,
          );
          const next = visibleCategories[index + (dx < 0 ? 1 : -1)];
          if (next) changeCategory(next[0]);
        }}
      >
        {active === "BUILD_GENERATORS" && (
          <BuildGeneratorsContainer
            onPickSite={onPickSite}
            tileId={tileId}
            buildGuide={buildGuide}
          />
        )}
        {active === "BUILD_STORAGE" && (
          <BuildStorageContainer
            onPickSite={onPickSite}
            tileId={tileId}
            buildGuide={buildGuide}
          />
        )}
      </div>
    </div>
  );
}

export default React.memo(BuildFacilities);
