import { Button, Typography } from "@mui/material";
import { PlayCircleIcon } from "@phosphor-icons/react/dist/csr/PlayCircle";
import { LockIcon } from "@phosphor-icons/react/dist/csr/Lock";
import AppIcon from "./AppIcon";
import UtilityLogoPicker from "./UtilityLogoPicker";
import type { UtilityColor, UtilityLogoId } from "../../data/UtilityLogos";

export function ScenarioDossier({
  title,
  icon,
  subtitle,
  summary,
  briefing,
  children,
  secondary,
}: {
  title: string;
  icon: string;
  subtitle: React.ReactNode;
  summary?: string;
  briefing?: React.ReactNode;
  children: React.ReactNode;
  secondary?: React.ReactNode;
}) {
  return (
    <section className="scenarioDossier" aria-labelledby="scenario-title">
      <div className="scenarioDossierCopy">
        <header className="scenarioHero">
          <img
            className="scenarioDossierIcon"
            src={`/images/${icon.toLowerCase()}.svg`}
            alt={`${title} icon`}
          />
          <div>
            <Typography id="scenario-title" variant="h5" component="h1">
              {title}
            </Typography>
            <Typography
              variant="overline"
              component="div"
              color="text.secondary"
            >
              {subtitle}
            </Typography>
          </div>
          {summary && <Typography variant="body1">{summary}</Typography>}
        </header>
        {briefing}
        <div className="scenarioStartControls">{children}</div>
        {secondary}
      </div>
    </section>
  );
}

export function SoloStartControls({
  logo,
  onLogo,
  utilityColor,
  onColor,
  busy,
  locked,
  onStart,
  children,
}: {
  logo?: UtilityLogoId;
  utilityColor?: UtilityColor;
  onColor: (color?: UtilityColor) => void;
  onLogo: (logo?: UtilityLogoId) => void;
  busy?: boolean;
  locked?: boolean;
  onStart: () => void;
  children: React.ReactNode;
}) {
  return (
    <>
      <UtilityLogoPicker
        logo={logo}
        utilityColor={utilityColor}
        onColor={(color) => onColor(color ?? undefined)}
        onChange={(value) => onLogo(value ?? undefined)}
        disabled={busy}
      />
      <Button
        className="scenarioStartButton"
        size="large"
        variant="contained"
        color="primary"
        onClick={onStart}
        disabled={busy || locked}
        startIcon={<AppIcon glyph={locked ? LockIcon : PlayCircleIcon} />}
      >
        {children}
      </Button>
    </>
  );
}
