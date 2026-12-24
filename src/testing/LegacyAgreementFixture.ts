import { createGame } from "./Simulator";

/** Pre-intertie saves had inherited supply and a closed catalog, with no owned wire. */
export function createLegacyAgreementGame(
  options: Parameters<typeof createGame>[0],
) {
  const game = createGame(options);
  delete game.regionalContracts;
  game.transmission!.lines = [];
  return game;
}
