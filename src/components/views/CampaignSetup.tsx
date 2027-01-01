import { useState } from "react";
import { Box, Button, Stack, Typography } from "@mui/material";
import {
  LEGACY_GENERATIONS,
  legacyGenerationTitle,
} from "../../data/LegacyCampaign";
import { DifficultyType } from "../../Types";
import DifficultyPicker from "../base/DifficultyPicker";
import { ScenarioDossier, SoloStartControls } from "../base/ScenarioDossier";
import type { UtilityLogoId, UtilityColor } from "../../data/UtilityLogos";
import ScreenPage from "../base/ScreenPage";
import ScenarioLeaderboard from "../base/ScenarioLeaderboard";
import { LEGACY_CAMPAIGN_ID } from "../../data/LegacyCampaign";

export interface CampaignSetupProps {
  difficulty: DifficultyType;
  uid?: string;
  unlockedThrough?: DifficultyType;
  activeGeneration?: number;
  busy?: boolean;
  onDifficulty: (difficulty: DifficultyType) => void;
  onStart: (utilityLogo?: UtilityLogoId, utilityColor?: UtilityColor) => void;
  onBack: () => void;
  onResume?: () => void;
}

export default function CampaignSetup({
  difficulty,
  uid,
  unlockedThrough,
  activeGeneration,
  busy,
  onDifficulty,
  onStart,
  onBack,
  onResume,
}: CampaignSetupProps): React.JSX.Element {
  const [utilityColor, setUtilityColor] = useState<UtilityColor>();
  const [utilityLogo, setUtilityLogo] = useState<UtilityLogoId>();
  return (
    <ScreenPage
      title="Game details"
      titleComponent="div"
      onBack={onBack}
      className="campaignSetup"
      controllerEntry=".scenarioStartButton:not([disabled])"
    >
      <div className="scrollable">
        <Stack className="campaignSetupContent" spacing={3}>
          <ScenarioDossier
            title="Legacy campaign"
            icon="coal"
            subtitle="One utility. Nine generations."
            summary="Inspired by Northern California history."
            secondary={
              onResume && (
                <Button
                  disabled={busy}
                  onClick={() => onStart(utilityLogo, utilityColor)}
                >
                  Start new campaign
                </Button>
              )
            }
          >
            <div className="difficultyPicker">
              <DifficultyPicker
                value={difficulty}
                onChange={onDifficulty}
                variant="toggle"
                showDescription
                readOnly={busy}
                unlockedThrough={unlockedThrough}
              />
            </div>
            <SoloStartControls
              logo={utilityLogo}
              utilityColor={utilityColor}
              onColor={setUtilityColor}
              onLogo={setUtilityLogo}
              busy={busy}
              onStart={onResume ?? (() => onStart(utilityLogo, utilityColor))}
            >
              {onResume && activeGeneration !== undefined
                ? `Resume term ${activeGeneration + 1}`
                : "Start campaign"}
            </SoloStartControls>
          </ScenarioDossier>
          <Box
            component="section"
            className="campaignTerms"
            aria-labelledby="campaign-terms-title"
          >
            <Typography
              id="campaign-terms-title"
              component="h2"
              variant="subtitle1"
              sx={{ mb: 1 }}
            >
              Your CEO terms
            </Typography>
            <Box component="ol" aria-label="Campaign generations" role="list">
              {LEGACY_GENERATIONS.map((generation) => (
                <Box
                  component="li"
                  key={generation.scenarioId}
                  aria-current={
                    onResume && activeGeneration === generation.index
                      ? "step"
                      : undefined
                  }
                >
                  <span aria-hidden="true">{generation.index + 1}</span>
                  <Typography>{legacyGenerationTitle(generation)}</Typography>
                </Box>
              ))}
            </Box>
          </Box>
          <ScenarioLeaderboard
            scenarioId={LEGACY_CAMPAIGN_ID}
            difficulty={difficulty}
            unlockedThrough={unlockedThrough}
            uid={uid}
            emptyMessage="Complete all nine terms to join the leaderboard"
          />
        </Stack>
      </div>
    </ScreenPage>
  );
}
