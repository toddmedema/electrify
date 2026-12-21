import { readPlacement } from "./Leaderboard";

test("a finish may be outside the top ten, but never claims an invalid rank", () => {
  for (const rank of [1, 10, null])
    expect(readPlacement({ rank })).toEqual({ rank });
  for (const rank of [0, 11, 1.5, "1", undefined])
    expect(() => readPlacement({ rank })).toThrow();
});
