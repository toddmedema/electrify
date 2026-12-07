import { createLiveGameReducer } from "../LiveGameReducer";
import { setSpeed } from "./Game";
import { navigate, navigateBack } from "./Card";
import { manualHelpOpen, manualHelpClose, dialogOpen, dialogClose } from "./UI";
import {
  pageHidden,
  pageVisible,
  quit,
  openPolicyDecision,
  closePolicyDecision,
  cloudSavePromptVisible,
} from "./GameActions";
import { GameType } from "../Types";

const gameReducer = createLiveGameReducer();

// The remembered speeds live in module-level state shared by every test in this file, so a
// test that dies mid-sequence would leak its captures into the next one. quit() drops them all.
beforeEach(() => {
  gameReducer(undefined, quit());
});

function running(speed: "SLOW" | "NORMAL" | "FAST" = "FAST"): GameType {
  const state = gameReducer(undefined, setSpeed(speed));
  return { ...state, inGame: true };
}

function paused(): GameType {
  return {
    ...gameReducer(undefined, setSpeed("PAUSED")),
    inGame: true,
  };
}

describe("the backgrounded page pausing the game", () => {
  it("pauses for the cloud invitation and restores speed after background sign-in", () => {
    let state = gameReducer(running("FAST"), cloudSavePromptVisible(true));
    expect(state.speed).toBe("PAUSED");
    state = gameReducer(state, setSpeed("NORMAL"));
    expect(state.speed).toBe("PAUSED");
    state = gameReducer(state, pageHidden());
    state = gameReducer(state, cloudSavePromptVisible(false));
    expect(state.speed).toBe("PAUSED");
    expect(gameReducer(state, pageVisible()).speed).toBe("FAST");
  });

  it("does not restart a deliberately paused or ended game after the invitation", () => {
    let state = gameReducer(paused(), cloudSavePromptVisible(true));
    state = gameReducer(state, cloudSavePromptVisible(false));
    expect(state.speed).toBe("PAUSED");
    state = gameReducer(running(), cloudSavePromptVisible(true));
    state = gameReducer(state, quit());
    expect(gameReducer(state, cloudSavePromptVisible(false)).speed).toBe(
      "PAUSED",
    );
  });
  it("keeps the invitation paused if the manual closes underneath it", () => {
    let state = gameReducer(running("FAST"), manualHelpOpen("Interties"));
    state = gameReducer(state, cloudSavePromptVisible(true));
    state = gameReducer(state, manualHelpClose());
    expect(state.speed).toBe("PAUSED");
    expect(gameReducer(state, cloudSavePromptVisible(false)).speed).toBe(
      "FAST",
    );
  });

  it("keeps a later dialog paused after the invitation closes", () => {
    let state = gameReducer(running("FAST"), cloudSavePromptVisible(true));
    state = gameReducer(
      state,
      dialogOpen({ open: true, title: "Review", message: "Review purchase" }),
    );
    state = gameReducer(state, cloudSavePromptVisible(false));
    expect(state.speed).toBe("PAUSED");
    expect(gameReducer(state, dialogClose()).speed).toBe("FAST");
  });

  it("preserves changes beneath the invitation through a background round trip", () => {
    let state = gameReducer(running("FAST"), manualHelpOpen("Interties"));
    state = gameReducer(state, pageHidden());
    state = gameReducer(state, cloudSavePromptVisible(true));
    state = gameReducer(state, manualHelpClose());
    state = gameReducer(state, pageVisible());
    expect(state.speed).toBe("PAUSED");
    expect(gameReducer(state, cloudSavePromptVisible(false)).speed).toBe(
      "FAST",
    );
  });
  it("pauses on the way out and restores the speed on the way back", () => {
    const hidden = gameReducer(running("FAST"), pageHidden());
    expect(hidden.speed).toBe("PAUSED");
    const visible = gameReducer(hidden, pageVisible());
    expect(visible.speed).toBe("FAST");
  });

  it("keeps a deliberate pause through a background round trip", () => {
    const hidden = gameReducer(paused(), pageHidden());
    expect(hidden.speed).toBe("PAUSED");
    expect(gameReducer(hidden, pageVisible()).speed).toBe("PAUSED");
  });

  it("doesn't touch the clock outside a game", () => {
    // The menu and the scenario list have no clock to stop and nothing to put back
    const outOfGame = gameReducer(undefined, pageHidden());
    expect(outOfGame.speed).toBe("PAUSED");
    expect(gameReducer(outOfGame, pageVisible()).speed).toBe("PAUSED");
  });

  it("ignores a second hide and a stale return", () => {
    let state = gameReducer(running("SLOW"), pageHidden());
    state = gameReducer(state, pageHidden());
    expect(state.speed).toBe("PAUSED");
    state = gameReducer(state, pageVisible());
    expect(state.speed).toBe("SLOW");
    expect(gameReducer(state, pageVisible()).speed).toBe("SLOW");
  });

  it("blocks speed changes while the page is hidden, then resumes them", () => {
    const hidden = gameReducer(running("NORMAL"), pageHidden());
    expect(gameReducer(hidden, setSpeed("FAST")).speed).toBe("PAUSED");
    const visible = gameReducer(hidden, pageVisible());
    expect(visible.speed).toBe("NORMAL");
    expect(gameReducer(visible, setSpeed("FAST")).speed).toBe("FAST");
  });

  it("forgets the remembered speed when the scenario ends", () => {
    const hidden = gameReducer(running("FAST"), pageHidden());
    const quitted = gameReducer(hidden, quit());
    expect(gameReducer(quitted, pageVisible()).speed).toBe("PAUSED");
  });
});

describe("nesting with the pause owners it can sit under", () => {
  // A catalog already paused the clock, so the hide captures the catalog's pause. Returning
  // keeps it, and closing the catalog is what puts the player's speed back.
  it("stays paused under a build catalog, and its close restores the original speed", () => {
    const catalog = gameReducer(running("FAST"), navigate("BUILD_STORAGE"));
    const hidden = gameReducer(catalog, pageHidden());
    expect(hidden.speed).toBe("PAUSED");
    const visible = gameReducer(hidden, pageVisible());
    expect(visible.speed).toBe("PAUSED");
    expect(gameReducer(visible, navigateBack()).speed).toBe("FAST");
  });

  it("stays paused under the manual, and its close restores the original speed", () => {
    const reading = gameReducer(running("NORMAL"), manualHelpOpen("Interties"));
    const hidden = gameReducer(reading, pageHidden());
    expect(hidden.speed).toBe("PAUSED");
    const visible = gameReducer(hidden, pageVisible());
    expect(visible.speed).toBe("PAUSED");
    expect(gameReducer(visible, manualHelpClose()).speed).toBe("NORMAL");
  });

  // The other interleaving: hidden first, then a catalog opened on top. The catalog captures
  // the hidden pause, and returning must not resume underneath it - the sim would change the
  // quotes being read. The catalog's close preserves the speed
  // from before the page was hidden.
  it("does not resume under a catalog opened while hidden", () => {
    let state = gameReducer(running("NORMAL"), pageHidden());
    expect(state.speed).toBe("PAUSED");
    state = gameReducer(state, navigate("BUILD_STORAGE"));
    expect(state.speed).toBe("PAUSED");
    const visible = gameReducer(state, pageVisible());
    expect(visible.speed).toBe("PAUSED");
    expect(gameReducer(visible, navigate("FACILITIES")).speed).toBe("NORMAL");
  });
});

describe("pause owners changing while the page is hidden", () => {
  const owners = [
    {
      name: "build catalog",
      open: () => navigate("BUILD_INTERTIES"),
      close: () => navigateBack(),
    },
    {
      name: "manual",
      open: () => manualHelpOpen("Interties"),
      close: () => manualHelpClose(),
    },
    {
      name: "dialog",
      open: () =>
        dialogOpen({ open: true, title: "Review", message: "Review purchase" }),
      close: () => dialogClose(),
    },
    {
      name: "policy decision",
      open: () => openPolicyDecision("review"),
      close: () => closePolicyDecision("review"),
    },
  ];
  it.each(owners)(
    "keeps the clock frozen when $name closes in the background",
    ({ open, close }) => {
      let state = gameReducer(running("FAST"), open());
      state = gameReducer(state, pageHidden());
      state = gameReducer(state, close());
      expect(state.speed).toBe("PAUSED");
      expect(gameReducer(state, pageVisible()).speed).toBe("FAST");
    },
  );
  it.each(owners)(
    "preserves the original speed when $name opens in the background",
    ({ open, close }) => {
      let state = gameReducer(running("NORMAL"), pageHidden());
      state = gameReducer(state, open());
      state = gameReducer(state, pageVisible());
      expect(state.speed).toBe("PAUSED");
      expect(gameReducer(state, close()).speed).toBe("NORMAL");
    },
  );
});

describe("system sleep requires an explicit resume", () => {
  it.each([
    {
      name: "gameplay",
      open: () => ({ type: "test/noop" }),
      close: () => ({ type: "test/noop" }),
    },
    {
      name: "dialog",
      open: () =>
        dialogOpen({ open: true, title: "Review", message: "Review purchase" }),
      close: () => dialogClose(),
    },
    {
      name: "manual",
      open: () => manualHelpOpen("Interties"),
      close: () => manualHelpClose(),
    },
    {
      name: "catalog",
      open: () => navigate("BUILD_STORAGE"),
      close: () => navigateBack(),
    },
    {
      name: "cloud prompt",
      open: () => cloudSavePromptVisible(true),
      close: () => cloudSavePromptVisible(false),
    },
    {
      name: "policy",
      open: () => openPolicyDecision("review"),
      close: () => closePolicyDecision("review"),
    },
  ])("does not automatically resume $name after waking", ({ open, close }) => {
    let state = gameReducer(running("FAST"), open());
    state = gameReducer(state, pageHidden());
    state = gameReducer(state, { type: "game/systemSuspend" });
    state = gameReducer(state, pageVisible());
    state = gameReducer(state, close());
    expect(state.speed).toBe("PAUSED");
    expect(gameReducer(state, setSpeed("NORMAL")).speed).toBe("NORMAL");
  });
});
