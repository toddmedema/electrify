import { configureStore, Middleware } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createSharedSave, loadSharedSave } from "../../CloudSaveTransport";
import { firebaseAppAuth, login } from "../../Globals";
import {
  importSavedGame,
  resumeSavedGame,
  snapshotSavedGame,
} from "../../SaveSession";
import savesReducer, {
  initialSaveLibrary,
  SaveLibraryState,
  sessionChanged,
} from "../../SaveLibrary";
import { deleteCloudBackup, retryCloudSync } from "../../CloudSaves";
import { refreshToUpdate } from "../../helpers/Cache";
import { SaveRepositoryError } from "../../SaveModel";
import ShareSaveDialog from "./ShareSaveDialog";
import SharedGameDialog from "./SharedGameDialog";
import CloudSavePrompt, { CLOUD_PROMPT_KEY } from "./CloudSavePrompt";
import { isDesktopApp } from "../../Desktop";
import CloudSaveStatus from "./CloudSaveStatus";
import CloudSyncIndicator from "./CloudSyncIndicator";

jest.mock("../../Desktop", () => ({
  ...jest.requireActual("../../Desktop"),
  isDesktopApp: jest.fn(() => false),
}));
jest.mock("../../Store", () => {
  const redux = jest.requireActual("react-redux");
  return {
    useAppDispatch: redux.useDispatch,
    useAppSelector: redux.useSelector,
  };
});
jest.mock("../../Globals", () => ({
  firebaseAppAuth: { currentUser: null },
  login: jest.fn(async () => false),
  getLocalStorage: () => globalThis.localStorage,
}));
jest.mock("../../SaveSession", () => ({
  importSavedGame: jest.fn(),
  resumeSavedGame: jest.fn(),
  snapshotSavedGame: jest.fn(),
}));
jest.mock("../../CloudSaveTransport", () => ({
  createSharedSave: jest.fn(),
  loadSharedSave: jest.fn(),
}));
jest.mock("../../helpers/Cache", () => ({ refreshToUpdate: jest.fn() }));
jest.mock("../../CloudSaves", () => ({
  retryCloudSync: jest.fn(),
  deleteCloudBackup: jest.fn(),
}));
jest.mock("../../reducers/Card", () => ({
  navigate: (payload: string) => ({ type: "card/navigate", payload }),
}));

// The transport owns domain validation; these fixtures exercise the UI's preview and actions.
const snapshot = {
  name: "Ontario renewables",
  status: "inProgress",
  save: {
    game: {
      location: { name: "Ontario" },
      difficulty: "Manager",
      date: { month: "Jun", year: 2035 },
    },
  },
};
const mockAuth = firebaseAppAuth as unknown as {
  currentUser: { uid: string } | null;
};
const mockSnapshot = snapshotSavedGame as jest.Mock;
const mockCreate = createSharedSave as jest.Mock;
const mockLoad = loadSharedSave as jest.Mock;
const mockImport = importSavedGame as jest.Mock;
const mockResume = resumeSavedGame as jest.Mock;
const mockLogin = login as jest.Mock;

function renderWithSaves(
  element: React.JSX.Element,
  state: Partial<SaveLibraryState> = {},
) {
  const actions: unknown[] = [];
  const recordActions: Middleware = () => (next) => (action) => {
    actions.push(action);
    return next(action);
  };
  const store = configureStore({
    reducer: { saves: savesReducer },
    preloadedState: { saves: { ...initialSaveLibrary, ...state } },
    middleware: (getDefault) => getDefault().concat(recordActions),
  });
  return {
    ...render(<Provider store={store}>{element}</Provider>),
    actions,
    store,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
  mockAuth.currentUser = null;
  mockSnapshot.mockResolvedValue(snapshot);
  mockCreate.mockResolvedValue("https://electrifygame.com/?game=Abc123Xy90");
  mockLoad.mockResolvedValue(snapshot);
  mockImport.mockResolvedValue("shared-local-save");
  mockResume.mockResolvedValue(true);
  mockLogin.mockResolvedValue(false);
});

it.each(["google", "apple"] as const)(
  "prepares one snapshot and creates a frozen share link after %s sign-in",
  async (provider) => {
    const close = jest.fn();
    const user = userEvent.setup();
    render(<ShareSaveDialog id="local-save" onClose={close} />);
    const sharing = screen.getByRole("dialog", { name: "Share a frozen copy" });
    await waitFor(() =>
      expect(
        within(sharing).getByRole("button", {
          name: `Sign in with ${provider === "google" ? "Google" : "Apple"}`,
        }),
      ).toBeEnabled(),
    );
    const checkbox = within(sharing).getByRole("checkbox", {
      name: "Join the Electrify mailing list",
    });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    expect(mockSnapshot).toHaveBeenCalledTimes(1);
    expect(mockSnapshot).toHaveBeenCalledWith("local-save");
    expect(mockCreate).not.toHaveBeenCalled();
    mockLogin.mockImplementation(async () => {
      mockAuth.currentUser = { uid: "account" };
      return true;
    });
    await user.click(
      within(sharing).getByRole("button", {
        name: `Sign in with ${provider === "google" ? "Google" : "Apple"}`,
      }),
    );
    expect(mockLogin).toHaveBeenCalledWith({ provider, mailingList: true });
    expect(mockCreate).toHaveBeenCalledWith("account", snapshot);
    const link = await within(sharing).findByRole("textbox", {
      name: "Share link",
    });
    expect(link).toHaveValue("https://electrifygame.com/?game=Abc123Xy90");
    expect(link).toHaveAttribute("readonly");
    const clipboard = jest
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    await user.click(
      within(sharing).getByRole("button", { name: "Copy link" }),
    );
    expect(clipboard).toHaveBeenCalledWith(
      "https://electrifygame.com/?game=Abc123Xy90",
    );
    expect(await within(sharing).findByRole("status")).toHaveTextContent(
      "Link copied",
    );
    await user.click(within(sharing).getByRole("button", { name: "Close" }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(mockSnapshot).toHaveBeenCalledTimes(1);
  },
);

it("retains the frozen snapshot when link creation fails and can retry", async () => {
  mockAuth.currentUser = { uid: "account" };
  mockCreate.mockRejectedValueOnce(new Error("offline"));
  render(<ShareSaveDialog id="local-save" onClose={jest.fn()} />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Check your connection and try again",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Create share link" }),
  );
  await screen.findByRole("textbox", { name: "Share link" });
  expect(mockCreate).toHaveBeenCalledTimes(2);
  expect(mockCreate.mock.calls[1][1]).toBe(mockCreate.mock.calls[0][1]);
  expect(mockSnapshot).toHaveBeenCalledTimes(1);
});

it("offers manual copying when the clipboard is unavailable", async () => {
  const user = userEvent.setup();
  mockAuth.currentUser = { uid: "account" };
  render(<ShareSaveDialog id="local-save" onClose={jest.fn()} />);
  const link = await screen.findByRole("textbox", { name: "Share link" });
  jest
    .spyOn(navigator.clipboard, "writeText")
    .mockRejectedValue(new Error("clipboard blocked"));
  await user.click(screen.getByRole("button", { name: "Copy link" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Select and copy the link above",
  );
  expect(link).toHaveFocus();
  expect((link as HTMLInputElement).selectionEnd).toBe(
    (link as HTMLInputElement).value.length,
  );
});

it("does not publish after a cancelled sign-in", async () => {
  render(<ShareSaveDialog id="local-save" onClose={jest.fn()} />);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Sign in with Google" }),
    ).toBeEnabled(),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Sign in with Google" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Couldn't finish sign-in",
  );
  expect(mockCreate).not.toHaveBeenCalled();
});

it("resets sign-in when switching saves and ignores the previous save's late sign-in", async () => {
  let finish!: (ok: boolean) => void;
  mockLogin.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<ShareSaveDialog id="first" onClose={jest.fn()} />);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Sign in with Apple" }),
    ).toBeEnabled(),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Sign in with Apple" }),
  );
  expect(
    screen.getByRole("button", { name: "Sign in with Google" }),
  ).toBeDisabled();
  view.rerender(<ShareSaveDialog id="second" onClose={jest.fn()} />);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Sign in with Google" }),
    ).toBeEnabled(),
  );
  await act(async () => {
    mockAuth.currentUser = { uid: "account" };
    finish(true);
  });
  expect(mockCreate).not.toHaveBeenCalled();
});

it("discards a late share response when another saved game is opened", async () => {
  mockAuth.currentUser = { uid: "account" };
  let finish!: (url: string) => void;
  mockCreate.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<ShareSaveDialog id="first" onClose={jest.fn()} />);
  await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
  view.rerender(<ShareSaveDialog id="second" onClose={jest.fn()} />);
  await screen.findByRole("textbox", { name: "Share link" });
  await act(async () => finish("https://electrifygame.com/?game=Old123Abc9"));
  expect(screen.getByRole("textbox", { name: "Share link" })).toHaveValue(
    "https://electrifygame.com/?game=Abc123Xy90",
  );
});

it("previews a shared game before playing an independent copy and removing only its URL parameter", async () => {
  window.history.replaceState(null, "", "/?game=Abc123Xy90&scenario=101#start");
  const { actions } = renderWithSaves(<SharedGameDialog />);
  expect(
    await screen.findByRole("heading", { name: "Ontario renewables" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Ontario · Manager · Jun 2035")).toBeInTheDocument();
  expect(screen.queryByText(/This is a frozen copy/)).not.toBeInTheDocument();
  expect(mockImport).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Play" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(mockLoad).toHaveBeenCalledWith("Abc123Xy90");
  expect(mockImport).toHaveBeenCalledWith(snapshot);
  expect(mockResume).toHaveBeenCalledWith("shared-local-save");
  expect(actions).not.toContainEqual({
    type: "card/navigate",
    payload: "SAVED_GAMES",
  });
  expect(window.location.search).toBe("?scenario=101");
  expect(window.location.hash).toBe("#start");
});

it("keeps the shared preview open if device storage fails and allows another add attempt", async () => {
  window.history.replaceState(null, "", "/?game=Abc123Xy90");
  mockImport.mockRejectedValueOnce(new Error("quota"));
  renderWithSaves(<SharedGameDialog />);
  await screen.findByRole("heading", { name: "Ontario renewables" });
  await userEvent.click(screen.getByRole("button", { name: "Play" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Check device storage and try again",
  );
  expect(
    screen.getByRole("heading", { name: "Ontario renewables" }),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Play" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(mockImport).toHaveBeenCalledTimes(2);
  expect(mockLoad).toHaveBeenCalledTimes(1);
});

it("opens the save library for an unplayable shared result", async () => {
  window.history.replaceState(null, "", "/?game=Abc123Xy90");
  mockLoad.mockResolvedValue({ ...snapshot, status: "bankrupt" });
  const { actions } = renderWithSaves(<SharedGameDialog />);
  await screen.findByRole("heading", { name: "Ontario renewables" });
  await userEvent.click(screen.getByRole("button", { name: "Play" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(mockResume).not.toHaveBeenCalled();
  expect(actions).toContainEqual({
    type: "card/navigate",
    payload: "SAVED_GAMES",
  });
});

it("explains unavailable shared links and retries without importing anything", async () => {
  window.history.replaceState(null, "", "/?game=Abc123Xy90");
  mockLoad.mockRejectedValueOnce(
    new Error("This shared game has expired or is no longer available."),
  );
  renderWithSaves(<SharedGameDialog />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "expired or is no longer available",
  );
  expect(
    screen.queryByRole("button", { name: "Play" }),
  ).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByRole("heading", { name: "Ontario renewables" });
  expect(mockImport).not.toHaveBeenCalled();
});

it("offers a one-click update for a game shared from a newer version", async () => {
  window.history.replaceState(null, "", "/?game=Abc123Xy90");
  mockLoad.mockRejectedValueOnce(
    new SaveRepositoryError(
      "incompatible",
      "This save needs a newer version of Electrify.",
    ),
  );
  renderWithSaves(<SharedGameDialog />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "shared from a newer version of Electrify",
  );
  expect(
    screen.queryByRole("button", { name: "Retry" }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Refresh to update" }),
  );
  expect(refreshToUpdate).toHaveBeenCalledTimes(1);
  expect(mockImport).not.toHaveBeenCalled();
});

it("explains routine cloud state changes and supports hover, touch and Escape", async () => {
  const states = [
    [
      "synced",
      "Cloud backup up to date",
      "Cloud backup up to date. Games load from this device.",
    ],
    [
      "offline",
      "Cloud backup offline",
      "You're offline. Games save on this device; cloud backup resumes when you reconnect.",
    ],
    [
      "syncing",
      "Syncing cloud backup",
      "Syncing cloud backup. Games load from this device.",
    ],
  ] as const;
  const { store } = renderWithSaves(<CloudSyncIndicator />, {
    cloudState: "synced",
  });
  for (const [cloudState, label, message] of states) {
    act(() => store.dispatch(sessionChanged({ cloudState })));
    const icon = screen.getByLabelText(label);
    // Assistive tech hears the whole explanation without opening anything
    expect(icon).toHaveAccessibleDescription(message);
    expect(icon).toHaveAttribute("aria-expanded", "false");
    // Routine state stays silent
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  }
  const [, label, message] = states[states.length - 1];
  const icon = screen.getByLabelText(label);
  jest.useFakeTimers();
  try {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.hover(icon);
    act(() => jest.advanceTimersByTime(299));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    act(() => jest.advanceTimersByTime(1));
    expect(screen.getByRole("tooltip")).toHaveTextContent(message);
    // Touch has no hover, so a tap pins the same explanation open
    await user.click(icon);
    expect(icon).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("dialog")).toHaveTextContent(message);
    expect(screen.queryByText("Retry now")).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(icon).toHaveFocus();
    // Focus coming back after Escape doesn't bring the explanation straight back up
    act(() => jest.advanceTimersByTime(400));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

it.each([
  ["signedOut", 1],
  // Before sign-in is known, a spinner would flash at every signed-out player
  ["initializing", 0],
] as const)(
  "shows nothing in the header while %s, leaving any invitation in the page",
  (cloudState, invitations) => {
    renderWithSaves(
      <>
        <CloudSyncIndicator />
        <CloudSaveStatus />
      </>,
      { cloudState },
    );
    expect(
      screen.queryByLabelText(/cloud backup/i, { selector: "button" }),
    ).not.toBeInTheDocument();
    expect(screen.queryAllByText("Sign in with Google")).toHaveLength(
      invitations,
    );
  },
);

it("flags a failed sync with a warning that explains it, offers a retry and reports the outcome", async () => {
  const { store } = renderWithSaves(<CloudSyncIndicator />, {
    cloudState: "failed",
    cloudError: "Some saves couldn't sync. We'll retry automatically.",
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Some saves couldn't sync",
  );
  await userEvent.click(screen.getByLabelText("Cloud backup couldn't finish"));
  await userEvent.click(screen.getByText("Retry now"));
  expect(retryCloudSync).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  act(() => {
    store.dispatch(sessionChanged({ cloudState: "syncing" }));
  });
  expect(screen.getByLabelText("Syncing cloud backup")).toBeInTheDocument();
  act(() => {
    store.dispatch(
      sessionChanged({ cloudState: "synced", cloudError: undefined }),
    );
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Cloud backup up to date.",
  );
});

it("explains retained conflict copies until dismissed", async () => {
  renderWithSaves(<CloudSaveStatus />, {
    cloudState: "synced",
    cloudConflicts: true,
  });
  expect(screen.getByRole("alert")).toHaveTextContent("Both copies were kept");
  await userEvent.click(
    within(screen.getByRole("alert")).getByRole("button", { name: "Close" }),
  );
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("identifies failed saves and asks before deleting an old backup", async () => {
  renderWithSaves(<CloudSaveStatus />, {
    cloudState: "failed",
    cloudUid: "alice",
    cloudFailures: [
      { id: "bad", name: "North", reason: "The backup is incomplete." },
    ],
    incompatibleCloudSaves: [
      { id: "old", name: "South", version: "1", code: "unsupported" },
    ],
  });
  expect(screen.getByText("North")).toBeVisible();
  expect(screen.getByText("The backup is incomplete.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /delete.*South/i }));
  expect(screen.getByRole("dialog")).toHaveTextContent(/South/);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("South")).toBeVisible();
  expect(deleteCloudBackup).not.toHaveBeenCalled();
  await userEvent.click(
    await screen.findByRole("button", { name: /delete.*South/i }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Delete backup" }));
  expect(deleteCloudBackup).toHaveBeenCalledWith("alice", {
    id: "old",
    name: "South",
    version: "1",
    code: "unsupported",
  });
  expect(
    await screen.findByRole("button", { name: /deletion queued.*South/i }),
  ).toBeDisabled();
});

it("explains older backups without offering an update", () => {
  renderWithSaves(<CloudSaveStatus />, {
    cloudState: "synced",
    cloudUid: "alice",
    incompatibleCloudSaves: [
      { id: "older", version: "1", code: "unsupported" },
    ],
  });
  expect(screen.getByRole("alert")).toHaveTextContent("older format");
  expect(
    screen.queryByRole("button", { name: "Refresh to update" }),
  ).not.toBeInTheDocument();
});

it("offers a one-click update for backups from a newer version", async () => {
  renderWithSaves(
    <>
      <CloudSyncIndicator />
      <CloudSaveStatus />
    </>,
    {
      cloudState: "synced",
      cloudUid: "alice",
      incompatibleCloudSaves: [
        { id: "newer", version: "1", code: "incompatible" },
      ],
    },
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Some backups need the latest version",
  );
  expect(screen.getByRole("alert")).toHaveTextContent("safe in your account");
  await userEvent.click(screen.getByLabelText("Cloud backup up to date"));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Compatible cloud backups are up to date",
  );
  await userEvent.click(screen.getByText("Refresh to update"));
  expect(refreshToUpdate).toHaveBeenCalledTimes(1);
});

const existingSave = {
  id: "device-save",
  name: "Local experiment",
  revision: 1,
  createdAt: "2026-10-01T12:00:00Z",
  savedAt: "2026-10-01T12:00:00Z",
  status: "inProgress" as const,
  scenarioId: 101,
  scenarioName: "Rise of Renewables",
  locationName: "Ontario",
  difficulty: "Manager" as const,
  date: { month: "Jun" as const, year: 2035 },
};

it("limits backup success to compatible games when a device save was skipped", () => {
  renderWithSaves(<CloudSyncIndicator />, {
    cloudState: "synced",
    entries: [{ ...existingSave, unsupported: true }],
  });
  expect(
    screen.getByLabelText("Cloud backup up to date"),
  ).toHaveAccessibleDescription(/Compatible cloud backups are up to date/);
});

it("offers optional cloud sign-in only once after Save & Quit", async () => {
  const view = renderWithSaves(<CloudSavePrompt />, {
    cloudState: "signedOut",
    entries: [existingSave],
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(localStorage.getItem(CLOUD_PROMPT_KEY)).toBeNull();
  act(() =>
    view.store.dispatch(sessionChanged({ cloudPromptRequested: true })),
  );
  const invitation = screen.getByRole("dialog", {
    name: "Back up your saves to the cloud",
  });
  expect(invitation).toHaveTextContent("even offline");
  expect(localStorage.getItem(CLOUD_PROMPT_KEY)).toBe("true");
  await userEvent.click(
    within(invitation).getByRole("button", {
      name: "Continue without syncing",
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(mockLogin).not.toHaveBeenCalled();
  view.unmount();
  renderWithSaves(<CloudSavePrompt />, {
    cloudState: "signedOut",
    entries: [existingSave],
    cloudPromptRequested: true,
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it.each([
  ["google", false],
  ["google", true],
  ["apple", false],
  ["apple", true],
] as const)(
  "keeps the cloud invitation available after cancelled %s sign-in with consent %s",
  async (provider, mailingList) => {
    renderWithSaves(<CloudSavePrompt />, {
      cloudState: "signedOut",
      entries: [existingSave],
      cloudPromptRequested: true,
    });
    const checkbox = screen.getByRole("checkbox", {
      name: "Join the Electrify mailing list",
    });
    expect(checkbox).not.toBeChecked();
    if (mailingList) await userEvent.click(checkbox);
    await userEvent.click(
      screen.getByRole("button", {
        name: `Sign in with ${provider === "google" ? "Google" : "Apple"}`,
      }),
    );
    expect(mockLogin).toHaveBeenCalledWith({ provider, mailingList });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't finish sign-in",
    );
    expect(
      screen.getByRole("button", { name: "Continue without syncing" }),
    ).toBeEnabled();
  },
);

it("does not interrupt shared links with the cloud invitation", () => {
  window.history.replaceState(null, "", "/?game=Abc123Xy90");
  renderWithSaves(<CloudSavePrompt />, {
    cloudState: "signedOut",
    entries: [existingSave],
    cloudPromptRequested: true,
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(localStorage.getItem(CLOUD_PROMPT_KEY)).toBeNull();
});

it.each([false, true])(
  "passes mailing-list choice %s from Saved games",
  async (mailingList) => {
    renderWithSaves(<CloudSaveStatus />, { cloudState: "signedOut" });
    const checkbox = screen.getByRole("checkbox", {
      name: "Join the Electrify mailing list",
    });
    expect(checkbox).not.toBeChecked();
    if (mailingList) await userEvent.click(checkbox);
    await userEvent.click(
      screen.getByRole("button", { name: "Sign in with Google" }),
    );
    expect(mockLogin).toHaveBeenCalledWith({ provider: "google", mailingList });
  },
);

it.each([true, false])(
  "describes the actual removal scope (Steam %s)",
  async (desktop) => {
    (isDesktopApp as jest.Mock).mockReturnValue(desktop);
    try {
      renderWithSaves(<CloudSaveStatus />, {
        cloudState: "synced",
        cloudUid: desktop ? "steam:1" : "alice",
        incompatibleCloudSaves: [
          { id: "old", name: "South", version: "1", code: "unsupported" },
        ],
      });
      await userEvent.click(
        screen.getByRole("button", { name: /delete.*South/i }),
      );
      const confirmation = screen.getByRole("dialog");
      expect(confirmation).toHaveTextContent(/Games on this device will stay/);
      expect(confirmation).toHaveTextContent(
        desktop
          ? /Steam Cloud backup list on the next sync.*Other devices’ backup files may still contain it/
          : /cloud backup list after the next successful sync.*Deleting the stored data may take longer/,
      );
      expect(confirmation).not.toHaveTextContent(/permanently deleted/);
    } finally {
      (isDesktopApp as jest.Mock).mockReturnValue(false);
    }
  },
);
