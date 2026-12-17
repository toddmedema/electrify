import * as React from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Divider,
  Paper,
  Select,
  Slider,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { Tooltip } from "../base/ThemedTooltip";
import { ChevronDownGlyph } from "../base/Glyphs";
import {
  ClockType,
  SettingsType,
  ScreenEdgePaddingType,
  ThemeChoiceType,
  UnitSystemType,
} from "../../Types";
import {
  INTERFACE_SCALES,
  interfaceScaleLabel,
  normalizeInterfaceScale,
} from "../../InterfaceScale";
import {
  SCREEN_EDGE_PADDINGS,
  normalizeScreenEdgePadding,
} from "../../ScreenEdgePadding";
import {
  controllerReplacesPointer,
  useControllerInput,
} from "../../desktop/InputPresentation";
import { UNIT_SYSTEMS, UNIT_SYSTEM_LABELS } from "../../helpers/Units";
import { THEME_CHOICES, THEME_LABELS } from "../../Theme";
import KeyboardShortcuts, { SHORTCUTS } from "../base/KeyboardShortcuts";
import ScreenPage from "../base/ScreenPage";
import SignInButtons from "../base/SignInButtons";
import InstallAppButton, { useCanInstallApp } from "../base/InstallAppButton";
import { APP_VERSION } from "../../AppVersion";
import { clearAppCache } from "../../helpers/Cache";
import { getDesktop, isDesktopApp } from "../../Desktop";
import { useDesktopState } from "../../DesktopState";
import { restoreMenuFocus, useMenuKeys } from "../base/useMenuKeys";
import ConfirmDialog from "../base/ConfirmDialog";
import SettingRow from "../base/SettingRow";

const pairedChoiceSx = {
  width: { xs: "100%", sm: "auto" },
  "& .MuiToggleButton-root": {
    flex: { xs: 1, sm: "0 0 auto" },
    minWidth: { sm: 112 },
    textTransform: "none",
  },
};
const CreditsDialog = React.lazy(() => import("../base/CreditsDialog"));
const DesktopDisplaySettings =
  process.env.REACT_APP_DESKTOP === "true"
    ? React.lazy(() => import("../base/DesktopDisplaySettings"))
    : () => null;
const DesktopFeedbackSettings =
  process.env.REACT_APP_DESKTOP === "true"
    ? React.lazy(() => import("../base/DesktopFeedbackSettings"))
    : () => null;

export interface StateProps {
  settings: SettingsType;
  loggedIn: boolean;
  // The leaderboard name, when one has been claimed
  displayName?: string;
}

export interface DispatchProps {
  onLogout: () => void;
  onChangeName: () => void;
  onAudioChange: (change: boolean) => void;
  onMusicVolumeChange: (change: number) => void;
  onSoundEffectsVolumeChange: (change: number) => void;
  onUnitsChange: (change: UnitSystemType) => void;
  onThemeChange: (change: ThemeChoiceType) => void;
  onHighQualityGraphicsChange: (enabled: boolean) => void;
  onReduceMotionChange: (enabled: boolean) => void;
  onClockTypeChange: (change: ClockType) => void;
  onCompletionPauseChange: (enabled: boolean) => void;
  onInterfaceScaleChange: (change: number) => void;
  onScreenEdgePaddingChange: (change: ScreenEdgePaddingType) => void;
  onBack: () => void;
}

export interface Props extends StateProps, DispatchProps {}

interface SettingsGroupProps {
  id: string;
  title: string;
  children: React.ReactNode;
}

function SettingsGroup({
  id,
  title,
  children,
}: SettingsGroupProps): React.JSX.Element {
  return (
    <Box component="section" className="settingsGroup" aria-labelledby={id}>
      <Typography
        id={id}
        component="h2"
        variant="overline"
        className="sectionLabel"
      >
        {title}
      </Typography>
      <Paper variant="outlined" className="groupedList">
        {children}
      </Paper>
    </Box>
  );
}

function VolumeSlider(props: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}): React.JSX.Element {
  const value = Math.round(props.value * 100);
  return (
    <Box
      className="settingsKeyboardRow"
      sx={{
        display: "grid",
        gridTemplateColumns: {
          xs: "64px minmax(0, 1fr) 42px",
          sm: "140px minmax(0, 1fr) 46px",
        },
        alignItems: "center",
        gap: 1.5,
        minHeight: 48,
        px: 2,
      }}
    >
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        {props.label}
      </Typography>
      <Slider
        aria-label={`${props.label} volume`}
        getAriaValueText={(sliderValue: number) => `${sliderValue} percent`}
        value={value}
        onChange={(_e: Event, sliderValue: number | number[]) =>
          props.onChange((sliderValue as number) / 100)
        }
      />
      <Typography
        variant="body2"
        color="text.secondary"
        aria-hidden="true"
        sx={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}
      >
        {value}%
      </Typography>
    </Box>
  );
}

export default function Settings(props: Props): React.JSX.Element {
  const [creditsOpen, setCreditsOpen] = React.useState(false);
  const [clearCacheOpen, setClearCacheOpen] = React.useState(false);
  const [online, setOnline] = React.useState(() => navigator.onLine);
  React.useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const canInstallApp = useCanInstallApp();
  const desktopApp = process.env.REACT_APP_DESKTOP === "true" && isDesktopApp();
  const desktop = useDesktopState();
  const controllerInput = useControllerInput();
  const onBack = () => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    props.onBack();
    // Card transitions replace the button that opened Settings. Once the previous card is back,
    // return keyboard users to its stable replacement instead of leaving focus on <body>.
    restoreMenuFocus("[data-settings-trigger]");
  };
  const menuKeys = useMenuKeys(true, onBack);

  return (
    <ScreenPage
      className="keyboardMenu"
      id="gameCard"
      {...menuKeys}
      title="Settings"
      onBack={onBack}
    >
      <Box
        className="scrollable"
        sx={{
          width: "100%",
          boxSizing: "border-box",
          overflowY: "auto",
        }}
      >
        <Stack
          spacing={2.5}
          sx={{
            width: "100%",
            pt: { xs: 2, sm: 3 },
            pb: "max(24px, env(safe-area-inset-bottom))",
            boxSizing: "border-box",
          }}
        >
          <SettingsGroup id="display-settings" title="Display">
            <Stack divider={<Divider flexItem />}>
              <SettingRow
                label="Appearance"
                description={
                  props.settings.theme === "system"
                    ? "Uses your device setting."
                    : undefined
                }
                stackOnMobile
              >
                <ToggleButtonGroup
                  exclusive
                  size="small"
                  value={props.settings.theme}
                  aria-label="Appearance"
                  onChange={(
                    _e: React.MouseEvent<HTMLElement>,
                    value: ThemeChoiceType | null,
                  ) => value && props.onThemeChange(value)}
                  sx={{
                    width: { xs: "100%", sm: "auto" },
                    "& .MuiToggleButton-root": {
                      flex: { xs: 1, sm: "0 0 auto" },
                      minWidth: { sm: 76 },
                      px: { xs: 1, sm: 1.5 },
                      textTransform: "none",
                    },
                  }}
                >
                  {THEME_CHOICES.map((choice: ThemeChoiceType) => (
                    <ToggleButton value={choice} key={choice}>
                      {choice === "system" ? "System" : THEME_LABELS[choice]}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
              </SettingRow>

              <SettingRow label="Graphics quality" stackOnMobile>
                <ToggleButtonGroup
                  exclusive
                  size="small"
                  value={props.settings.highQualityGraphics ? "high" : "low"}
                  aria-label="Graphics quality"
                  onChange={(
                    _event: React.MouseEvent<HTMLElement>,
                    value: "low" | "high" | null,
                  ) =>
                    value && props.onHighQualityGraphicsChange(value === "high")
                  }
                  sx={pairedChoiceSx}
                >
                  <ToggleButton value="low">Low</ToggleButton>
                  <ToggleButton value="high">High</ToggleButton>
                </ToggleButtonGroup>
              </SettingRow>

              <SettingRow
                label="Reduce motion"
                description="Stops the home screen background animation."
              >
                <Switch
                  color="primary"
                  slotProps={{ input: { "aria-label": "Reduce motion" } }}
                  checked={props.settings.reduceMotion ?? false}
                  onChange={(_, enabled) => props.onReduceMotionChange(enabled)}
                />
              </SettingRow>

              <SettingRow label="Interface scale" stackOnMobile>
                <Select
                  native
                  value={normalizeInterfaceScale(props.settings.interfaceScale)}
                  inputProps={{ "aria-label": "Interface scale" }}
                  onChange={(event) =>
                    props.onInterfaceScaleChange(Number(event.target.value))
                  }
                  sx={{ width: { xs: "100%", sm: "auto" }, minWidth: "7rem" }}
                >
                  {[
                    ...new Set<number>([
                      ...INTERFACE_SCALES,
                      normalizeInterfaceScale(props.settings.interfaceScale),
                    ]),
                  ]
                    .sort((a, b) => a - b)
                    .map((scale) => (
                      <option value={scale} key={scale}>
                        {interfaceScaleLabel(scale)}
                      </option>
                    ))}
                </Select>
              </SettingRow>
            </Stack>
            {desktopApp && (
              <React.Suspense
                fallback={
                  <Typography sx={{ p: 2 }}>
                    Loading display settings…
                  </Typography>
                }
              >
                <DesktopDisplaySettings />
              </React.Suspense>
            )}
            <Accordion
              disableGutters
              elevation={0}
              sx={{ "&:before": { display: "none" } }}
            >
              <AccordionSummary
                expandIcon={<ChevronDownGlyph />}
                aria-controls="advanced-display-settings"
                id="advanced-display-toggle"
              >
                <Typography sx={{ fontWeight: 600 }}>
                  Advanced display
                </Typography>
              </AccordionSummary>
              <AccordionDetails id="advanced-display-settings" sx={{ p: 0 }}>
                <SettingRow
                  label="Screen-edge padding"
                  description="Moves the interface away from screen edges if your display crops them. Saved on this device."
                  stackOnMobile
                >
                  <ToggleButtonGroup
                    exclusive
                    size="small"
                    value={normalizeScreenEdgePadding(
                      props.settings.screenEdgePadding,
                    )}
                    aria-label="Screen-edge padding"
                    onChange={(_event, value: ScreenEdgePaddingType | null) =>
                      value !== null && props.onScreenEdgePaddingChange(value)
                    }
                    sx={{
                      width: { xs: "100%", sm: "auto" },
                      "& .MuiToggleButton-root": { flex: 1 },
                    }}
                  >
                    {SCREEN_EDGE_PADDINGS.map((padding) => (
                      <ToggleButton key={padding} value={padding}>
                        {padding}%
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                </SettingRow>
              </AccordionDetails>
            </Accordion>
          </SettingsGroup>

          <SettingsGroup id="preferences-settings" title="Preferences">
            <Stack divider={<Divider flexItem />}>
              <SettingRow label="Sound" description="Music and effects">
                <Switch
                  color="primary"
                  id="sound"
                  slotProps={{ input: { "aria-label": "Sound" } }}
                  checked={!!props.settings.audioEnabled}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                    props.onAudioChange(e.target.checked)
                  }
                />
              </SettingRow>

              {!!props.settings.audioEnabled && (
                <Box>
                  <VolumeSlider
                    label="Music"
                    value={props.settings.musicVolume}
                    onChange={props.onMusicVolumeChange}
                  />
                  <VolumeSlider
                    label="Effects"
                    value={props.settings.soundEffectsVolume}
                    onChange={props.onSoundEffectsVolumeChange}
                  />
                </Box>
              )}
              {desktopApp && (
                <React.Suspense fallback={null}>
                  <DesktopFeedbackSettings kind="vibration" />
                </React.Suspense>
              )}

              <SettingRow
                label="Units"
                description={
                  props.settings.units === "imperial"
                    ? "°F · mph · lb · tons"
                    : "°C · km/h · kg · tonnes"
                }
                stackOnMobile
              >
                <ToggleButtonGroup
                  exclusive
                  size="small"
                  value={props.settings.units}
                  aria-label="Units"
                  onChange={(
                    _e: React.MouseEvent<HTMLElement>,
                    value: UnitSystemType | null,
                  ) => value && props.onUnitsChange(value)}
                  sx={pairedChoiceSx}
                >
                  {UNIT_SYSTEMS.map((system: UnitSystemType) => (
                    <ToggleButton value={system} key={system}>
                      {UNIT_SYSTEM_LABELS[system]}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
              </SettingRow>

              <SettingRow label="Clock type" stackOnMobile>
                <ToggleButtonGroup
                  exclusive
                  size="small"
                  value={props.settings.clockType ?? "analog"}
                  aria-label="Clock type"
                  onChange={(
                    _event: React.MouseEvent<HTMLElement>,
                    value: ClockType | null,
                  ) => value && props.onClockTypeChange(value)}
                  sx={pairedChoiceSx}
                >
                  <ToggleButton value="analog">Analog</ToggleButton>
                  <ToggleButton value="digital">Digital</ToggleButton>
                </ToggleButtonGroup>
              </SettingRow>

              <SettingRow
                label="Auto pause on facility completion"
                description="Pause when a new facility comes online in solo play."
              >
                <Switch
                  color="primary"
                  slotProps={{
                    input: {
                      "aria-label": "Auto pause on facility completion",
                    },
                  }}
                  checked={props.settings.autoPauseOnFacilityCompletion ?? true}
                  onChange={(_, enabled) =>
                    props.onCompletionPauseChange(enabled)
                  }
                />
              </SettingRow>
            </Stack>
          </SettingsGroup>

          <SettingsGroup
            id="leaderboard-settings"
            title={desktopApp ? "Steam" : "Leaderboard"}
          >
            {desktopApp ? (
              <Stack divider={<Divider flexItem />}>
                <SettingRow
                  label={desktop?.steam.displayName || "Steam player"}
                  description={
                    desktop?.steam.available
                      ? desktop.steam.online
                        ? "Steam is connected. Scores use your Steam profile name."
                        : "Steam is offline. Play and save on this device."
                      : "Steam is unavailable. Play and save on this device. Launch through Steam to connect."
                  }
                  stackOnMobile
                >
                  <Button
                    variant="outlined"
                    disabled={!desktop?.steam.online}
                    onClick={() =>
                      void getDesktop()
                        ?.openFriends()
                        .catch(() => undefined)
                    }
                  >
                    Steam friends
                  </Button>
                </SettingRow>
                <React.Suspense fallback={null}>
                  <DesktopFeedbackSettings
                    kind="timeline"
                    timelineSupported={desktop?.steam.timelineSupported}
                  />
                </React.Suspense>
              </Stack>
            ) : (
              <>
                <SettingRow
                  label={props.loggedIn ? "Leaderboard name" : "Public profile"}
                  description={
                    props.loggedIn
                      ? props.displayName
                        ? props.displayName
                        : "Choose a public name for your scores."
                      : "Sign in to post scores under a public name."
                  }
                  stackOnMobile
                >
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    sx={{
                      width: { xs: "100%", sm: "auto" },
                      flexWrap: "wrap",
                      "& .MuiButton-root": {
                        flex: props.loggedIn
                          ? { xs: "1 1 140px", sm: "0 0 auto" }
                          : "0 0 auto",
                      },
                    }}
                  >
                    {props.loggedIn ? (
                      <>
                        <Button variant="outlined" onClick={props.onChangeName}>
                          {props.displayName ? "Edit name" : "Choose a name"}
                        </Button>
                        <Button variant="text" onClick={props.onLogout}>
                          Sign out
                        </Button>
                      </>
                    ) : (
                      <SignInButtons />
                    )}
                  </Stack>
                </SettingRow>
              </>
            )}
          </SettingsGroup>

          {!desktopApp && canInstallApp && (
            <SettingsGroup id="app-settings" title="Install Electrify">
              <SettingRow
                label="Install app"
                description="Play full screen and offline."
              >
                <InstallAppButton label="Install" />
              </SettingRow>
            </SettingsGroup>
          )}

          {!(controllerInput && controllerReplacesPointer()) && (
            <SettingsGroup id="keyboard-settings" title="Keyboard shortcuts">
              <Accordion
                disableGutters
                elevation={0}
                sx={{
                  "&::before": { display: "none" },
                  backgroundColor: "transparent",
                }}
              >
                <AccordionSummary
                  expandIcon={<ChevronDownGlyph className="rowChevron" />}
                  aria-controls="keyboard-shortcuts-content"
                  id="keyboard-shortcuts-summary"
                  sx={{ minHeight: 56, px: 2 }}
                >
                  <Typography sx={{ fontWeight: 600 }}>
                    View {SHORTCUTS.length} shortcuts
                  </Typography>
                </AccordionSummary>
                <AccordionDetails
                  id="keyboard-shortcuts-content"
                  sx={{ px: 2, pt: 0 }}
                >
                  <KeyboardShortcuts />
                </AccordionDetails>
              </Accordion>
            </SettingsGroup>
          )}

          <Stack
            component="footer"
            direction="row"
            spacing={0}
            useFlexGap
            sx={{
              alignItems: "center",
              justifyContent: "center",
              flexWrap: "wrap",
              color: "text.secondary",
              "& .MuiButton-root": {
                color: "text.secondary",
                fontSize: "0.75rem",
                px: 0.5,
                minWidth: 0,
                whiteSpace: "nowrap",
              },
            }}
          >
            {desktopApp ? (
              <Typography variant="caption" sx={{ px: 0.5 }}>
                {APP_VERSION}
              </Typography>
            ) : (
              <Tooltip title="Clear cache and reload" describeChild>
                <Button
                  variant="text"
                  size="small"
                  onClick={() => setClearCacheOpen(true)}
                >
                  {APP_VERSION}
                </Button>
              </Tooltip>
            )}
            <Button
              variant="text"
              size="small"
              onClick={() => setCreditsOpen(true)}
            >
              Credits and licenses
            </Button>
            <Button
              component="a"
              href="https://github.com/toddmedema/electrify"
              target="_blank"
              rel="noreferrer"
              variant="text"
              size="small"
            >
              GitHub
            </Button>
          </Stack>
          <ConfirmDialog
            open={clearCacheOpen}
            destructive
            title="Clear cache and reload?"
            confirmLabel="Clear and reload"
            confirmDisabled={!online}
            onCancel={() => setClearCacheOpen(false)}
            onConfirm={() => {
              setClearCacheOpen(false);
              void clearAppCache();
            }}
          >
            <Typography>
              Downloaded game files are removed and the page reloads. You need
              an internet connection to load the game again. Saved games are
              kept.
            </Typography>
            {!online && (
              <Typography sx={{ mt: 1 }}>
                You're offline. Reconnect before clearing the cache.
              </Typography>
            )}
          </ConfirmDialog>
          {creditsOpen && (
            <React.Suspense fallback={null}>
              <CreditsDialog onClose={() => setCreditsOpen(false)} />
            </React.Suspense>
          )}
        </Stack>
      </Box>
    </ScreenPage>
  );
}
