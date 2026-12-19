import { Suspense } from "react";
import { act, render, screen } from "@testing-library/react";
import details from "../../data/ScenarioEventDetails.json";
import { scenarioEventCopy } from "../../data/ScenarioEventDetailsCopy";
import { LoadedMapWorkspace, loadMapWorkspace } from "./MapWorkspaceLoader";

jest.mock("../../data/ScenarioEventDetailsAsset", () => ({
  scenarioEventSource: new URL("https://example.org/events.json"),
}));

jest.mock("./MapWorkspace", () => () => {
  const { scenarioEventCopy } = jest.requireActual(
    "../../data/ScenarioEventDetailsCopy",
  );
  return (
    <div>{scenarioEventCopy("legacy:succession:1902") ?? "Missing cause"}</div>
  );
});

it("retries failed or incomplete downloads and shares the first complete catalogue with direct entry", async () => {
  const original = global.fetch;
  const download = jest.fn();
  global.fetch = download;
  const key = "legacy:succession:1902";
  try {
    download.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(loadMapWorkspace()).rejects.toThrow("503");
    for (const data of [
      { [key]: details[key] },
      { ...details, [key]: { body: "Cause", forecast: 42 } },
    ]) {
      download.mockResolvedValueOnce({ ok: true, json: async () => data });
      await expect(loadMapWorkspace()).rejects.toThrow(
        "Invalid scenario event catalogue",
      );
      expect(scenarioEventCopy(key)).toBeUndefined();
    }

    let finish!: () => void;
    download.mockResolvedValueOnce({
      ok: true,
      json: () =>
        new Promise((resolve) => {
          finish = () => resolve(details);
        }),
    });
    const opening = loadMapWorkspace();
    render(
      <Suspense fallback="Waiting">
        <LoadedMapWorkspace />
      </Suspense>,
    );
    await screen.findByText("Waiting");
    expect(screen.queryByText("Missing cause")).not.toBeInTheDocument();
    await act(async () => {
      finish();
      await opening;
    });
    expect(await screen.findByText(details[key])).toBeVisible();
    await loadMapWorkspace();
    expect(download).toHaveBeenCalledTimes(4);
    expect(Object.keys(details)).toHaveLength(117);
    for (const [id, value] of Object.entries(details))
      expect(scenarioEventCopy(id)).toEqual(value);
    expect(scenarioEventCopy("constructor")).toBeUndefined();
  } finally {
    global.fetch = original;
  }
});
