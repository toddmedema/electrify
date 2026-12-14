import { render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PHYSICAL_WATER_ASSET_PATHS } from "./data/PhysicalSoloWaterAsset";

const atlasResponses: Record<string, unknown> = Object.fromEntries(
  PHYSICAL_WATER_ASSET_PATHS.map((path) => [
    path,
    JSON.parse(readFileSync(join(__dirname, "../public", path), "utf8")),
  ]),
);
const fetchBefore = global.fetch;

const mockRender = jest.fn();
let mockChunkFailure = false;
jest.mock("react-dom/client", () => {
  const actual = jest.requireActual("react-dom/client");
  return {
    ...actual,
    createRoot: (container: HTMLElement) =>
      container.id === "root"
        ? { render: mockRender }
        : actual.createRoot(container),
  };
});
jest.mock("./App", () => () => null);
jest.mock("./Store", () => ({ store: {} }));
jest.mock("./FocusVisibility", () => ({ installFocusVisibility: () => {} }));
jest.mock("./Desktop", () => ({
  getDesktop: () => undefined,
  isDesktopApp: () => true,
}));
jest.mock("./couch/Seat", () => {
  if (mockChunkFailure) throw new Error("Seat chunk unavailable");
  return { __esModule: true, default: () => null };
});

const desktopBuild = process.env.REACT_APP_DESKTOP;
beforeEach(() => {
  jest.resetModules();
  mockRender.mockReset();
  mockChunkFailure = false;
  global.fetch = jest.fn(
    async (url: RequestInfo | URL) =>
      ({ ok: true, json: async () => atlasResponses[String(url)] }) as Response,
  );
  process.env.REACT_APP_DESKTOP = "true";
  document.body.innerHTML =
    '<div id="root"></div><div id="appStartup"><span role="status">Loading this company</span></div>';
  window.electrifyCouch = {
    role: "seat",
    seatId: "local-p1",
    getGeneration: () => 1,
    ready: jest.fn().mockResolvedValue(undefined),
    onMessage: () => () => {},
    post: () => {},
  };
});
afterEach(() => {
  global.fetch = fetchBefore;
  if (desktopBuild === undefined) delete process.env.REACT_APP_DESKTOP;
  else process.env.REACT_APP_DESKTOP = desktopBuild;
  delete window.electrifyCouch;
  document.body.replaceChildren();
});

it.each(["native readiness", "seat chunk", "regional water download"])(
  "replaces the startup splash with an actionable error after failed %s",
  async (failure) => {
    if (failure === "native readiness")
      window.electrifyCouch!.ready = jest
        .fn()
        .mockRejectedValue(new Error("Port unavailable"));
    else if (failure === "seat chunk") mockChunkFailure = true;
    else
      jest
        .mocked(global.fetch)
        .mockRejectedValue(new Error("Atlas unavailable"));
    require("./index");
    await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
    render(mockRender.mock.calls[0][0]);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "could not finish loading",
    );
    expect(
      screen.getByRole("button", { name: "Reload this company" }),
    ).toBeVisible();
    expect(screen.queryByRole("status")).toBeNull();
  },
);

it("renders the company normally after native readiness and the seat chunk load", async () => {
  require("./index");
  await waitFor(() => expect(mockRender).toHaveBeenCalledTimes(1));
  expect(window.electrifyCouch!.ready).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status")).toHaveTextContent("Loading this company");
});
