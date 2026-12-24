import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import {
  MANUAL_ENTRY,
  MANUAL_SECTION,
  MANUAL_ENTRIES,
  ManualEntryTitleType,
} from "../base/ManualEntries";
import ManualEntryLink from "../base/ManualEntryLink";
import { CONCEPT_LABELS, CONCEPT_NAMES } from "../base/ConceptIcon";
import Manual, { clearManualMemory } from "./Manual";

function renderManual(
  focusEntry?: string,
  onFollowLink: (
    to: ManualEntryTitleType,
    from: ManualEntryTitleType,
  ) => void = () => undefined,
) {
  return render(
    <LinkedManual focusEntry={focusEntry} onFollowLink={onFollowLink} />,
  );
}

// Plays the container's part: a followed link becomes the next focus entry, as the card
// reducer makes it
function LinkedManual(props: {
  focusEntry?: string;
  onFollowLink: (to: ManualEntryTitleType, from: ManualEntryTitleType) => void;
}) {
  const [focus, setFocus] = React.useState({ entry: props.focusEntry, key: 0 });
  return (
    <Manual
      onBack={() => undefined}
      focusEntry={focus.entry}
      focusKey={focus.key}
      onFollowLink={(to, from) => {
        props.onFollowLink(to, from);
        setFocus((previous) => ({ entry: to, key: previous.key + 1 }));
      }}
    />
  );
}

// Every link an entry's prose makes, in order
function linkTargets(node: React.ReactNode): ManualEntryTitleType[] {
  if (Array.isArray(node)) return node.flatMap(linkTargets);
  if (!React.isValidElement(node)) return [];
  const props = node.props as {
    children?: React.ReactNode;
    to?: ManualEntryTitleType;
  };
  return node.type === ManualEntryLink && props.to
    ? [props.to, ...linkTargets(props.children)]
    : linkTargets(props.children);
}

function entryHeader(title: string): HTMLElement {
  return screen
    .getAllByRole("button", { name: new RegExp(title, "i") })
    .find((element) => element.hasAttribute("aria-expanded"))!;
}

function search(term: string) {
  const box = screen.getByLabelText("Search the manual");
  fireEvent.change(box, { target: { value: term } });
}

// The headers of every entry currently listed, in the order they're shown
function listedTitles(): string[] {
  return screen
    .getAllByRole("button", { expanded: undefined })
    .filter((el: HTMLElement) => el.id.startsWith("manual-"))
    .map((el: HTMLElement) => el.textContent || "");
}

describe("Manual", () => {
  beforeEach(() => {
    clearManualMemory();
  });

  // The old filter only looked at children that were plain strings, so any paragraph
  // containing an element (<strong>, a nested list, ...) was invisible to search
  it("finds terms in mixed markup, keywords and hyphenated units", () => {
    renderManual();
    for (const [term, title] of [
      ["merit order", MANUAL_ENTRY.FORECASTS],
      ["dispatch order", MANUAL_ENTRY.FORECASTS],
      ["peak shortage", MANUAL_ENTRY.FORECASTS],
      ["job security", MANUAL_ENTRY.BLACKOUTS],
      ["variable O&M", MANUAL_ENTRY.TOTAL_COST_OF_ENERGY],
      ["LCOE", MANUAL_ENTRY.TOTAL_COST_OF_ENERGY],
      ["megawatt", MANUAL_ENTRY.POWER_AND_ENERGY],
      ["megawatt-hour", MANUAL_ENTRY.POWER_AND_ENERGY],
      ["scoring", MANUAL_ENTRY.SCORE],
      ["set it in programs", MANUAL_ENTRY.PRICING],
      ["vacant tile to see its price", MANUAL_ENTRY.PROJECT_SITES],
      ["monthly energy minimum", MANUAL_ENTRY.AGREEMENTS],
    ]) {
      search(term);
      expect(
        screen.getByRole("button", { name: title, expanded: true }),
      ).toBeVisible();
    }
  });

  it("limits agreement reordering to the same dispatch group", () => {
    renderManual(MANUAL_ENTRY.AGREEMENTS);
    expect(screen.getByText(/within (each|the same) group/i)).toBeVisible();
  });

  it("links weather damage from operating costs and finds it by hazard", () => {
    renderManual(MANUAL_ENTRY.OPERATING_COSTS);
    expect(
      screen.getByRole("link", { name: "weather damage" }),
    ).toHaveAttribute("href", "#manual-weather-damage");
    search("hail");
    expect(
      screen.getByRole("button", {
        name: MANUAL_ENTRY.WEATHER_DAMAGE,
        expanded: true,
      }),
    ).toBeVisible();
    expect(
      screen.getByText(/only offered where winters get cold enough to matter/),
    ).toBeVisible();
  });

  it("links output degradation from accounting lifetime and finds it by age", () => {
    renderManual(MANUAL_ENTRY.ACCOUNTING_LIFETIME);
    expect(
      screen.getByRole("link", { name: "lose a little output each year" }),
    ).toHaveAttribute("href", "#manual-output-degradation");
    search("degrade");
    expect(
      screen.getByRole("button", {
        name: MANUAL_ENTRY.OUTPUT_DEGRADATION,
        expanded: true,
      }),
    ).toBeVisible();
  });

  it.each([
    [MANUAL_ENTRY.CAPACITY_FACTOR, /Build uses\b/],
    [MANUAL_ENTRY.RAMP_RATE, /Build estimates\b/],
  ])("renders a spaced Build label in %s", (title, phrase) => {
    renderManual(title);
    const entry = screen.getByRole("region", { name: title });
    const build = within(entry).getByText("Build", { selector: "strong" });
    expect(build).toContainHTML('data-concept="build"');
    expect(entry).toHaveTextContent(phrase);
  });

  it("includes every shared game symbol in the symbol guide", async () => {
    renderManual();
    await userEvent.click(entryHeader(MANUAL_ENTRY.SYMBOLS));
    const guide = screen.getByRole("region", { name: MANUAL_ENTRY.SYMBOLS });
    const items = within(guide).getAllByRole("listitem");
    expect(items).toHaveLength(CONCEPT_NAMES.length);
    for (const concept of CONCEPT_NAMES) {
      const item = within(guide).getByText(CONCEPT_LABELS[concept], {
        selector: "li",
      });
      expect(item).toContainHTML(`data-concept="${concept}"`);
    }
    expect(within(guide).queryByRole("img")).not.toBeInTheDocument();
  });

  it("expands and highlights search matches, then lets the player collapse them", async () => {
    renderManual();
    // Collapsed to start with, so the body isn't in the DOM at all
    expect(entryHeader(MANUAL_ENTRY.BLACKOUTS)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await search("available supply");
    expect(entryHeader(MANUAL_ENTRY.BLACKOUTS)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // The phrase is mid-paragraph, so only the highlight wrapper matches it exactly
    screen.getAllByText("available supply").forEach((match) => {
      expect(match.tagName).toBe("MARK");
    });
    await userEvent.click(entryHeader(MANUAL_ENTRY.BLACKOUTS));
    expect(entryHeader(MANUAL_ENTRY.BLACKOUTS)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("shows an empty state with somewhere to ask", async () => {
    renderManual();
    await search("hydrogen fuel cells");
    expect(listedTitles()).toHaveLength(0);
    expect(
      screen.getByText(/No entries match "hydrogen fuel cells"/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /let us know/i })).toHaveAttribute(
      "href",
      "https://forms.gle/nSpkVzcFcXMQMMgb9",
    );
    expect(screen.getByRole("status")).toHaveTextContent(/No entries match/);
  });

  it("announces the result count while searching", async () => {
    renderManual();
    await search("blackout");
    expect(screen.getByRole("status")).toHaveTextContent(/entr(y|ies) match/);
  });

  it("clears the search from the adornment button", async () => {
    renderManual();
    await search("carbon");
    await userEvent.click(screen.getByLabelText("clear search"));
    expect(screen.getByLabelText("Search the manual")).toHaveValue("");
    // Back to the full list rather than the filtered one
    expect(entryHeader(MANUAL_ENTRY.BTU)).toBeInTheDocument();
  });

  it("opens the entry a deep link points at, and nothing else", () => {
    renderManual(MANUAL_ENTRY.TOTAL_COST_OF_ENERGY);
    expect(entryHeader(MANUAL_ENTRY.TOTAL_COST_OF_ENERGY)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(entryHeader(MANUAL_ENTRY.BLACKOUTS)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("keeps chart subsections in one searchable parent page", () => {
    renderManual(MANUAL_ENTRY.FORECASTS);
    expect(
      screen.getByRole("heading", { name: MANUAL_ENTRY.FORECASTS, level: 3 }),
    ).toBeVisible();
    const page = screen.getByRole("region", { name: MANUAL_ENTRY.FORECASTS });
    const sections = MANUAL_ENTRIES.find(
      (entry) => entry.title === MANUAL_ENTRY.FORECASTS,
    )!.sections!;
    expect(
      within(page)
        .getAllByRole("heading", { level: 4 })
        .map((heading) => heading.textContent),
    ).toEqual(sections.map((section) => section.title));
    search("dwindling reserves");
    expect(listedTitles()).toEqual([MANUAL_ENTRY.FORECASTS]);
    expect(within(page).getByText("dwindling reserves").tagName).toBe("MARK");
  });

  it("opens a subsection's parent and focuses its heading on a deep link", () => {
    renderManual(MANUAL_SECTION.WATER);
    expect(entryHeader(MANUAL_ENTRY.FORECASTS)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("heading", { name: "Water" })).toHaveFocus();
    expect(entryHeader(MANUAL_ENTRY.BLACKOUTS)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it.each([
    [MANUAL_ENTRY.HYDROPOWER, "Water chart"],
    [MANUAL_SECTION.STORED_ENERGY, "Water"],
  ])("opens and focuses Water from %s", async (from, linkName) => {
    renderManual(from);
    await userEvent.click(screen.getByRole("link", { name: linkName }));
    expect(entryHeader(MANUAL_ENTRY.FORECASTS)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByRole("heading", { name: "Water" })).toHaveFocus();
  });

  it("refocuses the subsection when revisiting a collapsed parent", async () => {
    const props = {
      focusEntry: MANUAL_SECTION.WATER,
      onBack: () => undefined,
      onFollowLink: () => undefined,
    };
    const view = render(<Manual {...props} focusKey={0} />);
    await userEvent.click(entryHeader(MANUAL_ENTRY.FORECASTS));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Water" })).toBeNull(),
    );
    view.rerender(<Manual {...props} focusKey={1} />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Water" })).toHaveFocus(),
    );
  });

  it("records the subsection when following one of its related links", async () => {
    const onFollowLink = jest.fn();
    renderManual(MANUAL_SECTION.WATER, onFollowLink);
    await userEvent.click(screen.getByRole("link", { name: "hydropower" }));
    expect(onFollowLink).toHaveBeenCalledWith(
      MANUAL_ENTRY.HYDROPOWER,
      MANUAL_SECTION.WATER,
    );
    expect(entryHeader(MANUAL_ENTRY.HYDROPOWER)).toHaveFocus();
  });

  it("gives every entry a keyboard-reachable, labelled control", () => {
    renderManual();
    const header = entryHeader(MANUAL_ENTRY.SCORE);
    expect(header).toHaveAttribute("tabindex", "0");
    expect(header).toHaveAttribute("aria-expanded");
    expect(header).toHaveAttribute("aria-controls");
  });

  it("remembers the search term across visits", async () => {
    const view = renderManual();
    await search("carbon");
    view.unmount();

    renderManual();
    expect(screen.getByLabelText("Search the manual")).toHaveValue("carbon");
  });

  it("starts a deep link fresh rather than inside the last search", async () => {
    const view = renderManual();
    await search("carbon");
    view.unmount();

    renderManual(MANUAL_ENTRY.RAMP_RATE);
    expect(screen.getByLabelText("Search the manual")).toHaveValue("");
  });
});

it("links each entry to others inline, once per target and never to itself", () => {
  const entries = MANUAL_ENTRIES.flatMap((entry) => [
    entry,
    ...(entry.sections || []),
  ]);
  const titles = new Set<string>(entries.map((entry) => entry.title));
  expect(titles.size).toBe(entries.length);
  for (const entry of entries) {
    const targets = linkTargets(entry.entry);
    targets.forEach((target) => expect(titles.has(target)).toBe(true));
    expect(targets).not.toContain(entry.title);
    expect(new Set(targets).size).toBe(targets.length);
  }
});

it("follows an inline link out of the search results and focuses its expanded heading", async () => {
  clearManualMemory();
  const onFollowLink = jest.fn();
  renderManual(undefined, onFollowLink);
  search("round-trip");
  await userEvent.click(screen.getByRole("link", { name: "power rating" }));
  expect(onFollowLink).toHaveBeenCalledWith(
    MANUAL_ENTRY.POWER_AND_ENERGY,
    MANUAL_ENTRY.ROUND_TRIP_EFFICIENCY,
  );
  expect(screen.getByLabelText("Search the manual")).toHaveValue("");
  const heading = screen.getByRole("button", {
    name: "Power and energy",
    expanded: true,
  });
  expect(heading).toHaveFocus();
  expect(
    screen.getByText(/Holding 80 MWh does not let it supply 80 MW/),
  ).toBeVisible();
});

it("refocuses and scrolls to the entry already in focus after search hid it", async () => {
  clearManualMemory();
  renderManual(MANUAL_ENTRY.POWER_AND_ENERGY);
  search("round-trip");
  const originalScrollTop = document.documentElement.scrollTop;
  document.documentElement.scrollTop = 500;
  const geometry = jest
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue({ top: 400 } as DOMRect);
  try {
    await userEvent.click(screen.getByRole("link", { name: "power rating" }));
    expect(screen.getByLabelText("Search the manual")).toHaveValue("");
    const heading = screen.getByRole("button", {
      name: "Power and energy",
      expanded: true,
    });
    expect(heading).toHaveFocus();
    await waitFor(() => expect(document.documentElement.scrollTop).toBe(868));
  } finally {
    geometry.mockRestore();
    document.documentElement.scrollTop = originalScrollTop;
  }
});
