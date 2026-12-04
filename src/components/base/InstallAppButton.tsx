import {
  BeforeInstallPromptEvent,
  getPendingInstallPrompt,
} from "../../InstallPromptEvent";
import * as React from "react";
import { Button, Typography } from "@mui/material";
import AppIcon from "./AppIcon";
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/csr/DownloadSimple";
import InfoDialog from "./InfoDialog";
import MenuIconButton from "./MenuIconButton";
import { isInstalledWebApp } from "../../InstalledApp";
import {
  getPlayedScenarioIds,
  getStorageNumber,
  removeStorageKey,
  setStorageKeyValue,
} from "../../LocalStorage";

interface InstallContextType {
  installPrompt?: BeforeInstallPromptEvent;
  installed: boolean;
  isIos: boolean;
  isIosSafari: boolean;
  snoozed: boolean;
  requestInstall: () => Promise<void>;
  snooze: () => void;
}

const InstallContext = React.createContext<InstallContextType>({
  installed: false,
  isIos: false,
  isIosSafari: false,
  snoozed: false,
  requestInstall: async () => undefined,
  snooze: () => undefined,
});

/** Whether this visit can currently offer a real install action. */
export function useCanInstallApp(afterMilestone = false): boolean {
  const install = React.useContext(InstallContext);
  const [repeatVisit] = React.useState(() => {
    try {
      let visits = getStorageNumber(INSTALL_VISITS_KEY, 0);
      if (!sessionStorage.getItem(INSTALL_VISIT_COUNTED_KEY)) {
        visits += 1;
        // Mark the session first so a failed session write cannot inflate the count.
        sessionStorage.setItem(INSTALL_VISIT_COUNTED_KEY, "1");
        setStorageKeyValue(INSTALL_VISITS_KEY, visits);
      }
      return visits > 1;
    } catch {
      // Install suggestions are optional when browser storage is unavailable.
      return false;
    }
  });
  const iosEligible =
    afterMilestone || repeatVisit || getPlayedScenarioIds().length > 0;

  return (
    !install.installed &&
    !install.snoozed &&
    Boolean(install.installPrompt || (install.isIos && iosEligible))
  );
}

const INSTALL_SNOOZE_KEY = "installPromptSnoozedAt";
const INSTALL_VISITS_KEY = "installVisits";
const INSTALL_VISIT_COUNTED_KEY = "installVisitCounted";
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

function iosDevice(): boolean {
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export function InstallPromptProvider(props: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [installPrompt, setInstallPrompt] = React.useState<
    BeforeInstallPromptEvent | undefined
  >(getPendingInstallPrompt);
  const [installed, setInstalled] = React.useState(isInstalledWebApp);
  const [snoozed, setSnoozed] = React.useState(() => {
    try {
      const dismissed = getStorageNumber(INSTALL_SNOOZE_KEY, 0);
      return Date.now() - dismissed < SNOOZE_MS;
    } catch {
      return false;
    }
  });
  const isIos = iosDevice();
  const isIosSafari =
    isIos &&
    /Safari/.test(navigator.userAgent) &&
    !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);

  React.useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(undefined);
      setInstalled(true);
      removeStorageKey(INSTALL_SNOOZE_KEY);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const snooze = React.useCallback(() => {
    setStorageKeyValue(INSTALL_SNOOZE_KEY, Date.now());
    setSnoozed(true);
  }, []);

  const requestInstall = React.useCallback(async () => {
    if (!installPrompt) {
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    setInstallPrompt(undefined);
    if (choice.outcome === "dismissed") {
      snooze();
    }
  }, [installPrompt, snooze]);

  return (
    <InstallContext.Provider
      value={{
        installPrompt,
        installed,
        isIos,
        isIosSafari,
        snoozed,
        requestInstall,
        snooze,
      }}
    >
      {props.children}
    </InstallContext.Provider>
  );
}

export default function InstallAppButton(props: {
  label?: string;
  "aria-label"?: string;
  afterMilestone?: boolean;
  showIcon?: boolean;
  iconOnly?: boolean;
}): React.JSX.Element | null {
  const install = React.useContext(InstallContext);
  const [instructionsOpen, setInstructionsOpen] = React.useState(false);
  const visible = useCanInstallApp(props.afterMilestone);

  if (!visible) {
    return null;
  }

  const onInstall = async () => {
    if (install.installPrompt) {
      await install.requestInstall();
    } else {
      setInstructionsOpen(true);
    }
  };

  return (
    <>
      {props.iconOnly ? (
        <MenuIconButton
          label={props["aria-label"] || props.label || "Install app"}
          onClick={onInstall}
        >
          <AppIcon glyph={DownloadSimpleIcon} />
        </MenuIconButton>
      ) : (
        <Button
          variant="text"
          color="primary"
          aria-label={props["aria-label"]}
          startIcon={
            props.showIcon !== false && <AppIcon glyph={DownloadSimpleIcon} />
          }
          onClick={onInstall}
        >
          {props.label || "Install app"}
        </Button>
      )}
      <InfoDialog
        open={instructionsOpen}
        onClose={() => setInstructionsOpen(false)}
        titleId="install-instructions-title"
        title="Add Electrify to your Home Screen"
        actions={
          <>
            <Button
              onClick={() => {
                install.snooze();
                setInstructionsOpen(false);
              }}
            >
              Not now
            </Button>
            <Button
              variant="contained"
              onClick={() => setInstructionsOpen(false)}
            >
              Got it
            </Button>
          </>
        }
      >
        <Typography>
          {install.isIosSafari
            ? "In Safari, tap Share, choose Add to Home Screen, turn on Open as Web App, then tap Add."
            : "Open this page in Safari, then tap Share and Add to Home Screen. iPhone and iPad browsers can only install web apps through Safari."}
        </Typography>
      </InfoDialog>
    </>
  );
}
