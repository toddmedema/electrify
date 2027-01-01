import AppIcon from "../base/AppIcon";
import { LockIcon } from "@phosphor-icons/react/dist/csr/Lock";
import { difficultyLockReason } from "../../achievements/DifficultyUnlocks";
import { activeScenario } from "../../helpers/GameSelectors";
import * as React from "react";
import { Button, SvgIcon, Typography } from "@mui/material";
import ScreenPage from "../base/ScreenPage";
import { CaretRightIcon } from "@phosphor-icons/react/dist/csr/CaretRight";
import VictoryConditionsDialog from "../base/VictoryConditionsDialog";
import ConceptIcon from "../base/ConceptIcon";
import { DIFFICULTY_LABELS, MONTHS } from "../../Constants";
import DifficultyPicker from "../base/DifficultyPicker";
import { getScenario } from "../../data/Scenarios";
import { getScenarioLocation } from "../../helpers/Locations";
import { prefetchLocationWeather } from "../../OfflineWeatherData";
import CoopBrowseBar, {
  CoopStartButton,
  type FirstYearStatus,
} from "../base/CoopBrowseBar";
import {
  ChallengeInvitation,
  CoopSelectionType,
  DifficultyType,
  GameType,
  LocationType,
  ScenarioType,
} from "../../Types";

import { formatRankedScore } from "../../helpers/SummaryFormat";
import { reliabilityRuleText } from "../../helpers/ObjectiveGoalCopy";
import ScenarioLeaderboard from "../base/ScenarioLeaderboard";
import { ScenarioDossier, SoloStartControls } from "../base/ScenarioDossier";
import type { UtilityLogoId, UtilityColor } from "../../data/UtilityLogos";

export interface StateProps {
  challenge?: ChallengeInvitation;
  onContinue?: () => void;
  game: GameType;
  unlockedThrough?: DifficultyType;
  uid?: string;
  /** Choosing with a co-op lobby: the host starts for everyone; guests mark Ready. */
  coop?: CoopSelectionType;
  /** The shared first-year forecast, for the bar's setup line and the Ready gate. */
  firstYear?: FirstYearStatus;
}

export interface DispatchProps {
  onBack: () => void;
  onDelta: (delta: Partial<GameType>) => void;
  onStart: (
    scenarioId: number,
    utilityLogo?: UtilityLogoId,
    utilityColor?: UtilityColor,
  ) => void;
}

interface State {
  scenario: ScenarioType | null;
  location: LocationType | null;
  victoryDialogOpen?: boolean;
  utilityLogo?: UtilityLogoId;
  utilityColor?: UtilityColor;
}

export interface Props extends StateProps, DispatchProps {}

export default class NewGameDetails extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    const scenario = activeScenario(props.game) || null;
    this.state = { scenario, location: getScenarioLocation(scenario) || null };
  }

  public componentDidMount() {
    if (this.state.location) void prefetchLocationWeather(this.state.location);
  }

  public componentDidUpdate(prevProps: Props) {
    if (this.props.game.scenarioId !== prevProps.game.scenarioId) {
      const scenario =
        getScenario(
          this.props.game.scenarioId,
          this.props.game.customScenario,
        ) || null;
      this.setState({
        scenario,
        location: getScenarioLocation(scenario) || null,
        utilityLogo: undefined,
        utilityColor: undefined,
      });
    }
  }

  public render() {
    const {
      onBack,
      onDelta,
      onStart,
      game,
      uid,
      challenge,
      onContinue,
      coop,
      firstYear,
    } = this.props;
    const { scenario, location, victoryDialogOpen, utilityLogo } = this.state;

    const toggleVictoryDialog = (e: React.SyntheticEvent) => {
      this.setState({ victoryDialogOpen: !victoryDialogOpen });
      e.stopPropagation();
    };

    if (!scenario || !location) {
      return (
        <ScreenPage title="Unknown scenario or location" onBack={onBack} />
      );
    }

    const challengeLock =
      challenge && this.props.unlockedThrough
        ? difficultyLockReason(game.difficulty, this.props.unlockedThrough)
        : undefined;
    const endYear =
      scenario.startingYear +
      Math.floor(
        ((scenario.startingMonth ?? 1) - 1 + scenario.durationMonths - 1) / 12,
      );
    return (
      <ScreenPage
        id="listCard"
        controllerEntry=".scenarioStartButton:not([disabled])"
        title={challenge ? "Friend challenge" : "Game details"}
        titleComponent="div"
        onBack={onBack}
      >
        <CoopBrowseBar coop={coop} firstYear={firstYear} />
        <div className="scrollable">
          <ScenarioDossier
            title={scenario.name}
            icon={scenario.icon}
            summary={scenario.summary}
            subtitle={
              <>
                {/* Only the regular Phosphor MapPin is used here. Importing it ships all
                    six weights. See public/PhosphorIcons.LICENSE.txt. */}
                <SvgIcon
                  fontSize="inherit"
                  viewBox="0 0 256 256"
                  width="1em"
                  height="1em"
                  fill="currentColor"
                >
                  <path d="M128,64a40,40,0,1,0,40,40A40,40,0,0,0,128,64Zm0,64a24,24,0,1,1,24-24A24,24,0,0,1,128,128Zm0-112a88.1,88.1,0,0,0-88,88c0,31.4,14.51,64.68,42,96.25a254.19,254.19,0,0,0,41.45,38.3,8,8,0,0,0,9.18,0A254.19,254.19,0,0,0,174,200.25c27.45-31.57,42-64.85,42-96.25A88.1,88.1,0,0,0,128,16Zm0,206c-16.53-13-72-60.75-72-118a72,72,0,0,1,144,0C200,161.23,144.53,209,128,222Z" />
                </SvgIcon>
                <span>
                  {location.name} ·{" "}
                  {scenario.startingMonth
                    ? `${MONTHS[scenario.startingMonth - 1]} `
                    : ""}
                  {scenario.startingYear}–
                  {scenario.startingMonth
                    ? `${MONTHS[(scenario.startingMonth - 1 + scenario.durationMonths - 1) % 12]} `
                    : ""}
                  {endYear}
                </span>
              </>
            }
            briefing={
              <div className="scenarioBriefing">
                {scenario.threat && (
                  <div className="scenarioWatchOut" role="note">
                    <ConceptIcon concept="danger" fontSize="small" />
                    <div>
                      <Typography variant="overline" component="div">
                        Watch out
                      </Typography>
                      <Typography variant="body2">{scenario.threat}</Typography>
                    </div>
                  </div>
                )}
                <Button
                  className="scenarioGoals"
                  startIcon={
                    <ConceptIcon concept="goal" color="inherit" decorative />
                  }
                  endIcon={<AppIcon glyph={CaretRightIcon} />}
                  onClick={toggleVictoryDialog}
                >
                  Goals and scoring
                </Button>
              </div>
            }
            secondary={
              onContinue &&
              !coop && <Button onClick={onContinue}>Continue saved game</Button>
            }
          >
            {challenge ? (
              <div className="difficultyPicker">
                <Typography variant="body1">
                  <strong>
                    Friend’s score: {formatRankedScore(challenge.target)}
                  </strong>
                </Typography>
                <Typography variant="body2">
                  {DIFFICULTY_LABELS[game.difficulty]} · New run
                </Typography>
              </div>
            ) : (
              <div className="difficultyPicker">
                <DifficultyPicker
                  scenario={scenario}
                  variant="toggle"
                  showDescription
                  value={game.difficulty}
                  onChange={(difficulty) => onDelta({ difficulty })}
                  readOnly={coop?.role === "guest"}
                  unlockedThrough={this.props.unlockedThrough}
                />
              </div>
            )}
            {challengeLock && (
              <Typography role="status" variant="body2" color="text.secondary">
                <AppIcon
                  glyph={LockIcon}
                  fontSize="small"
                  sx={{ verticalAlign: "middle", mr: 0.5 }}
                />
                {challengeLock}
              </Typography>
            )}
            {this.props.challenge && (
              <Typography variant="body2" color="text.secondary">
                {reliabilityRuleText(game.difficulty, scenario)}
              </Typography>
            )}
            {coop ? (
              <CoopStartButton
                className="scenarioStartButton"
                coop={coop}
                firstYear={firstYear}
                onStart={() => onStart(scenario.id)}
              />
            ) : (
              <SoloStartControls
                logo={utilityLogo}
                utilityColor={this.state.utilityColor}
                onColor={(utilityColor) => this.setState({ utilityColor })}
                onLogo={(logo) => this.setState({ utilityLogo: logo })}
                locked={!!challengeLock}
                onStart={() =>
                  onStart(scenario.id, utilityLogo, this.state.utilityColor)
                }
              >
                {challenge ? "Start challenge" : "Start game"}
              </SoloStartControls>
            )}
          </ScenarioDossier>

          <VictoryConditionsDialog
            open={victoryDialogOpen || false}
            onClose={() => this.setState({ victoryDialogOpen: false })}
            title="Goals"
            scenario={scenario}
            difficulty={game.difficulty}
          />

          {!challenge && !coop && (
            <ScenarioLeaderboard
              scenarioId={scenario.id}
              difficulty={game.difficulty}
              unlockedThrough={this.props.unlockedThrough}
              uid={uid}
            />
          )}
        </div>
      </ScreenPage>
    );
  }
}
