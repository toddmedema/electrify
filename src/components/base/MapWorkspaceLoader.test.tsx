import { Suspense } from "react";
import { act, render, screen } from "@testing-library/react";
import details from "../../data/ScenarioEventDetails.json";
import { createGame } from "../../testing/Simulator";
import type { AppStateType } from "../../Types";
import { selectUpcomingStoryEvents } from "../views/StoryEventSelectors";
import {
  prepareScenarioEventDetails,
  scenarioEventCopy,
} from "../../data/ScenarioEventDetailsCopy";
import { LoadedMapWorkspace, loadMapWorkspace } from "./MapWorkspaceLoader";

jest.mock("../../data/ScenarioEventDetailsAsset", () => ({
  scenarioEventSource: new URL("https://example.org/events.json"),
}));

let mockChunkFailure = true;
jest.mock("./MapWorkspace", () => {
  if (mockChunkFailure) throw new Error("Workspace chunk failed");
  return () => {
    const { scenarioEventCopy } = jest.requireActual(
      "../../data/ScenarioEventDetailsCopy",
    );
    return (
      <div>
        {scenarioEventCopy("legacy:succession:1902") ?? "Missing cause"}
      </div>
    );
  };
});

it("retries failed or incomplete downloads and shares the first complete catalogue with direct entry", async () => {
  const original = global.fetch;
  const download = jest.fn();
  global.fetch = download;
  const key = "legacy:succession:1902";
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    download.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(prepareScenarioEventDetails()).rejects.toThrow("503");
    for (const data of [
      { [key]: details[key] },
      { ...details, [key]: { body: "Cause", forecast: 42 } },
    ]) {
      download.mockResolvedValueOnce({ ok: true, json: async () => data });
      await expect(prepareScenarioEventDetails()).rejects.toThrow(
        "Invalid scenario event catalogue",
      );
      expect(scenarioEventCopy(key)).toBeUndefined();
    }

    download.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(loadMapWorkspace()).rejects.toThrow("Workspace chunk failed");
    mockChunkFailure = false;
    warn.mockClear();

    const state = {
      game: createGame({ scenarioId: 100, seed: 42 }),
    } as AppStateType;
    const forecast = () =>
      selectUpcomingStoryEvents(state).find((event) =>
        event.key.endsWith("ratchet-onset"),
      );
    download.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(loadMapWorkspace()).resolves.toBeDefined();
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: expect.stringContaining("503") }),
    );
    const enter = () =>
      render(
        <Suspense fallback="Waiting">
          <LoadedMapWorkspace />
        </Suspense>,
      );
    const { unmount: leaveFirst } = enter();
    expect(await screen.findByText("Missing cause")).toBeVisible();
    expect(forecast()?.message).toBeTruthy();
    expect(forecast()?.detail).toBeUndefined();
    leaveFirst();
    download.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    const { unmount: leaveSecond } = enter();
    expect(await screen.findByText("Missing cause")).toBeVisible();
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ message: "Invalid scenario event catalogue" }),
    );
    leaveSecond();

    let finish!: () => void;
    download.mockResolvedValueOnce({
      ok: true,
      json: () =>
        new Promise((resolve) => {
          finish = () => resolve(details);
        }),
    });

    render(
      <Suspense fallback="Waiting">
        <LoadedMapWorkspace />
      </Suspense>,
    );
    await screen.findByText("Waiting");
    const opening = loadMapWorkspace();
    expect(screen.queryByText("Missing cause")).not.toBeInTheDocument();
    await act(async () => {
      finish();
      await opening;
    });
    expect(await screen.findByText(details[key])).toBeVisible();
    expect(forecast()?.detail).toBe(
      details["story:100:carbon-fee-ratchet:ratchet-onset"].forecast,
    );
    await loadMapWorkspace();
    expect(download).toHaveBeenCalledTimes(7);
    expect(Object.keys(details)).toHaveLength(114);
    for (const [id, value] of Object.entries(details))
      expect(scenarioEventCopy(id)).toEqual(value);
    expect(scenarioEventCopy("constructor")).toBeUndefined();
  } finally {
    warn.mockRestore();
    global.fetch = original;
  }
});
