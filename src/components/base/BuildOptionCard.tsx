import * as React from "react";
import {
  Avatar,
  Box,
  Button,
  Card,
  CardHeader,
  Collapse,
  Stack,
  Typography,
} from "@mui/material";
import { ChevronDownGlyph, ChevronUpGlyph } from "./Glyphs";
import { buildOutputFill } from "../../Theme";
import ConceptIcon from "./ConceptIcon";
import AppIcon from "./AppIcon";
import { ProhibitIcon } from "@phosphor-icons/react/dist/csr/Prohibit";

interface BuildOptionCardContent {
  name: string;
  component?: "li" | "article";
  className?: string;
  compared?: boolean;
  facilityAccent?: string;
  /** Attributes for the card root, such as data-testid */
  cardProps?: Record<`data-${string}`, string>;
  /** Heading semantics for cards within a section */
  titleComponent?: "h4" | "h6";
  /** Omitted to leave the card without a Review button */
  review?: {
    ariaLabel: string;
    pickSite?: boolean;
    hideBuyIcon?: boolean;
    disabled: boolean;
    id?: string;
    onClick: (event: React.MouseEvent<HTMLElement>) => void;
  };
  /** Beside Review, such as Compare on a wide layout */
  headerActions?: React.ReactNode;
  /** Resize the project beside its context line. */
  sizeAction?: React.ReactNode;
  /** A fixed catalog slider cannot clear an individual size override. */
  onResetSize?: () => void;
  /** Description directly beneath the card header */
  description?: string;
  /** The short role line under the name */
  context?: React.ReactNode;
  /** Anything between the context line and the warning, such as hydro site availability */
  summary?: React.ReactNode;
  /** Why the option cannot be bought now */
  warning?: React.ReactNode;
  /** BuildMetric children. Without metrics the card is a quiet one-line entry. */
  metrics?: React.ReactNode;
  /**
   * The disclosure's content; the footer toggle only appears when there is some. A function is
   * told whether the disclosure is open, so costly content can wait for it.
   */
  details?: React.ReactNode | ((expanded: boolean) => React.ReactNode);
  detailsInHeader?: boolean;
  /** Read-only technology preview; purchase dialogs are not mounted. */
  preview?: boolean;
  previewSummary?: React.ReactNode;
  /** Beside the details toggle, such as Compare on a narrow layout */
  footerActions?: React.ReactNode;
  /** The review dialog */
  children?: React.ReactNode;
}

export type BuildOptionCardProps = BuildOptionCardContent &
  (
    | { iconSrc: string; iconAlt?: string; avatar?: never }
    | { iconSrc?: never; iconAlt?: never; avatar: React.ReactNode }
  );

/**
 * The shared shell of a build catalog card: heading and Review, an optional resize shortcut, a
 * context line, the reason it can't be bought when it can't, a metric grid, then everything that
 * helps compare options behind the same disclosure.
 */
export default function BuildOptionCard(
  props: BuildOptionCardProps,
): React.JSX.Element {
  const [disclosed, setExpanded] = React.useState(false);
  const expanded = disclosed;
  const { name, context, metrics, details } = props;
  const sizeAction = props.onResetSize ? (
    <Button
      size="small"
      aria-label={`Reset size for ${name}`}
      onClick={props.onResetSize}
    >
      Reset size
    </Button>
  ) : (
    props.sizeAction
  );
  const titleComponent = props.preview ? "h2" : props.titleComponent;
  const titleId = React.useId();
  const detailContent =
    typeof details === "function" ? details(expanded) : details;
  const warningId = React.useId();
  const detailsId = React.useId();
  const detailsButton = details && (
    <Button
      color="primary"
      className={props.detailsInHeader ? undefined : "expand-details"}
      size="small"
      aria-label={
        props.preview
          ? undefined
          : `${expanded ? "Hide" : "Show"} ${name} details`
      }
      aria-controls={expanded ? detailsId : undefined}
      aria-expanded={expanded}
      endIcon={
        props.detailsInHeader ? undefined : expanded ? (
          <ChevronUpGlyph />
        ) : (
          <ChevronDownGlyph />
        )
      }
      onClick={(event) => {
        event.stopPropagation();
        setExpanded(!expanded);
      }}
    >
      {props.detailsInHeader
        ? expanded
          ? "Hide"
          : "Details"
        : props.preview
          ? "Advanced"
          : expanded
            ? "Hide details"
            : "Show details"}
    </Button>
  );
  const headerDetails = props.detailsInHeader ? detailsButton : undefined;
  const footerDetails = props.detailsInHeader ? undefined : detailsButton;
  // A disabled Review says why through the visible shortfall rather than staying silent.
  const describedBy =
    props.review?.disabled && (props.warning || (!metrics && context))
      ? warningId
      : undefined;
  const reviewButton = props.review && (
    <Button
      id={props.review.id}
      className="buy-button"
      size="small"
      variant="outlined"
      color="primary"
      onClick={props.review.onClick}
      disabled={props.review.disabled}
      startIcon={
        !props.review.pickSite &&
        !props.review.hideBuyIcon && (
          <ConceptIcon concept="buy" fontSize="small" />
        )
      }
      aria-label={props.review.ariaLabel}
      aria-describedby={describedBy}
    >
      {props.review.pickSite ? "Select site" : "Review"}
    </Button>
  );
  const inlineSize =
    !props.preview && metrics !== undefined && !props.warning && sizeAction;
  const headerSize = !inlineSize && sizeAction;
  const action =
    reviewButton || headerDetails || props.headerActions || headerSize ? (
      <Box className="buildPurchaseActions">
        <Stack
          className="buildOptionHeaderActions"
          direction="row"
          spacing={0.5}
        >
          {props.headerActions}
          {reviewButton}
          {headerDetails}
        </Stack>
        {headerSize}
      </Box>
    ) : undefined;
  // Without metrics, or with a resize shortcut under Review, the context line moves up beside it
  const contextInHeader =
    !props.preview && (metrics === undefined || !!headerSize);
  // The size line names the cap. A warning explains the current project, so it stays in the body.
  const warningInHeader =
    !props.preview && !!sizeAction && !!props.warning && !context;

  return (
    <Card
      component={props.component ?? "li"}
      aria-labelledby={props.component === "article" ? titleId : undefined}
      className={[
        "build-list-item buildOption",
        props.className,
        props.compared ? "compared" : undefined,
      ]
        .filter(Boolean)
        .join(" ")}
      {...props.cardProps}
      data-build-option={name}
      sx={
        props.facilityAccent
          ? {
              "--spark-fill": buildOutputFill(
                props.facilityAccent,
                props.compared,
              ),
            }
          : undefined
      }
    >
      <CardHeader
        className={
          headerSize && !props.preview ? "stackedActionsHeader" : undefined
        }
        avatar={
          props.avatar ?? (
            <Avatar alt={props.iconAlt ?? name} src={props.iconSrc} />
          )
        }
        action={action}
        slotProps={{
          title: {
            ...(titleComponent && { component: titleComponent }),
            id: titleId,
          },
          ...((warningInHeader ||
            (!metrics && !!context && !props.warning)) && {
            subheader: {
              component: "div",
              className: warningInHeader
                ? "buildOptionHeaderWarning"
                : undefined,
              id: warningId,
            },
          }),
        }}
        title={name}
        subheader={
          warningInHeader
            ? props.warning
            : contextInHeader
              ? context
              : undefined
        }
      />
      {props.description && (
        <Typography
          className="buildOptionDescription"
          variant="body2"
          color="textSecondary"
        >
          {props.description}
        </Typography>
      )}
      {(props.preview || metrics !== undefined) && (
        <>
          {!contextInHeader && (context || inlineSize) && (
            <Typography
              component="div"
              className="buildOptionContext"
              variant="body2"
              color="textSecondary"
            >
              {inlineSize ? (
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 1,
                    "& > button": { flexShrink: 0 },
                  }}
                >
                  <span>{context}</span>
                  {inlineSize}
                </Box>
              ) : (
                context
              )}
            </Typography>
          )}
          {props.summary}
          {props.warning && !warningInHeader && (
            <Typography
              component="div"
              id={warningId}
              className="buildOptionWarning"
              color="textSecondary"
            >
              {props.preview && <AppIcon glyph={ProhibitIcon} aria-hidden />}
              {props.warning}
            </Typography>
          )}
          {props.preview ? (
            <>{props.previewSummary}</>
          ) : (
            <Box className="buildOptionMetrics">{metrics}</Box>
          )}
          {(footerDetails || props.footerActions) && (
            <Box className="buildOptionFooter">
              {footerDetails}
              {props.footerActions}
            </Box>
          )}
          {details &&
            (props.preview ? (
              expanded && <div id={detailsId}>{detailContent}</div>
            ) : (
              <Collapse
                id={detailsId}
                in={expanded}
                timeout="auto"
                unmountOnExit
              >
                {detailContent}
              </Collapse>
            ))}
        </>
      )}
      {!props.preview && props.children}
    </Card>
  );
}
