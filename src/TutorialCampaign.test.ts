import { TUTORIALS } from "./data/Scenarios";
import { carriesTutorialGrid } from "./TutorialCampaign";

test("the live teaching-grid handoff belongs to Electricity → Generators, not their menu positions", () => {
  const [electricity, generators, storage] = TUTORIALS;
  try {
    [TUTORIALS[0], TUTORIALS[1]] = [generators, electricity];
    expect(carriesTutorialGrid(electricity.id, generators.id)).toBe(true);
    expect(carriesTutorialGrid(generators.id, electricity.id)).toBe(false);
    expect(carriesTutorialGrid(generators.id, storage.id)).toBe(false);
  } finally {
    [TUTORIALS[0], TUTORIALS[1]] = [electricity, generators];
  }
});
