/** Explicit face finishes share the map shader’s existing material selector. */
export const STRUCTURE_FINISH = {
  glass: 17,
  paintedMetal: 18,
  masonry: 19,
} as const;

export type StructureFinish =
  (typeof STRUCTURE_FINISH)[keyof typeof STRUCTURE_FINISH];
