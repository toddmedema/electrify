import { RecordedReview } from "./EvidenceReview";
import DecisionImpactPreview from "./DecisionImpactPreview";
import { formatCustomerCount, formatMoneyConcise } from "../../helpers/Format";
import { useCurrency } from "./CurrencyContext";
import AppIcon from "./AppIcon";
import { CheckCircleIcon } from "@phosphor-icons/react/dist/csr/CheckCircle";
import { XCircleIcon } from "@phosphor-icons/react/dist/csr/XCircle";
import { CircleIcon } from "@phosphor-icons/react/dist/csr/Circle";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import { Tooltip } from "./ThemedTooltip";
import {
  LEGACY_GENERATIONS,
  legacyGenerationTitle,
} from "../../data/LegacyCampaign";
import {
  finishedObjectiveStatusText,
  objectiveGoalText,
  objectiveObservedText,
} from "../../helpers/ObjectivePresentation";
import type { CompiledRuleObjective } from "../../data/ScenarioRules";
import { LegacyCampaignTermType } from "../../Types";

export interface CampaignHandoverProps {
  term: LegacyCampaignTermType;
  nextObjectives: CompiledRuleObjective[];
  busy?: boolean;
  onContinue: () => void;
  onExit: () => void;
}

export default function CampaignHandover({
  term,
  nextObjectives,
  busy,
  onContinue,
  onExit,
}: CampaignHandoverProps): React.JSX.Element {
  const currency = useCurrency();
  const goalText = (objective: CompiledRuleObjective, startingYear: number) =>
    objectiveGoalText(objective, startingYear, 240, 0, currency);
  const next = LEGACY_GENERATIONS[term.generationIndex + 1];
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby="campaign-handover-title"
      slotProps={{
        paper: {
          sx: {
            m: 1.5,
            width: "calc(100% - 24px)",
            maxHeight: "calc(100% - 24px)",
          },
        },
      }}
    >
      <DialogTitle id="campaign-handover-title" sx={{ p: 2, pb: 1 }}>
        Term {term.generationIndex + 1} complete
      </DialogTitle>
      <DialogContent sx={{ px: 2, pb: 3 }}>
        <Box
          component="ul"
          aria-label="Term results"
          sx={{
            listStyle: "none",
            p: 0,
            mt: 2,
            mb: 3,
            display: "grid",
            gap: 1.5,
          }}
        >
          {term.objectiveResults.map((result) => {
            const statusGlyph =
              result.status === "completed"
                ? CheckCircleIcon
                : result.status === "failed"
                  ? XCircleIcon
                  : CircleIcon;
            return (
              <Box
                component="li"
                key={result.id}
                sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}
              >
                <Tooltip title={finishedObjectiveStatusText[result.status]}>
                  <AppIcon
                    glyph={statusGlyph}
                    weight={result.status === "completed" ? "fill" : "regular"}
                    role="img"
                    aria-hidden={false}
                    aria-label={finishedObjectiveStatusText[result.status]}
                    color={
                      result.status === "completed"
                        ? "success"
                        : result.status === "failed"
                          ? "error"
                          : "disabled"
                    }
                    sx={{ fontSize: 20, flexShrink: 0, mt: "1px" }}
                  />
                </Tooltip>
                <Box>
                  <Typography>
                    {goalText(
                      result.objective,
                      LEGACY_GENERATIONS[term.generationIndex].startYear,
                    )}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {objectiveObservedText(result, currency)}
                  </Typography>
                </Box>
              </Box>
            );
          })}
        </Box>
        <DecisionImpactPreview
          label="Term closing balances"
          facts={[
            {
              concept: "money",
              label: "Closing cash",
              value: formatMoneyConcise(term.closingCash, currency),
            },
            {
              concept: "money",
              label: "Debt",
              value: formatMoneyConcise(term.closingDebt, currency),
            },
            {
              concept: "customers",
              label: "Customers",
              value: formatCustomerCount(term.closingCustomers),
            },
          ]}
        />
        <RecordedReview debrief={term.debrief} currency={currency} />
        <Typography component="h3" variant="subtitle1" sx={{ mt: 2 }}>
          Next: {legacyGenerationTitle(next)}
        </Typography>
        <Box
          component="ul"
          aria-label="Next term goals"
          sx={{
            listStyle: "none",
            p: 0,
            mt: 1.5,
            mb: 0,
            display: "grid",
            gap: 1.5,
          }}
        >
          {nextObjectives.map((objective, index) => (
            <Box
              component="li"
              key={objective.id}
              sx={{ display: "flex", gap: 1 }}
            >
              <AppIcon
                glyph={CircleIcon}
                aria-hidden="true"
                sx={{
                  fontSize: 20,
                  flexShrink: 0,
                  mt: "1px",
                  color: "text.secondary",
                }}
              />
              <Typography
                color={index === 0 ? "text.primary" : "text.secondary"}
              >
                {goalText(objective, next.startYear)}
              </Typography>
            </Box>
          ))}
        </Box>
      </DialogContent>
      <DialogActions
        className="campaignHandoverActions"
        sx={{
          p: 2,
          gap: 1,
          "& button": {
            m: "0 !important",
            minHeight: 44,
            whiteSpace: "nowrap",
          },
        }}
      >
        <Button disabled={busy} onClick={onExit}>
          Save &amp; exit
        </Button>
        <Button
          variant="contained"
          disabled={busy}
          onClick={onContinue}
          autoFocus
        >
          Begin next term
        </Button>
      </DialogActions>
    </Dialog>
  );
}
