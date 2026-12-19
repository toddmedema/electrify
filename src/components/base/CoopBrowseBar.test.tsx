import { fireEvent, render, screen, within } from "@testing-library/react";
import { SCENARIOS, TUTORIALS } from "../../data/Scenarios";
import { registerCoopControls } from "../../multiplayer/Registry";
import {
  readLogoPreference,
  rememberLogo,
} from "../../multiplayer/SetupPreferences";
import NewGame from "../views/NewGame";
import CoopBrowseBar, {
  CoopSavesButton,
  CoopStartButton,
} from "./CoopBrowseBar";
import type { CoopSelectionType, GameType } from "../../Types";

const coop = (update: Partial<CoopSelectionType> = {}): CoopSelectionType => ({
  role: "guest",
  hostName: "Alice",
  players: [
    { id: "a", name: "Alice", host: true, connected: true, ready: false },
    { id: "b", name: "Bob", host: false, connected: true, ready: true },
    { id: "c", name: "Cleo", host: false, connected: false, ready: false },
  ],
  ready: false,
  starting: false,
  ...update,
});
const controls = {
  start: jest.fn(),
  ready: jest.fn(),
  back: jest.fn(),
  copyCode: jest.fn(),
  openSaves: jest.fn(),
  kick: jest.fn(),
  pickUtilityLogo: jest.fn(),
};
beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  registerCoopControls(controls);
});
afterAll(() => registerCoopControls(undefined));

test("the bar names no one to follow and shows every player's state as a named icon", () => {
  render(<CoopBrowseBar coop={coop()} />);
  expect(screen.queryByText(/Following/)).not.toBeInTheDocument();
  expect(screen.queryByText("Choosing a game…")).not.toBeInTheDocument();
  const roster = screen.getByLabelText("Players");
  expect(
    within(roster).getByText("Connecting", { selector: "span" }),
  ).toBeVisible();
  expect(within(roster).getByRole("img", { name: "Host" })).toBeInTheDocument();
  expect(
    within(roster).getByRole("img", { name: "Ready" }),
  ).toBeInTheDocument();
  expect(
    within(roster).getByRole("img", { name: "Connecting" }),
  ).toBeInTheDocument();
  expect(screen.queryByText("Invite via Steam")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Leave" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Manage lobby" }),
  ).not.toBeInTheDocument();
});

test("players can choose from an icon-only grid unless another company has claimed a logo", () => {
  render(
    <CoopBrowseBar
      coop={coop({ selfId: "b", utilityLogos: { a: "sunburst" } })}
    />,
  );
  const picker = screen.getByRole("combobox", { name: /Company logo/ });
  expect(picker).toHaveAccessibleName("Company logo: Random");
  expect(picker.textContent).toBe("");
  fireEvent.mouseDown(picker);
  expect(screen.getByRole("listbox", { name: "Company logo" })).toHaveClass(
    "utilityLogoGrid",
  );
  const optionNames = [
    "Random",
    "Bolt",
    "Flywheel",
    "Lowreach",
    "Northmere",
    "Peak",
    "Pinesward",
    "Plume",
    "Pylon",
    "Rotor",
    "Spanford",
    "Starharbor",
    "Sunburst",
  ];
  const options = screen.getAllByRole("option");
  expect(
    options.map((option) => option.getAttribute("aria-label")?.split(" · ")[0]),
  ).toEqual(optionNames);
  for (const [index, option] of options.entries()) {
    expect(within(option).getByText(optionNames[index])).toHaveClass(
      "srOnly",
      "utilityLogoName",
    );
  }
  expect(
    screen.getByRole("option", { name: /Sunburst.*Taken by Alice/ }),
  ).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("option", { name: "Pylon" }));
  expect(controls.pickUtilityLogo).toHaveBeenCalledWith("grid-pylon");
});

test("color choices keep the logo and lock other players' picks", () => {
  render(
    <CoopBrowseBar
      coop={coop({
        selfId: "b",
        utilityLogos: { b: "sunburst" },
        utilityColors: { a: "Gold" },
      })}
    />,
  );
  fireEvent.mouseDown(
    screen.getByRole("combobox", { name: "Player color: Auto" }),
  );
  expect(
    screen.getByRole("option", { name: /Copper.*Taken by Alice/ }),
  ).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(screen.getByRole("option", { name: "Sunset" }));
  expect(controls.pickUtilityLogo).toHaveBeenCalledWith("sunburst", "Rose");
});
test("remembers only confirmed online logos, including Random", () => {
  rememberLogo("sunburst");
  const guest = { selfId: "b", utilityLogos: { b: "sunburst" as const } };
  const { rerender } = render(<CoopBrowseBar coop={coop(guest)} />);
  const choose = (name: string) => {
    fireEvent.mouseDown(screen.getByRole("combobox", { name: /Company logo/ }));
    fireEvent.click(screen.getByRole("option", { name }));
  };

  choose("Pylon");
  expect(controls.pickUtilityLogo).toHaveBeenLastCalledWith("grid-pylon");
  rerender(
    <CoopBrowseBar coop={coop({ ...guest, utilityLogoPending: true })} />,
  );
  expect(readLogoPreference()).toBe("sunburst");
  rerender(
    <CoopBrowseBar coop={coop({ ...guest, utilityLogoError: "Logo taken" })} />,
  );
  expect(readLogoPreference()).toBe("sunburst");

  choose("Pylon");
  const confirmed = { selfId: "b", utilityLogos: { b: "grid-pylon" as const } };
  rerender(<CoopBrowseBar coop={coop(confirmed)} />);
  expect(controls.pickUtilityLogo).toHaveBeenLastCalledWith("grid-pylon");

  choose("Random");
  rerender(
    <CoopBrowseBar
      key="resized"
      coop={coop({ ...confirmed, utilityLogoPending: true })}
    />,
  );
  rerender(
    <CoopBrowseBar
      key="resized"
      coop={coop({ selfId: "b", utilityLogos: {} })}
    />,
  );
  expect(controls.pickUtilityLogo).toHaveBeenCalledTimes(3);
  expect(controls.pickUtilityLogo).toHaveBeenLastCalledWith(null);
});

test("a host alone invites friends first, can copy the code and cannot start yet", () => {
  const host = coop({
    role: "host",
    inviteCode: "012345",
    hasSaves: true,
    players: [coop().players[0]],
  });
  render(
    <>
      <CoopBrowseBar coop={host} />
      <CoopSavesButton coop={host} />
      <CoopStartButton coop={host} onStart={jest.fn()} />
    </>,
  );
  expect(screen.queryByText(/Invite friends to play|can join/)).toBeNull();
  expect(screen.getByText("012345")).toBeVisible();
  const copy = screen.getByRole("button", { name: "Copy code" });
  expect(copy).toHaveClass("MuiButton-contained");
  fireEvent.click(copy);
  expect(controls.copyCode).toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: /invite.*steam/i }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Load multiplayer save" }),
  );
  expect(controls.openSaves).toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Invite a friend to start" }),
  ).toBeDisabled();
});

test("the saves button is offered only to a host with saves, and not while starting", () => {
  const { rerender } = render(
    <CoopSavesButton coop={coop({ hasSaves: true })} />,
  );
  expect(
    screen.queryByRole("button", { name: "Load multiplayer save" }),
  ).not.toBeInTheDocument();
  rerender(<CoopSavesButton coop={coop({ role: "host" })} />);
  expect(
    screen.queryByRole("button", { name: "Load multiplayer save" }),
  ).not.toBeInTheDocument();
  rerender(
    <CoopSavesButton
      coop={coop({ role: "host", hasSaves: true, starting: true })}
    />,
  );
  expect(
    screen.queryByRole("button", { name: "Load multiplayer save" }),
  ).not.toBeInTheDocument();
  rerender(<CoopSavesButton coop={coop({ role: "host", hasSaves: true })} />);
  expect(
    screen.getByRole("button", { name: "Load multiplayer save" }),
  ).toBeVisible();
});

test("phones collapse the saves button to its glyph", () => {
  const original = window.matchMedia;
  window.matchMedia = (query: string) => ({
    ...original(query),
    matches: query.includes("max-width: 599px"),
  });
  try {
    render(<CoopSavesButton coop={coop({ role: "host", hasSaves: true })} />);
    const button = screen.getByRole("button", {
      name: "Load multiplayer save",
    });
    expect(button).not.toHaveTextContent("Load multiplayer save");
  } finally {
    window.matchMedia = original;
  }
});

test("the host sees how many guests are ready and waits for the rest", () => {
  const onStart = jest.fn();
  const host = coop({
    role: "host",
    inviteCode: "012345",
    players: coop().players.map((p) => ({ ...p, connected: true })),
  });
  render(
    <>
      <CoopBrowseBar coop={host} />
      <CoopStartButton coop={host} onStart={onStart} />
    </>,
  );
  expect(screen.queryByText(/choosing for/)).toBeNull();
  // The count supplements the individual readiness labels for screen readers.
  expect(screen.getByText("1 of 2 ready")).toHaveClass("srOnly");
  expect(screen.getAllByRole("img", { name: "Reviewing" })).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Copy code" })).toHaveClass(
    "MuiButton-outlined",
  );
  expect(
    screen.getByRole("button", { name: "Waiting for players" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Waiting for players" }));
  expect(onStart).not.toHaveBeenCalled();
});

test("a host without a kick action does not offer Kick", () => {
  registerCoopControls({ ...controls, kick: undefined });
  render(
    <CoopBrowseBar
      coop={coop({
        role: "host",
        players: coop().players.map((player) => ({
          ...player,
          connected: true,
        })),
      })}
    />,
  );
  expect(screen.queryByRole("button", { name: /^Kick / })).toBeNull();
});

test("the host kicks a guest from the name chip after it offers Kick?", () => {
  const host = coop({
    role: "host",
    players: coop().players.map((player) => ({ ...player, connected: true })),
  });
  render(<CoopBrowseBar coop={host} />);
  const cleo = screen.getByRole("button", { name: "Kick Cleo" });
  expect(cleo).toHaveTextContent("Reviewing");
  expect(cleo).not.toHaveTextContent("Kick?");
  fireEvent.mouseEnter(cleo);
  expect(cleo).toHaveTextContent("Kick?");
  expect(cleo).not.toHaveTextContent("Reviewing");
  fireEvent.click(cleo);
  expect(controls.kick).toHaveBeenCalledWith("c");
  expect(screen.queryByRole("button", { name: "Kick Alice" })).toBeNull();
});

test("a tap reveals Kick? and a second tap removes the guest", () => {
  const host = coop({
    role: "host",
    players: coop().players.map((player) => ({ ...player, connected: true })),
  });
  render(<CoopBrowseBar coop={host} />);
  const cleo = screen.getByRole("button", { name: "Kick Cleo" });
  // Touch sends pointerdown, then a compatibility mouseenter, then click.
  fireEvent.pointerDown(cleo, { pointerType: "touch" });
  fireEvent.mouseEnter(cleo);
  fireEvent.focus(cleo);
  fireEvent.click(cleo, { detail: 1 });
  expect(controls.kick).not.toHaveBeenCalled();
  expect(cleo).toHaveTextContent("Kick?");
  fireEvent.pointerDown(cleo, { pointerType: "touch" });
  fireEvent.click(cleo, { detail: 1 });
  expect(controls.kick).toHaveBeenCalledTimes(1);
  expect(controls.kick).toHaveBeenCalledWith("c");
});

test("an online host waits until every guest is ready", () => {
  const onStart = jest.fn();
  const players = coop().players.map((player) => ({
    ...player,
    connected: true,
  }));
  const { rerender } = render(
    <CoopStartButton
      coop={coop({ role: "host", inviteCode: "012345", players })}
      onStart={onStart}
    />,
  );
  const waiting = screen.getByRole("button", { name: "Waiting for players" });
  expect(waiting).toBeDisabled();
  fireEvent.click(waiting);
  expect(onStart).not.toHaveBeenCalled();
  rerender(
    <CoopStartButton
      coop={coop({
        role: "host",
        inviteCode: "012345",
        players: players.map((player) => ({ ...player, ready: true })),
      })}
      onStart={onStart}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  expect(onStart).toHaveBeenCalledTimes(1);
});

test("a guest's one action marks Ready for the selection on screen, then clears it", () => {
  const onStart = jest.fn();
  const { rerender } = render(
    <CoopStartButton coop={coop()} onStart={onStart} />,
  );
  fireEvent.click(screen.getByText("I'm ready"));
  expect(controls.ready).toHaveBeenCalledWith(true);
  rerender(<CoopStartButton coop={coop({ ready: true })} onStart={onStart} />);
  const ready = screen.getByRole("button");
  expect(ready).toHaveTextContent("Ready");
  expect(ready).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(ready);
  expect(controls.ready).toHaveBeenCalledWith(false);
  expect(onStart).not.toHaveBeenCalled();
});

test("choosing together drops the personal recommendations", () => {
  render(
    <NewGame
      game={{} as GameType}
      coop={coop()}
      onBack={jest.fn()}
      onCustomGame={jest.fn()}
      onDetails={jest.fn()}
    />,
  );
  expect(screen.getByText("Choose a game together")).toBeInTheDocument();
  expect(screen.queryByText("Top 3 unplayed")).not.toBeInTheDocument();
  expect(
    within(screen.getByTestId("challenge-list")).getAllByTestId(
      /^mission-row-/,
    ),
  ).toHaveLength(SCENARIOS.length - TUTORIALS.length - 1);
  expect(screen.queryByTestId("mission-row-116")).not.toBeInTheDocument();
  // A guest's rows show the catalog without pretending to open anything.
  expect(
    within(screen.getByTestId("challenge-list")).queryAllByRole("button"),
  ).toHaveLength(0);
});

test("starting tells the lobby the game is beginning", () => {
  const { rerender } = render(<CoopBrowseBar coop={coop()} />);
  expect(
    screen.queryByText("Starting the game for everyone…"),
  ).not.toBeInTheDocument();
  rerender(<CoopBrowseBar coop={coop({ starting: true })} />);
  expect(screen.getByRole("status")).toHaveTextContent(
    "Starting the game for everyone…",
  );
});

test("the bar stands the first-year forecast against the difficulty's bar", () => {
  const { rerender } = render(
    <CoopBrowseBar
      coop={coop()}
      firstYear={{ status: "ready", served: 0.82, required: 0.95 }}
    />,
  );
  expect(screen.getByText("Year 1: 82% of demand · 95% needed")).toBeVisible();
  rerender(
    <CoopBrowseBar
      coop={coop()}
      firstYear={{ status: "ready", served: 0.98, required: 0.995 }}
    />,
  );
  expect(
    screen.getByText("Year 1: 98% of demand · 99.5% needed"),
  ).toBeVisible();
  rerender(
    <CoopBrowseBar
      coop={coop()}
      firstYear={{ status: "ready", served: 0.9496, required: 0.95 }}
    />,
  );
  expect(screen.getByText("Year 1: <95% of demand · 95% needed")).toBeVisible();
  rerender(
    <CoopBrowseBar
      coop={coop()}
      firstYear={{ status: "ready", served: 0.95, required: 0.95 }}
    />,
  );
  expect(screen.getByText("Year 1: 95% of demand · 95% needed")).toBeVisible();
  rerender(<CoopBrowseBar coop={coop()} firstYear={{ status: "loading" }} />);
  expect(screen.getByText("Checking Year 1 demand…")).toBeVisible();
  rerender(<CoopBrowseBar coop={coop()} firstYear={undefined} />);
  expect(screen.queryByText(/Year 1/)).not.toBeInTheDocument();
});

test("a forecast short of the bar keeps a guest from marking Ready", () => {
  const onStart = jest.fn();
  render(
    <CoopStartButton
      coop={coop()}
      firstYear={{ status: "ready", served: 0.82, required: 0.95 }}
      onStart={onStart}
    />,
  );
  const button = screen.getByRole("button");
  expect(button).toBeDisabled();
  fireEvent.click(button);
  expect(controls.ready).not.toHaveBeenCalled();
});

test("the roster shows each player's chosen logo, or a question mark for Random", () => {
  render(
    <CoopBrowseBar
      coop={coop({ selfId: "b", utilityLogos: { a: "sunburst" } })}
    />,
  );
  const roster = screen.getByLabelText("Players");
  // eslint-disable-next-line testing-library/no-node-access -- the logo and "?" are decorative, so neither has a role to query.
  expect(roster.querySelectorAll(".coopBrowsePlayerLogo")).toHaveLength(3);
  // eslint-disable-next-line testing-library/no-node-access
  expect(roster.querySelector('[data-utility-logo="sunburst"]')).not.toBeNull();
});

test("a setup that can't be played can't be started or marked ready", () => {
  const players = coop().players.map((player) => ({
    ...player,
    connected: true,
    ready: !player.host,
  }));
  render(
    <>
      <CoopStartButton
        coop={coop({ role: "host", players })}
        onStart={jest.fn()}
        disabled
      />
      <CoopStartButton coop={coop()} onStart={jest.fn()} disabled />
    </>,
  );
  const [start, ready] = screen.getAllByRole("button");
  expect(start).toHaveTextContent("Start");
  expect(start).toBeDisabled();
  expect(ready).toHaveTextContent("I'm ready");
  expect(ready).toBeDisabled();
});
