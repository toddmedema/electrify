import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DesktopBridge } from "../Desktop";
import type { LobbyState, SharedSaveLibrary } from "./Native";
import { MultiplayerSession } from "./Session";
import { steamSessionServices } from "./SteamSessionServices";
import SavesDialog from "./SavesDialog";

const sessions: MultiplayerSession[] = [];
afterEach(() => {
  sessions.splice(0).forEach((session) => session.dispose());
  jest.useRealTimers();
});

const slot = (id: string, players: string[]) => ({
  id,
  name: "Custom Game",
  updatedAt: Date.UTC(2026, 10, 1),
  matchId: `match-${id}`,
  schema: 1,
  players,
});

async function showSaves() {
  let library: SharedSaveLibrary = {
    cloudState: "disabled",
    slots: [slot("a", ["Ada", "Grace"]), slot("b", ["Hedy"])],
  };
  const lobby: LobbyState = {
    available: true,
    selfId: "host",
    hostId: "host",
    lobbyId: "lobby",
    members: [],
    connected: [],
  };
  const requests: unknown[] = [];
  const bridge: DesktopBridge = {
    apiVersion: 1,
    getState: jest.fn(),
    setDisplay: jest.fn(),
    onStateChanged: jest.fn(),
    onGameFocusChanged: jest.fn(),
    onBeforeQuit: jest.fn(),
    readyToQuit: jest.fn(),
    quit: jest.fn(),
    readSaveLibrary: jest.fn(),
    writeSaveLibrary: jest.fn(),
    getLeaderboard: jest.fn(),
    submitScore: jest.fn(),
    openFriends: jest.fn(),
    multiplayerRequest: async (request) => {
      requests.push(request);
      if (request.kind === "delete-save")
        library = {
          ...library,
          slots: library.slots.filter(({ id }) => id !== request.id),
        };
      return request.kind === "list-saves" || request.kind === "delete-save"
        ? library
        : lobby;
    },
  };
  const session = new MultiplayerSession(
    steamSessionServices(bridge),
    jest.fn(),
    jest.fn(),
  );
  sessions.push(session);
  await session.initialize();
  render(<SavesDialog session={session} onClose={jest.fn()} />);
  await act(async () => {
    await Promise.resolve();
  });
  return { requests };
}

test("each save is named for its players and offers a plain Load", async () => {
  await showSaves();
  const dialog = screen.getByRole("dialog", { name: "Multiplayer saves" });
  expect(
    within(dialog).getByRole("heading", { name: "Ada, Grace" }),
  ).toBeInTheDocument();
  expect(
    within(dialog).getByRole("heading", { name: "Hedy" }),
  ).toBeInTheDocument();
  // Every multiplayer save is the same scenario, so its name says nothing.
  expect(within(dialog).queryByText("Custom Game")).not.toBeInTheDocument();
  expect(within(dialog).getAllByRole("button", { name: "Load" })).toHaveLength(
    2,
  );
  expect(
    within(dialog).queryByRole("button", { name: "Load save" }),
  ).not.toBeInTheDocument();
});

test("Delete removes a save at once, without exporting or asking again", async () => {
  jest.useFakeTimers();
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const { requests } = await showSaves();
  // Let the opening animation finish, so its own focus move cannot stand in for the delete's.
  await act(async () => jest.runOnlyPendingTimers());
  expect(screen.getAllByRole("button", { name: "Load" })[0]).toHaveFocus();
  await user.click(
    screen.getByRole("button", { name: "Actions for Ada, Grace" }),
  );
  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual(["Delete"]);
  await user.click(items[0]);
  expect(requests).toContainEqual({ kind: "delete-save", id: "a" });
  expect(
    screen.queryByRole("heading", { name: "Ada, Grace" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Hedy" })).toBeInTheDocument();
  // Nothing else asks the player to confirm or explain.
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  // The row that held focus is gone, so focus restarts from the dialog's first action.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Load" })).toHaveFocus(),
  );
});
