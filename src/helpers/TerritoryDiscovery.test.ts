import { frontierCoordinates } from "../data/Territories";

it.each([
  "frontier:-0:2",
  "frontier:01:2",
  "frontier:1.5:2",
  "frontier:1e2:0",
  "frontier:NaN:0",
  "frontier:9007199254740992:0",
  "frontier:1:2:3",
])("rejects noncanonical or unsafe coordinate %s", (id) => {
  expect(frontierCoordinates(id)).toBeUndefined();
});
