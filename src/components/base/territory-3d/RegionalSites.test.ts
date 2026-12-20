import fs from "fs";
import { loadRegions } from "./RegionalSites";
import { district } from "./Architecture";

test("rejects malformed shapes before they reach the renderer", () => {
  const pack = (sides: number) => [
    ["A", "A", "block", 1, 0, [["drum", "gold", 0, 0, 0, 4, 3, 5, sides]]],
  ];
  expect(() => district(pack(2))).toThrow("Invalid landmark data");
  expect(district(pack(6))[0][1].build().key).toBe("A");
});

test("loads only requested regions, reuses them and retries a failed region independently", async () => {
  const original = global.fetch;
  const request = jest.fn(async (path: string) => ({
    ok: true,
    json: async () => JSON.parse(fs.readFileSync("public" + path, "utf8")),
  }));
  global.fetch = request as unknown as typeof fetch;
  try {
    expect((await loadRegions("")).size).toBe(0);
    expect((await loadRegions("EuropeModels")).get("Hamburg")?.locationId).toBe(
      "Hamburg",
    );
    expect(request).not.toHaveBeenCalled();
    request.mockRejectedValueOnce(new Error("offline"));
    expect((await loadRegions("Europe")).size).toBe(0);
    const europe = await loadRegions("Europe");
    expect(europe.get("Paris")?.locationId).toBe("Paris");
    expect(europe.has("Chicago")).toBe(false);
    const shared = await loadRegions("Europe,NorthAmerica");
    expect(shared.get("Paris")).toBe(europe.get("Paris"));
    expect(shared.get("Chicago")?.locationId).toBe("Chicago");
    expect(request.mock.calls.flat()).toEqual([
      "/landmarks/Europe.json",
      "/landmarks/Europe.json",
      "/landmarks/NorthAmerica.json",
    ]);
  } finally {
    global.fetch = original;
  }
});
