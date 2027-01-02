import { mapLighting } from "./Lighting";
import { buildSelectionBorder } from "./BorderGeometry";
import { getCityBuildingsModel } from "./CityBuildings";
import { getCityStreetModel } from "./CityStreets";
import { facingDam, hydroTerrain, lakeReservoirTerrain } from "./HydroWater";
import { MAP_DAM_HEIGHT_SCALE, WATERSHED_LEVEL_OFFSETS } from "./WaterSurface";
import { hailModel, hailstoneRise } from "./Hailstones";
import { TICK_MS } from "../../../Constants";
import { facilityContactModel } from "./ContactShadows";
import {
  GRID_CONDUCTOR_MATERIAL,
  TERRAIN_SURFACE_MATERIAL,
} from "./HighQualitySurface";
import { MeshBuilder } from "./MeshBuilder";
import { MapRenderer } from "./Renderer";
import { OCEAN_WATER_MATERIAL } from "./OceanShader";
import { projectPoint, projectionMatrix, tilePosition3D } from "./Projection";
import { packRiverCurrent } from "./RiverCurrent";
import { getStructureModel } from "./StructureModels";
import { getTerrainModel } from "./TerrainModels";
import type { MapCanvas, MapFrame, MapInstance, MapModel, Vec3 } from "./Types";

function mockContext() {
  let identity = 0;
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    DYNAMIC_DRAW: 7,
    FLOAT: 8,
    TRIANGLES: 9,
    COLOR_BUFFER_BIT: 0x4000,
    DEPTH_BUFFER_BIT: 0x100,
    STENCIL_BUFFER_BIT: 0x400,
    DEPTH_TEST: 10,
    LEQUAL: 11,
    CULL_FACE: 12,
    BLEND: 13,
    STENCIL_TEST: 14,
    ALWAYS: 15,
    KEEP: 16,
    REPLACE: 17,
    EQUAL: 18,
    INCR: 19,
    SRC_ALPHA: 20,
    ONE_MINUS_SRC_ALPHA: 21,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    TIMEOUT_EXPIRED: 0x911b,
    CONDITION_SATISFIED: 0x911c,
    fenceSync: jest.fn((): { id: number } | null => ({ id: ++identity })),
    clientWaitSync: jest.fn((): number => 0x911c),
    deleteSync: jest.fn(),
    flush: jest.fn(),
    NO_ERROR: 0,
    OUT_OF_MEMORY: 0x0505,
    CONTEXT_LOST_WEBGL: 0x9242,
    getError: jest.fn((): number => 0),
    isContextLost: jest.fn(() => false),
    getContextAttributes: jest.fn(() => ({ stencil: true })),
    createProgram: jest.fn(() => ({ id: ++identity })),
    createShader: jest.fn(() => ({ id: ++identity })),
    createBuffer: jest.fn(() => ({ id: ++identity })),
    createVertexArray: jest.fn(() => ({ id: ++identity })),
    getShaderParameter: jest.fn(() => true),
    getProgramParameter: jest.fn(() => true),
    getShaderInfoLog: jest.fn(() => "compile error"),
    getProgramInfoLog: jest.fn(() => "link error"),
    getUniformLocation: jest.fn((_program, name: string) => ({ name })),
    shaderSource: jest.fn(),
    compileShader: jest.fn(),
    attachShader: jest.fn(),
    linkProgram: jest.fn(),
    deleteShader: jest.fn(),
    deleteProgram: jest.fn(),
    deleteBuffer: jest.fn(),
    deleteVertexArray: jest.fn(),
    bindVertexArray: jest.fn(),
    bindBuffer: jest.fn(),
    bufferData: jest.fn(),
    bufferSubData: jest.fn(),
    enableVertexAttribArray: jest.fn(),
    vertexAttribPointer: jest.fn(),
    vertexAttribDivisor: jest.fn(),
    viewport: jest.fn(),
    clearColor: jest.fn(),
    clearDepth: jest.fn(),
    clearStencil: jest.fn(),
    clear: jest.fn(),
    colorMask: jest.fn(),
    depthMask: jest.fn(),
    stencilMask: jest.fn(),
    useProgram: jest.fn(),
    uniformMatrix4fv: jest.fn(),
    uniform3f: jest.fn(),
    uniform4f: jest.fn(),
    uniform1f: jest.fn(),
    uniform1i: jest.fn(),
    enable: jest.fn(),
    disable: jest.fn(),
    depthFunc: jest.fn(),
    stencilFunc: jest.fn(),
    stencilOp: jest.fn(),
    blendFunc: jest.fn(),
    drawArraysInstanced: jest.fn(),
  };
  return gl;
}
const model: MapModel = {
  key: "test-wind",
  footprint: 0.6,
  height: 1,
  terminals: [[0, 0.5, 0]],
  parts: [
    {
      mesh: new MeshBuilder()
        .box([0, -0.02, 0], [1, 0.04, 1], [0.5, 0.7, 0.5])
        .build(),
      receivesShadow: true,
    },
    {
      mesh: new MeshBuilder()
        .box([0, 0.5, 0], [0.1, 1, 0.1], [0.8, 0.8, 0.8])
        .build(),
      castsShadow: true,
      motion: "rotor",
    },
    {
      mesh: new MeshBuilder()
        .box([0, 0.9, 0], [0.1, 0.1, 0.1], [0.8, 0.8, 0.8])
        .build(),
      motion: "steam",
      hideWhenInactive: true,
    },
  ],
};
const scene = (active = true): MapInstance[] =>
  [0, 1].map((x) => ({
    id: `tile-${x}`,
    motionKey: `facility-${x}`,
    model,
    position: [x, 0, 0],
    active,
    fog: x === 0 ? 0 : 3,
  }));
const frame: MapFrame = {
  width: 390,
  height: 720,
  dpr: 3,
  cameraX: 0,
  cameraY: 0,
  scale: 0.75,
  background: [0.2, 0.3, 0.4],
  cityService: 1,
  lighting: {
    direction: [0.4, 0.8, -0.4],
    color: [1, 0.95, 0.82],
    ambient: 0.5,
    night: 0,
    shadow: 0.2,
  },
  visible: true,
  motionAllowed: true,
  playbackRate: 1,
};
let callbacks: Map<number, FrameRequestCallback>,
  nextFrame: number,
  hidden: boolean;
function flush(timestamp: number) {
  const pending = [...callbacks.values()];
  callbacks.clear();
  for (const callback of pending) callback(timestamp);
}
function setup(gl = mockContext()) {
  const canvas = document.createElement("canvas") as MapCanvas;
  jest
    .spyOn(canvas, "getContext")
    .mockReturnValue(gl as unknown as WebGL2RenderingContext);
  const state = jest.fn();
  const renderer = new MapRenderer(canvas, state);
  return { canvas, gl, state, renderer };
}
beforeEach(() => {
  callbacks = new Map();
  nextFrame = 0;
  hidden = false;
  jest.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  jest.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    callbacks.set(++nextFrame, callback);
    return nextFrame;
  });
  jest.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    callbacks.delete(id);
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});

test("submits distinct shader materials for live grid conductors and contact shadows", () => {
  const { renderer, gl } = setup();
  const [instance] = scene(false);
  const wire = new MeshBuilder()
    .beam([-0.2, 0.3, 0], [0.2, 0.3, 0], 0.006, [0.8, 0.9, 0.8])
    .build();
  const contact = facilityContactModel(getStructureModel("wind"))!;
  renderer.update(
    [
      {
        ...instance,
        id: "wires:0",
        model: { ...model, parts: [{ mesh: wire }] },
      },
      { ...instance, id: "contact:0", model: contact },
    ],
    { ...frame, graphicsQuality: "high" },
  );
  flush(0);
  const materialIds = gl.bufferSubData.mock.calls.map(([, , pose]) => pose[22]);
  expect(materialIds).toContain(GRID_CONDUCTOR_MATERIAL);
  expect(new Set(materialIds).size).toBe(2);
  renderer.dispose();
});

test.each([
  [390, 216],
  [1280, 360],
])(
  "submits at most %i px viewport's wildfire budget in one depth-tested pass",
  (width, budget) => {
    const { renderer, gl } = setup();
    const flat = getTerrainModel("hills", { weather: "scorched" });
    const burning = Array.from({ length: 8 }, (_, i): MapInstance => {
      const coords = { q: (i % 4) - 2, r: Math.floor(i / 4) };
      return {
        id: `terrain:${i}`,
        position: tilePosition3D(coords),
        model: flat,
        wildfire: { ...coords, clearance: 0, forest: false },
        fog: 0,
        active: false,
      };
    });
    const visible = { ...frame, width, scale: 0.5 };
    renderer.update([], visible);
    flush(0);
    expect(gl.linkProgram).toHaveBeenCalledTimes(2);
    expect(gl.createBuffer).not.toHaveBeenCalled();
    renderer.update(burning, visible);
    flush(0);
    // First land links its own program; the wildfire program was already ready.
    expect(gl.linkProgram).toHaveBeenCalledTimes(3);
    expect(gl.getError).toHaveBeenCalledTimes(2);
    const fire = () => renderer.diagnostics().wildfire;
    expect(fire()).toMatchObject({ particles: budget, drawCalls: 1, time: 0 });
    const draws = gl.drawArraysInstanced.mock;
    expect(draws.lastCall).toEqual([gl.TRIANGLES, 0, 6, budget]);
    const particleDraw = draws.invocationCallOrder.at(-1)!;
    const depthEnabled = gl.enable.mock.calls.findIndex(
      ([flag]) => flag === gl.DEPTH_TEST,
    );
    expect(gl.enable.mock.invocationCallOrder[depthEnabled]).toBeLessThan(
      particleDraw,
    );
    expect(gl.disable).not.toHaveBeenCalledWith(gl.DEPTH_TEST);
    const depthWritesOff = gl.depthMask.mock.calls.findIndex(
      ([enabled]) => !enabled,
    );
    expect(gl.depthMask.mock.invocationCallOrder[depthWritesOff]).toBeLessThan(
      particleDraw,
    );
    expect(gl.depthMask.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
      particleDraw,
    );
    const uploads = gl.bufferSubData.mock.calls.length;
    flush(16);
    expect(fire().time).toBeGreaterThan(0);
    expect(gl.uniform1f).toHaveBeenCalledWith(
      { name: "uFireTime" },
      fire().time,
    );
    expect(gl.bufferSubData).toHaveBeenCalledTimes(uploads);

    renderer.update(burning, { ...visible, motionAllowed: false });
    const frozen = fire().time;
    flush(32);
    expect(fire().time).toBe(frozen);
    expect(callbacks.size).toBe(0);

    renderer.update(burning, { ...visible, cameraX: 10_000 });
    flush(48);
    expect(fire()).toMatchObject({ particles: 0, drawCalls: 0, time: frozen });
    expect(callbacks.size).toBe(0);
    renderer.update(burning, visible);
    flush(500);
    expect(fire()).toMatchObject({ particles: budget, time: frozen });
    flush(516);
    expect(fire().time).toBeGreaterThan(frozen);
    renderer.dispose();
  },
);
it.each(["wind", "offshore-wind"] as const)(
  "turns the actual %s mesh clockwise from its upwind hub and shares its shadow pose",
  (kind) => {
    const { renderer, gl } = setup(),
      wind = getStructureModel(kind),
      rotor = wind.parts.find((part) => part.motion === "rotor")!,
      drawn: { vao: unknown; shadow: boolean; vertices: number }[] = [];
    let vao: unknown,
      shadow = false;
    gl.bindVertexArray.mockImplementation((value) => {
      vao = value;
    });
    gl.uniform1i.mockImplementation((uniform, value) => {
      if (uniform?.name === "uShadow") shadow = value === 1;
    });
    gl.drawArraysInstanced.mockImplementation((_mode, _start, vertices) => {
      drawn.push({ vao, shadow, vertices });
    });
    renderer.update([{ ...scene()[0], model: wind }], frame);
    flush(0);
    gl.bufferSubData.mockClear();
    drawn.length = 0;
    const phase = 0.2;
    flush((phase * 8000) / (Math.PI * 2));
    expect(renderer.diagnostics().phases["facility-0"]).toBeCloseTo(phase);
    // The opaque rotor and its shadow reuse one uploaded instance matrix.
    expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
    const pose = gl.bufferSubData.mock.calls[0][2] as Float32Array;
    expect(pose[1]).toBeCloseTo(-Math.sin(phase));
    expect(pose[4]).toBeCloseTo(Math.sin(phase));
    const rotorDraws = drawn.filter(
      (draw) => draw.vertices === rotor.mesh.positions.length / 3,
    );
    expect(rotorDraws).toEqual([
      {
        vao: expect.anything(),
        shadow: false,
        vertices: rotor.mesh.positions.length / 3,
      },
      {
        vao: rotorDraws[0].vao,
        shadow: true,
        vertices: rotor.mesh.positions.length / 3,
      },
    ]);
    let tip: Vec3 = [0, 0, 0];
    for (let i = 0; i < rotor.mesh.positions.length; i += 3)
      if (rotor.mesh.positions[i + 1] > tip[1])
        tip = [
          rotor.mesh.positions[i],
          rotor.mesh.positions[i + 1],
          rotor.mesh.positions[i + 2],
        ];
    const initial = projectPoint(
        [
          tip[0] + rotor.position![0],
          tip[1] + rotor.position![1],
          tip[2] + rotor.position![2],
        ],
        frame,
      ),
      moved = projectPoint(
        [
          pose[0] * tip[0] + pose[4] * tip[1] + pose[12],
          pose[1] * tip[0] + pose[5] * tip[1] + pose[13],
          tip[2] + pose[14],
        ],
        frame,
      );
    expect(moved.x).toBeGreaterThan(initial.x + 4);
    renderer.dispose();
  },
);
test.each(["standard", "high"] as const)(
  "draws %s city streets below selection and buildings above it",
  (graphicsQuality) => {
    const { renderer, gl } = setup();
    const selection = buildSelectionBorder({
      id: "green-uplands:site-1",
      territoryId: "green-uplands",
      q: 0,
      r: 0,
      terrain: "city",
      siteKind: "open-land",
      maxPeakW: Infinity,
    });
    const adjacentEdges = 0b000001;
    const streets = getCityStreetModel({ q: 0, r: 0, adjacentEdges });
    const buildings = getCityBuildingsModel(
      { variant: 0, adjacentEdges, hasTower: false },
      graphicsQuality,
    );
    renderer.update(
      [
        { ...selection, id: "city-streets", model: streets },
        { ...selection, id: "city-buildings", model: buildings },
        selection,
      ],
      { ...frame, graphicsQuality, motionAllowed: false },
    );
    flush(0);
    // Identify each mesh by its distinct vertex count. A building can also
    // appear in the earlier shadow pass, so compare its final draw.
    const vertices = (part: MapModel["parts"][number]) =>
      part.mesh.positions.length / 3;
    const counts = [
      ...streets.parts,
      ...buildings.parts,
      ...selection.model.parts,
    ].map(vertices);
    expect(new Set(counts).size).toBe(counts.length);
    const draws = gl.drawArraysInstanced.mock.calls.map(([, , count]) => count);
    const border = draws.indexOf(vertices(selection.model.parts[0]));
    expect(border).toBeGreaterThanOrEqual(0);
    expect(streets.parts).toHaveLength(2);
    for (const street of streets.parts) {
      const road = draws.lastIndexOf(vertices(street));
      expect(road).toBeGreaterThanOrEqual(0);
      expect(road).toBeLessThan(border);
    }
    expect(draws.lastIndexOf(vertices(buildings.parts[0]))).toBeGreaterThan(
      border,
    );
    renderer.dispose();
  },
);

it("keeps High water surfaces outside the moving ground shadow pass", () => {
  const { renderer, gl } = setup();
  const [instance] = scene(false);
  const terrains = ["city", "river", "lake", "ocean"] as const;
  const terrain = terrains.map((kind, index) => ({
    ...instance,
    id: `terrain:${kind}`,
    model: getTerrainModel(kind),
    position: tilePosition3D({ q: index, r: 0 }),
  }));
  const paint = new Map<number, number>();
  const materialIds = new Map<unknown, number>();
  let boundBuffer: unknown;
  let reference = -1;
  gl.bindBuffer.mockImplementation((_target, buffer) => {
    boundBuffer = buffer;
  });
  gl.bufferSubData.mockImplementation(
    (_target, _offset, pose: Float32Array) => {
      materialIds.set(boundBuffer, pose[22]);
    },
  );
  gl.stencilFunc.mockImplementation((_func, value) => {
    reference = value;
  });
  gl.drawArraysInstanced.mockImplementation(() => {
    const material = materialIds.get(boundBuffer);
    if (material !== undefined && !paint.has(material))
      paint.set(material, reference);
  });
  const high = {
    ...frame,
    graphicsQuality: "high",
    motionAllowed: false,
  } as const;
  for (const horizontal of [-0.6, 0.6]) {
    paint.clear();
    renderer.update(terrain, {
      ...high,
      lighting: { ...high.lighting, direction: [horizontal, 0.6, 0.53] },
    });
    flush(horizontal < 0 ? 0 : 16);
    expect(paint.get(TERRAIN_SURFACE_MATERIAL)).toBe(1);
    expect(paint.get(6)).toBe(0); // River
    expect(paint.get(2)).toBe(0); // Lake
    expect(paint.get(OCEAN_WATER_MATERIAL)).toBe(0);
  }
  renderer.dispose();
});

it("draws the three existing border batches above relief, without depth writes or covering foreground objects", () => {
  const { renderer, gl } = setup();
  const part = (
    triangles: number,
    style: Omit<MapModel["parts"][number], "mesh"> = {},
  ): MapModel["parts"][number] => {
    const builder = new MeshBuilder();
    for (let i = 0; i < triangles; i++)
      builder.triangle([0, 0, 0], [0, 0, 1], [1, 0, 0], [1, 1, 1]);
    return { ...style, mesh: builder.build() };
  };
  const instances: MapInstance[] = [
    {
      ...scene()[0],
      model: {
        ...model,
        parts: [
          part(1, { receivesShadow: true }),
          part(2, { terrainRelief: true }),
          part(3, { castsShadow: true }),
          part(4, { motion: "steam" }),
          part(5, { material: "map-border" }),
          part(6, { material: "map-border-glow" }),
          part(7, { material: "map-border" }),
        ],
      },
    },
  ];
  const enabled = new Set<number>();
  let depthWrite = false;
  gl.enable.mockImplementation((feature) => {
    enabled.add(feature);
  });
  gl.disable.mockImplementation((feature) => {
    enabled.delete(feature);
  });
  gl.depthMask.mockImplementation((enabled) => {
    depthWrite = enabled;
  });
  const draws: [number, boolean, boolean, boolean, boolean][] = [];
  gl.drawArraysInstanced.mockImplementation((_mode, _start, vertices) => {
    draws.push([
      vertices / 3,
      enabled.has(gl.DEPTH_TEST),
      depthWrite,
      enabled.has(gl.STENCIL_TEST),
      enabled.has(gl.BLEND),
    ]);
  });
  const still = { ...frame, motionAllowed: false };
  renderer.update(instances, still);
  flush(0);
  expect(draws).toEqual([
    [1, true, true, true, false], // receiver
    [2, true, true, true, false], // terrain relief
    [3, true, false, true, true], // shadow on the terrain
    [6, false, false, false, true], // ownership feather
    [5, false, false, false, true], // ownership line
    [7, false, false, false, true], // selection over ownership
    [3, true, true, false, false], // foreground object
    [4, true, false, false, true], // steam
  ]);
  expect(renderer.diagnostics()).toMatchObject({ drawCalls: 8, meshCount: 7 });
  gl.bufferSubData.mockClear();
  renderer.update(instances, {
    ...still,
    lighting: { ...still.lighting, ambient: 0.7 },
  });
  flush(50);
  expect(gl.bufferSubData).not.toHaveBeenCalled();
  renderer.dispose();
});

it("batches actual geometry, caps physical resolution, reuses buffers and exposes read-only samples", () => {
  const { renderer, canvas, gl, state } = setup();
  expect(state).not.toHaveBeenCalled();
  renderer.update(scene(), frame);
  flush(0);
  expect(state).toHaveBeenCalledTimes(1);
  expect(state).toHaveBeenLastCalledWith("ready");
  expect(canvas.width).toBe(390);
  expect(canvas.height).toBe(720);
  expect(gl.drawArraysInstanced.mock.calls.map((call) => call[3])).toEqual([
    2, 2, 2, 2,
  ]);
  expect(gl.stencilFunc).toHaveBeenCalledWith(gl.EQUAL, 1, 0xff);
  expect(gl.stencilOp).toHaveBeenCalledWith(gl.KEEP, gl.KEEP, gl.INCR);
  expect(canvas.map3DDiagnostics?.()).toMatchObject({
    frames: 1,
    drawCalls: 4,
    triangles: 96,
    meshCount: 3,
    instanceCount: 2,
    light: frame.lighting.direction,
    state: "ready",
  });
  expect(
    Object.getOwnPropertyDescriptor(canvas, "map3DDiagnostics")?.writable,
  ).toBe(false);
  const allocations = gl.bufferData.mock.calls.length;
  const initialPose = Array.from(
    gl.bufferSubData.mock.calls[1][2] as Float32Array,
  );
  flush(1000);
  expect(
    Array.from(gl.bufferSubData.mock.calls[3][2] as Float32Array),
  ).not.toEqual(initialPose);
  expect(gl.bufferData).toHaveBeenCalledTimes(allocations);
  expect(renderer.diagnostics().phases["facility-0"]).toBeGreaterThan(0);
  renderer.dispose();
  expect(canvas.map3DDiagnostics).toBeUndefined();
  expect(callbacks.size).toBe(0);
  expect(gl.deleteBuffer).toHaveBeenCalledTimes(6);
  expect(gl.deleteVertexArray).toHaveBeenCalledTimes(3);
  expect(gl.deleteProgram).toHaveBeenCalledTimes(3);
  renderer.dispose();
  expect(gl.deleteProgram).toHaveBeenCalledTimes(3);
});
it("samples submitted geometry and GPU instance styles only when explicitly requested", () => {
  const { renderer, canvas } = setup();
  const connections = [
    {
      from: "a",
      to: "b",
      kind: "overhead" as const,
      start: [0, 0.5, 0] as const,
      end: [1, 0.5, 0] as const,
      midY: 0.4,
      lowY: 0.4,
    },
  ];
  const instances = scene(false);
  instances[0] = { ...instances[0], model: { ...model, connections } };
  renderer.update(instances, frame);
  flush(0);
  expect(renderer.diagnostics().scene).toBeUndefined();
  const diagnostic = canvas.map3DDiagnostics!(true);
  expect(diagnostic.cpuFrameMs).toBe(diagnostic.frameMs);
  expect(diagnostic).toMatchObject({
    playbackRate: 1,
    motionAllowed: true,
    visible: true,
  });
  expect(diagnostic.scene).toHaveLength(2);
  expect(diagnostic.scene![0]).toMatchObject({
    id: "tile-0",
    modelKey: "test-wind",
    triangles: 24,
    active: false,
    min: [-0.5, expect.any(Number), -0.5],
    max: [0.5, 1, 0.5],
    fogMix: 0,
    saturation: 1,
    connections,
  });
  expect(diagnostic.scene![1].min[0]).toBe(0.5);
  expect(diagnostic.scene![1].fogMix).toBeCloseTo(0.22);
  expect(diagnostic.scene![1].saturation).toBeCloseTo(0.66);
  expect(diagnostic.scene![0].connections![0].start).not.toBe(
    connections[0].start,
  );
  renderer.update(instances, { ...frame, cameraX: 100000 });
  flush(1);
  expect(renderer.diagnostics(true).scene).toEqual([]);
  renderer.dispose();
});
it("reuses static GPU batches for small zooms but reculls on reveal and contraction", () => {
  const { renderer, gl } = setup();
  const stationary = {
    ...scene(false)[0],
    model: { ...model, parts: [model.parts[0]] },
  };
  const instances: MapInstance[] = [
    stationary,
    { ...stationary, id: "edge", position: [2.9, 0, 0] },
    { ...stationary, id: "far", position: [4.5, 0, 0] },
  ];
  const view = { ...frame, motionAllowed: false };
  const drawn = () => renderer.diagnostics(true).scene!.map(({ id }) => id);

  renderer.update(instances, view);
  flush(0);
  expect(drawn()).toEqual(["tile-0", "edge"]);

  for (const [index, next] of [
    { ...view, scale: 0.78, cameraX: 8 },
    { ...view, scale: 0.72, cameraX: -12 },
  ].entries()) {
    gl.bufferSubData.mockClear();
    gl.drawArraysInstanced.mockClear();
    gl.uniformMatrix4fv.mockClear();
    renderer.update(instances, next);
    flush(16 * (index + 1));
    expect(gl.bufferSubData).not.toHaveBeenCalled();
    expect(gl.drawArraysInstanced).toHaveBeenCalled();
    for (const [, , projection] of gl.uniformMatrix4fv.mock.calls) {
      expect(projection).toEqual(projectionMatrix(next));
    }
    expect(gl.uniformMatrix4fv).toHaveBeenCalled();
    expect(drawn()).toEqual(["tile-0", "edge"]);
  }

  gl.bufferSubData.mockClear();
  renderer.update(instances, { ...view, scale: 0.3 });
  flush(48);
  expect(gl.bufferSubData).toHaveBeenCalled();
  expect(drawn()).toEqual(["tile-0", "edge", "far"]);

  gl.bufferSubData.mockClear();
  renderer.update(instances, { ...view, scale: 2 });
  flush(64);
  expect(gl.bufferSubData).toHaveBeenCalled();
  expect(drawn()).toEqual(["tile-0"]);
  renderer.dispose();
});

it("checks GPU errors on allocation without synchronizing an animated buffer update", () => {
  const { renderer, gl } = setup();
  renderer.update(scene(), frame);
  flush(0);
  expect(gl.getError).toHaveBeenCalledTimes(1);
  gl.bufferSubData.mockClear();

  flush(1000);
  expect(gl.bufferSubData).toHaveBeenCalled();
  expect(gl.getError).toHaveBeenCalledTimes(1);

  renderer.update(scene(), { ...frame, width: frame.width + 1 });
  flush(2000);
  expect(gl.getError).toHaveBeenCalledTimes(2);
  renderer.dispose();
});

it.each([
  ["SwiftShader", "high", 1],
  ["SwiftShader", "standard", 3],
  ["ANGLE Metal Renderer", "high", 3],
] as const)(
  "paces only decorative software High frames on %s at %s",
  (backend, graphicsQuality, expectedFrames) => {
    const gl = Object.assign(mockContext(), {
      getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 0x9246 }),
      getParameter: () => backend,
    });
    const { renderer } = setup(gl);
    const instances = scene();
    const view = { ...frame, width: 1920, height: 1080, graphicsQuality };
    renderer.update(instances, view);
    flush(0);
    flush(16);
    flush(64);
    expect(renderer.diagnostics()).toMatchObject({
      frames: expectedFrames,
      graphicsQuality,
    });
    expect(callbacks.size).toBe(1);

    flush(100);
    const animated = renderer.diagnostics();
    expect(animated.frames).toBe(expectedFrames + 1);
    expect(animated.phases["facility-0"]).toBeGreaterThan(0);
    renderer.update(instances, { ...view, cameraX: 1 });
    flush(116);
    expect(renderer.diagnostics().frames).toBe(animated.frames + 1);
    renderer.update(scene(false), { ...view, cameraX: 1 });
    flush(132);
    expect(renderer.diagnostics().frames).toBe(animated.frames + 2);
    expect(callbacks.size).toBe(0);
    renderer.dispose();
  },
);

function setupSoftwareHigh() {
  const gl = Object.assign(mockContext(), {
    getExtension: () => ({ UNMASKED_RENDERER_WEBGL: 0x9246 }),
    getParameter: () => "SwiftShader",
  });
  const { renderer } = setup(gl);
  const instances = scene();
  const view = {
    ...frame,
    width: 1920,
    height: 1080,
    graphicsQuality: "high" as const,
  };
  renderer.update(instances, view);
  flush(0);
  return { renderer, gl, instances, view };
}

it("retains software High recovery through consecutive late game paints without stalling input", () => {
  const { renderer, instances, view } = setupSoftwareHigh();
  // Each late animation callback also has a new game state to draw.
  for (let tick = 1; tick <= 5; tick++) {
    renderer.update(instances, { ...view, cityService: 1 - tick / 10 });
    flush(tick * 200);
    expect(renderer.diagnostics().frames).toBe(tick + 1);
  }
  const phase = renderer.diagnostics().phases["facility-0"];
  flush(1016);
  flush(1112);
  expect(renderer.diagnostics().frames).toBe(6);
  renderer.update(instances, { ...view, cameraX: 1 });
  flush(1128);
  expect(renderer.diagnostics().frames).toBe(7);
  renderer.update(scene(), { ...view, cameraX: 1 });
  flush(1144);
  expect(renderer.diagnostics().frames).toBe(8);
  expect(renderer.diagnostics().phases["facility-0"]).not.toBe(phase);

  // Prompt callbacks during recovery must not themselves extend it.
  for (let time = 1160; time < 2000; time += 16) flush(time);
  expect(renderer.diagnostics().frames).toBe(8);
  flush(2000);
  expect(renderer.diagnostics().frames).toBe(9);
  flush(2016);
  flush(2100);
  expect(renderer.diagnostics().frames).toBe(10);
  renderer.dispose();
});

it("coalesces a software High animation when the previous draw missed a browser frame", () => {
  const { renderer, gl } = setupSoftwareHigh();
  gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
  flush(16);
  gl.clientWaitSync.mockReturnValue(gl.CONDITION_SATISFIED);
  flush(32);
  flush(112);
  expect(renderer.diagnostics().frames).toBe(1);
  flush(200);
  expect(renderer.diagnostics().frames).toBe(2);
  renderer.dispose();
});

it("yields after a prolonged software High fence wait", () => {
  const { renderer, gl } = setupSoftwareHigh();
  gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
  flush(16);
  flush(200);
  gl.clientWaitSync.mockReturnValue(gl.CONDITION_SATISFIED);
  flush(500);
  flush(999);
  expect(renderer.diagnostics().frames).toBe(1);
  flush(1000);
  expect(renderer.diagnostics().frames).toBe(2);
  renderer.dispose();
});

it("lets other work run after a slow software High draw without delaying new map input", () => {
  const { renderer, instances, view } = setupSoftwareHigh();

  // The previous draw and main-thread work occupied five nominal 100 ms
  // intervals. Don't immediately submit another decorative draw.
  flush(500);
  expect(renderer.diagnostics().frames).toBe(1);
  flush(999);
  expect(renderer.diagnostics().frames).toBe(1);
  flush(1000);
  expect(renderer.diagnostics().frames).toBe(2);

  // A changed camera remains responsive even during the next cooldown.
  flush(1500);
  expect(renderer.diagnostics().frames).toBe(2);
  renderer.update(instances, { ...view, cameraX: 1 });
  flush(1516);
  expect(renderer.diagnostics().frames).toBe(3);
  renderer.dispose();
});

it("waits for outstanding GPU work before animating but paints a changed map immediately", () => {
  const { renderer, gl, canvas } = setup();
  const instances = scene();
  renderer.update(instances, frame);
  flush(0);
  const first = gl.fenceSync.mock.results[0]?.value;
  gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
  flush(16);
  flush(32);
  expect(renderer.diagnostics().frames).toBe(1);
  expect(first).toBeTruthy();
  expect(gl.clientWaitSync).toHaveBeenCalledWith(first, 0, 0);
  expect(callbacks.size).toBe(1);
  gl.clientWaitSync.mockReturnValue(gl.CONDITION_SATISFIED);
  flush(48);
  expect(renderer.diagnostics().frames).toBe(2);
  expect(gl.deleteSync).toHaveBeenCalledWith(first);

  gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
  renderer.update(instances, { ...frame, width: 400 });
  flush(64);
  expect(canvas.style.width).toBe("400px");
  expect(renderer.diagnostics().frames).toBe(3);
  const beforeLoss = gl.fenceSync.mock.results[2].value;
  canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  expect(gl.deleteSync).not.toHaveBeenCalledWith(beforeLoss);
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  gl.fenceSync.mockReturnValueOnce(null);
  flush(80);
  expect(renderer.diagnostics().frames).toBe(4);
  flush(96);
  expect(renderer.diagnostics().frames).toBe(5);
  const last = gl.fenceSync.mock.results[4].value;
  renderer.dispose();
  expect(gl.deleteSync).toHaveBeenCalledWith(last);
  expect(callbacks.size).toBe(0);
});

it("draws idle/reduced scenes once, retains stopped poses and suspends hidden documents", () => {
  const { renderer, gl } = setup();
  renderer.update(scene(), frame);
  flush(0);
  flush(1000);
  const phase = renderer.diagnostics().phases["facility-0"];
  renderer.update(scene(false), frame);
  flush(2000);
  expect(callbacks.size).toBe(0);
  expect(renderer.diagnostics().phases["facility-0"]).toBe(phase);
  expect(renderer.diagnostics().drawCalls).toBe(3);
  renderer.update(scene(), { ...frame, motionAllowed: false });
  flush(3000);
  expect(callbacks.size).toBe(0);
  expect(renderer.diagnostics().phases["facility-0"]).toBe(phase);
  renderer.update(scene(), frame);
  flush(4000);
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: true,
  });
  document.dispatchEvent(new Event("visibilitychange"));
  expect(callbacks.size).toBe(0);
  const draws = gl.drawArraysInstanced.mock.calls.length;
  renderer.update(scene(), {
    ...frame,
    lighting: { ...frame.lighting, direction: [-0.4, 0.8, 0.4] },
  });
  flush(900000);
  expect(gl.drawArraysInstanced).toHaveBeenCalledTimes(draws);
  expect(renderer.diagnostics().light).toEqual(frame.lighting.direction);
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: false,
  });
  document.dispatchEvent(new Event("visibilitychange"));
  flush(1000000);
  expect(renderer.diagnostics().phases["facility-0"]).toBe(phase);
  flush(1001000);
  expect(renderer.diagnostics().phases["facility-0"]).toBeGreaterThan(phase);
  renderer.dispose();
});
it("keeps the idle canvas asleep when React recreates equivalent frame inputs", () => {
  const { renderer, gl } = setup();
  const instances = scene(false);
  const idleFrame = {
    ...frame,
    weather: {
      rain: 0,
      snowfall: 0,
      cloud: 0.4,
      wind: 0.3,
      waterLevel: 0.5,
      snowpack: 0,
    },
  };
  renderer.update(instances, idleFrame);
  flush(0);
  gl.drawArraysInstanced.mockClear();

  renderer.update(instances, {
    ...idleFrame,
    background: [...idleFrame.background],
    lighting: {
      ...idleFrame.lighting,
      direction: [...idleFrame.lighting.direction],
    },
    weather: { ...idleFrame.weather, rain: 0.1 },
  });
  flush(16);
  expect(gl.drawArraysInstanced).not.toHaveBeenCalled();
  expect(renderer.diagnostics().frames).toBe(1);

  renderer.update(instances, { ...idleFrame, cameraX: 5 });
  flush(32);
  expect(renderer.diagnostics().frames).toBe(2);
  renderer.dispose();
});

it("paints city service changes without uploading any geometry", () => {
  const { renderer, gl } = setup();
  const city: MapInstance = {
    id: "city",
    model: getStructureModel("city-small"),
    position: [0, 0, 0],
    active: false,
    fog: 0,
    onPlayerGrid: true,
  };
  const instances = [city];
  renderer.update(instances, { ...frame, motionAllowed: false });
  flush(0);
  gl.bufferData.mockClear();
  gl.bufferSubData.mockClear();
  gl.uniform1f.mockClear();

  renderer.update(instances, {
    ...frame,
    motionAllowed: false,
    cityService: 0.5,
  });
  flush(16);

  expect(renderer.diagnostics().frames).toBe(2);
  expect(gl.uniform1f).toHaveBeenCalledWith({ name: "uCityService" }, 0.5);
  expect(gl.bufferData).not.toHaveBeenCalled();
  expect(gl.bufferSubData).not.toHaveBeenCalled();
  renderer.dispose();
});

it("uploads only the latest visible scene when several updates arrive before paint", () => {
  const { renderer, gl } = setup();
  const first = scene(false);
  const latest = [{ ...first[0], id: "latest" }];
  renderer.update(first, frame);
  renderer.update(latest, { ...frame, cameraX: 100, visible: false });
  flush(0);
  expect(gl.createBuffer).not.toHaveBeenCalled();

  renderer.update(first, frame);
  renderer.update(latest, frame);
  expect(callbacks.size).toBe(1);
  expect(gl.createBuffer).not.toHaveBeenCalled();
  flush(16);
  expect(gl.bufferSubData).toHaveBeenCalledTimes(2);
  expect(renderer.diagnostics(true).scene?.map(({ id }) => id)).toEqual([
    "latest",
  ]);
  renderer.dispose();
});

it.each([TICK_MS.SLOW, TICK_MS.NORMAL, 48])(
  "moves light and shadows between updates at a %i ms tick interval",
  (lightingTransitionMs) => {
    const { renderer, gl } = setup();
    const instances = scene(false);
    const before = { ...frame, lightingTransitionMs };
    renderer.update(instances, before);
    flush(0);
    expect(callbacks.size).toBe(0);

    jest.spyOn(performance, "now").mockReturnValue(1000);
    const after: MapFrame = {
      ...before,
      lighting: { ...frame.lighting, direction: [0, 1, 0], shadow: 0.3 },
    };
    renderer.update(instances, after);
    flush(1000 + lightingTransitionMs / 4);
    const first = renderer.diagnostics().light;
    expect(first[0]).toBeLessThan(before.lighting.direction[0]);
    expect(first[0]).toBeGreaterThan(after.lighting.direction[0]);
    const shadows = gl.uniform1f.mock.calls.filter(
      ([uniform]) => uniform.name === "uShadowAlpha",
    );
    expect(shadows[shadows.length - 1][1]).toBeCloseTo(0.225);

    // Changing camera position during the same simulation tick retains the transition.
    renderer.update(instances, {
      ...after,
      cameraX: 5,
      lighting: { ...after.lighting },
    });
    flush(1000 + lightingTransitionMs / 2);
    expect(renderer.diagnostics().light[0]).toBeLessThan(first[0]);
    flush(1000 + lightingTransitionMs);
    expect(renderer.diagnostics().light).toEqual(after.lighting.direction);
    expect(callbacks.size).toBe(0);
    renderer.dispose();
  },
);
it.each([false, true])(
  "holds the painted sky when paused during a lighting transition (hidden: %s)",
  (hide) => {
    const { renderer } = setup();
    const instances = scene(false);
    const before = { ...frame, lightingTransitionMs: TICK_MS.SLOW };
    renderer.update(instances, before);
    flush(0);

    const after: MapFrame = {
      ...before,
      lighting: { ...frame.lighting, direction: [0, 1, 0] },
    };
    jest.spyOn(performance, "now").mockReturnValue(1000);
    renderer.update(instances, after);
    flush(1050);
    const light = renderer.diagnostics().light;
    if (hide) {
      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
    }
    const paused = { ...after, lightingTransitionMs: undefined };
    renderer.update(instances, {
      ...paused,
      visible: !hide,
      motionAllowed: !hide,
    });
    if (hide) {
      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      renderer.update(instances, paused);
    }
    flush(1200);
    expect(renderer.diagnostics().light).toEqual(light);
    expect(callbacks.size).toBe(0);
    renderer.dispose();
  },
);
it("blends a changing weather reading on the same forest mesh and holds it when paused", () => {
  const { renderer, gl } = setup();
  const forest = getTerrainModel("forest", { adjacentEdges: 1 });
  const instances = scene(false).map((tile) => ({ ...tile, model: forest }));
  const initial = {
    ...frame,
    lightingTransitionMs: 48,
    weather: {
      rain: 0,
      snowfall: 0,
      cloud: 0.2,
      wind: 0,
      waterLevel: 0.5,
      snowpack: 0,
      dryness: 0.3,
    },
  };
  const rainy = {
    ...initial,
    weather: { ...initial.weather, cloud: 0.8, dryness: 0.7 },
  };
  const dryness = () =>
    gl.uniform1f.mock.calls
      .filter(([uniform]) => uniform.name === "uGroundDryness")
      .at(-1)![1];
  const cloud = () =>
    gl.uniform4f.mock.calls
      .filter(([uniform]) => uniform.name === "uWeather")
      .at(-1)![1];

  renderer.update(instances, initial);
  flush(0);
  expect(dryness()).toBe(0.3);
  expect(cloud()).toBe(0.2);
  gl.bufferSubData.mockClear();

  jest.spyOn(performance, "now").mockReturnValue(1000);
  renderer.update(instances, rainy);
  flush(1024);
  expect(dryness()).toBeCloseTo(0.5);
  expect(cloud()).toBeCloseTo(0.5);
  expect(gl.bufferSubData).not.toHaveBeenCalled();
  renderer.update(instances, { ...rainy, lightingTransitionMs: undefined });
  flush(1200);
  expect(dryness()).toBeCloseTo(0.5);

  renderer.update(instances, {
    ...rainy,
    motionAllowed: false,
    prefersReducedMotion: true,
  });
  flush(1300);
  expect(dryness()).toBe(0.7);
  expect(cloud()).toBe(0.8);
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it("keeps weather easing when each paint starts with a new forecast", () => {
  const { renderer, gl } = setup();
  const instances = scene(false);
  const initial = {
    ...frame,
    lightingTransitionMs: 48,
    weather: {
      rain: 0,
      snowfall: 0,
      cloud: 0,
      wind: 0,
      waterLevel: 0.5,
      snowpack: 0,
      dryness: 0,
    },
  };
  renderer.update(instances, initial);
  flush(1000);
  const now = jest.spyOn(performance, "now");
  const cloud = () =>
    gl.uniform4f.mock.calls
      .filter(([uniform]) => uniform.name === "uWeather")
      .at(-1)![1];
  let paintedCloud = cloud();
  [0.4, 0.5, 0.6, 0.7].forEach((target, index) => {
    const timestamp = 1016 + index * 16;
    now.mockReturnValue(timestamp);
    renderer.update(instances, {
      ...initial,
      weather: { ...initial.weather, cloud: target },
    });
    flush(timestamp);
    expect(cloud()).toBeGreaterThanOrEqual(
      paintedCloud + (index === 0 ? 0 : 0.001),
    );
    expect(cloud()).toBeLessThan(target);
    paintedCloud = cloud();
  });
  flush(1112);
  expect(cloud()).toBe(0.7);
  renderer.dispose();
});
it("rebuilds lost GPU resources and notifies readiness only after restored drawing", () => {
  const { renderer, canvas, gl, state } = setup();
  renderer.update(scene(), frame);
  flush(0);
  flush(1000);
  const phase = renderer.diagnostics().phases["facility-0"];
  const lost = new Event("webglcontextlost", { cancelable: true });
  canvas.dispatchEvent(lost);
  expect(lost.defaultPrevented).toBe(true);
  expect(callbacks.size).toBe(0);
  expect(state).toHaveBeenLastCalledWith("lost");
  expect(renderer.diagnostics().meshCount).toBe(0);
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  expect(state).toHaveBeenLastCalledWith("lost");
  expect(gl.createProgram).toHaveBeenCalledTimes(5);
  expect(gl.createBuffer).toHaveBeenCalledTimes(6);
  flush(1000000);
  expect(gl.createProgram).toHaveBeenCalledTimes(6);
  expect(gl.createBuffer).toHaveBeenCalledTimes(12);
  expect(state).toHaveBeenLastCalledWith("ready");
  expect(renderer.diagnostics().phases["facility-0"]).toBe(phase);
  renderer.dispose();
});
it("fails gracefully without WebGL2", () => {
  const canvas = document.createElement("canvas") as MapCanvas;
  jest.spyOn(canvas, "getContext").mockReturnValue(null);
  const state = jest.fn(),
    renderer = new MapRenderer(canvas, state);
  renderer.update(scene(), frame);
  expect(state).toHaveBeenCalledWith("unavailable");
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it("releases every failed ocean and flat fallback shader and program", () => {
  const gl = mockContext();
  gl.getShaderParameter.mockReturnValue(false);
  const { renderer, state } = setup(gl);
  expect(state).toHaveBeenCalledWith("unavailable");
  expect(gl.deleteShader).toHaveBeenCalledTimes(2);
  expect(gl.deleteProgram).toHaveBeenCalledTimes(2);
  renderer.dispose();
});

it("compiles the ocean shader by default and falls back to a flat sea if rejected", () => {
  const gl = mockContext();
  const sources = new Map<unknown, string>();
  (gl.shaderSource as jest.Mock).mockImplementation(
    (shader: unknown, source: string) => sources.set(shader, source),
  );
  (gl.getShaderParameter as jest.Mock).mockImplementation(
    (shader: unknown) => !sources.get(shader)?.includes("shoreDistance"),
  );
  const { renderer, state } = setup(gl);
  renderer.update([{ ...scene()[0], model: getTerrainModel("ocean") }], frame);
  flush(0);
  expect(state).toHaveBeenLastCalledWith("ready");
  expect(renderer.diagnostics().triangles).toBeGreaterThan(0);
  expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
  renderer.dispose();
});

it.each([
  [true, "ready"],
  [false, "unavailable"],
])(
  "keeps a clear map after a shader warmup failure and handles retry result %s",
  (retry, expectedState) => {
    const gl = mockContext();
    gl.getProgramParameter
      .mockReturnValueOnce(true) // coastal map
      .mockReturnValueOnce(false) // wildfire warmup
      .mockReturnValueOnce(true) // land map
      .mockReturnValueOnce(retry);
    const { renderer, state } = setup(gl);
    renderer.update(scene(false), frame);
    flush(0);
    expect(state).toHaveBeenLastCalledWith("ready");
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);

    const terrain: MapInstance = {
      id: "burning",
      position: [0, 0, 0],
      model: getTerrainModel("hills", { weather: "scorched" }),
      wildfire: { q: 0, r: 0, clearance: 0, forest: false },
      fog: 0,
      active: false,
    };
    renderer.update([terrain], frame);
    flush(16);
    expect(gl.createProgram).toHaveBeenCalledTimes(4);
    expect(state).toHaveBeenLastCalledWith(expectedState);
    renderer.dispose();
  },
);

it("bounds inactive GPU caches while keeping the current visible geometry", () => {
  const { renderer, gl } = setup();
  for (let i = 0; i < 150; i++) {
    const mesh = new MeshBuilder()
      .box([0, 0.2, 0], [0.2, 0.4, 0.2], [0.5, 0.6, 0.7])
      .build();
    renderer.update(
      [
        {
          ...scene(false)[0],
          model: { ...model, key: `variant-${i}`, parts: [{ mesh }] },
        },
      ],
      frame,
    );
    flush(i * 16);
  }
  expect(renderer.diagnostics().meshCount).toBeLessThanOrEqual(65);
  expect(renderer.diagnostics().instanceCount).toBe(1);
  expect(renderer.diagnostics().drawCalls).toBe(1);
  expect(gl.deleteBuffer.mock.calls.length).toBeGreaterThan(0);
  renderer.dispose();
  expect(gl.deleteBuffer).toHaveBeenCalledTimes(
    gl.createBuffer.mock.calls.length,
  );
  expect(gl.deleteVertexArray).toHaveBeenCalledTimes(
    gl.createVertexArray.mock.calls.length,
  );
});

it("stops requesting frames when active models are offscreen or the surface has no size", () => {
  const { renderer } = setup();
  renderer.update(
    [scene(false)[0], { ...scene()[1], position: [100, 0, 100] }],
    frame,
  );
  flush(0);
  expect(renderer.diagnostics().instanceCount).toBe(1);
  expect(callbacks.size).toBe(0);
  renderer.update(scene(), { ...frame, width: 0 });
  expect(callbacks.size).toBe(0);
  renderer.update(scene(), frame);
  flush(1000000);
  expect(renderer.diagnostics().phases["facility-0"]).toBe(0);
  expect(callbacks.size).toBe(1);
  renderer.dispose();
});

it("retains static uploads across animation and lighting-only updates", () => {
  const { renderer, gl } = setup();
  const instances = scene();
  renderer.update(instances, frame);
  flush(0);
  // Receivers, the shared opaque/shadow batch, and steam upload once each.
  expect(gl.bufferSubData).toHaveBeenCalledTimes(3);
  flush(1000);
  expect(gl.bufferSubData).toHaveBeenCalledTimes(5);
  renderer.update(instances, { ...frame, motionAllowed: false });
  flush(2000);
  const uploads = gl.bufferSubData.mock.calls.length;
  renderer.update(instances, {
    ...frame,
    motionAllowed: false,
    lighting: { ...frame.lighting, direction: [-0.4, 0.8, 0.4] },
  });
  flush(3000);
  expect(gl.bufferSubData).toHaveBeenCalledTimes(uploads);
  expect(renderer.diagnostics().light).toEqual([-0.4, 0.8, 0.4]);
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it("releases resources and reports the renderer unavailable when a frame upload fails", () => {
  const { renderer, gl, state } = setup();
  renderer.update(scene(), frame);
  gl.bufferSubData.mockImplementationOnce(() => {
    throw new Error("GPU upload failed");
  });
  expect(() => flush(0)).not.toThrow();
  expect(state).toHaveBeenLastCalledWith("unavailable");
  expect(renderer.diagnostics().meshCount).toBe(0);
  expect(callbacks.size).toBe(0);
  expect(gl.deleteBuffer).toHaveBeenCalledTimes(6);
  expect(gl.deleteProgram).toHaveBeenCalledTimes(3);
  renderer.dispose();
  expect(gl.deleteProgram).toHaveBeenCalledTimes(3);
});

it("stays unavailable and discards buffers after an allocation reports OUT_OF_MEMORY", () => {
  const { renderer, gl, state } = setup();
  gl.bufferData.mockImplementation((_target, _data, usage) => {
    if (usage === gl.DYNAMIC_DRAW)
      gl.getError.mockReturnValue(gl.OUT_OF_MEMORY);
  });
  renderer.update(scene(), frame);
  flush(0);
  expect(state.mock.calls).toEqual([["unavailable"]]);
  expect(renderer.diagnostics().meshCount).toBe(0);
  expect(gl.deleteBuffer).toHaveBeenCalledTimes(6);
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it("retains the fallback if growing instance storage fails after the map is ready", () => {
  const { renderer, gl, state } = setup();
  const tiles = scene();
  renderer.update(tiles, frame);
  flush(0);
  expect(state).toHaveBeenLastCalledWith("ready");
  gl.bufferData.mockImplementation((_target, _data, usage) => {
    if (usage === gl.DYNAMIC_DRAW)
      gl.getError.mockReturnValue(gl.OUT_OF_MEMORY);
  });
  renderer.update([...tiles, { ...tiles[0], id: "another-tile" }], frame);
  flush(16);
  expect(state).toHaveBeenLastCalledWith("unavailable");
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it("can restore a context lost during the first buffer upload", () => {
  const { renderer, canvas, gl, state } = setup();
  gl.bufferSubData.mockImplementationOnce(() => {
    gl.getError.mockReturnValueOnce(gl.CONTEXT_LOST_WEBGL);
    gl.isContextLost.mockReturnValueOnce(true);
  });
  renderer.update(scene(), frame);
  flush(0);
  expect(state.mock.calls).toEqual([["lost"]]);
  expect(gl.deleteBuffer).not.toHaveBeenCalled();
  const lost = new Event("webglcontextlost", { cancelable: true });
  canvas.dispatchEvent(lost);
  expect(lost.defaultPrevented).toBe(true);
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  flush(1000);
  expect(state.mock.calls).toEqual([["lost"], ["ready"]]);
  renderer.dispose();
});

it("keeps distinct caster subsets correct when a mesh is shared across passes", () => {
  const { renderer, gl } = setup();
  const mesh = model.parts[1].mesh;
  const sharedModel: MapModel = {
    ...model,
    parts: [
      { mesh, castsShadow: true, position: [-0.2, 0, 0] },
      { mesh, position: [0.2, 0, 0] },
    ],
  };
  renderer.update([{ ...scene(false)[0], model: sharedModel }], frame);
  flush(0);
  expect(gl.drawArraysInstanced.mock.calls.map((call) => call[3])).toEqual([
    2, 1,
  ]);
  expect(
    gl.bufferSubData.mock.calls.map((call) => (call[2] as Float32Array).length),
  ).toEqual([48, 24]);
  renderer.update([{ ...scene(false)[0], model: sharedModel }], frame);
  flush(1000);
  expect(gl.drawArraysInstanced.mock.calls.map((call) => call[3])).toEqual([
    2, 1, 2, 1,
  ]);
  expect(gl.bufferSubData).toHaveBeenCalledTimes(4);
  renderer.dispose();
});

it("releases partially initialized geometry when a vertex upload fails", () => {
  const { renderer, gl, state } = setup();
  gl.bufferData.mockImplementationOnce(() => {
    throw new Error("GPU vertex upload failed");
  });
  renderer.update(scene(), frame);
  expect(() => flush(0)).not.toThrow();
  expect(state).toHaveBeenLastCalledWith("unavailable");
  expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
  expect(gl.deleteVertexArray).toHaveBeenCalledTimes(1);
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it("updates corner fog without changing the center style or displacing frost", () => {
  const { renderer, gl } = setup();
  const terrain = {
    ...scene(false)[0],
    id: "terrain:plain",
    model: { ...model, parts: [model.parts[0]] },
    frost: true,
  };
  for (const cornerFog of [0x333334, undefined]) {
    renderer.update([{ ...terrain, cornerFog }], frame);
    gl.bufferSubData.mockClear();
    flush(0);
    const pose = gl.bufferSubData.mock.calls[0][2] as Float32Array;
    expect(pose[16]).toBe(0);
    expect(pose[18]).toBe(cornerFog ? -cornerFog : 0);
    expect(pose[19]).toBe(1);
    expect(pose[23]).toBe(1);
  }
  renderer.dispose();
});

it("highlights landmark buildings and bridge spans without brightening city streets or lamps", () => {
  const { renderer, gl } = setup();
  const mesh = model.parts[0].mesh;
  const buildings: MapModel = {
    ...model,
    parts: [
      { mesh },
      { mesh, material: "city-avenue" },
      { mesh, material: "city-window" },
    ],
  };
  for (const id of ["city:home", "landmark:home"]) {
    renderer.update([{ ...scene(false)[0], id, model: buildings }], frame);
    gl.bufferSubData.mockClear();
    flush(0);
    const pose = gl.bufferSubData.mock.calls[0][2] as Float32Array;
    const body = pose.subarray(0, 24),
      span = pose.subarray(24, 48),
      lamp = pose.subarray(48, 72);
    expect(body[21]).toBeCloseTo(id === "landmark:home" ? 1.14 : 1);
    expect(span[21]).toBe(body[21]);
    expect(lamp[21]).toBe(1);
  }
  renderer.dispose();
});

it("batches explicit facility materials, lights only producing windows, and preserves fog", () => {
  const { renderer, gl } = setup();
  const mesh = model.parts[0].mesh;
  const materials: MapModel = {
    ...model,
    parts: [
      { mesh, material: "facility-surface" },
      { mesh, material: "facility-window" },
      { mesh },
    ],
  };
  let allocations: number | undefined;
  for (const fog of [0, 3] as const) {
    let idleSaturation = 0;
    for (const state of [
      { active: false, producing: false },
      { active: true, producing: false },
      { active: true, producing: true },
    ]) {
      renderer.update(
        [{ ...scene()[0], ...state, fog, model: materials }],
        frame,
      );
      gl.bufferSubData.mockClear();
      flush(0);
      expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
      const pose = gl.bufferSubData.mock.calls[0][2] as Float32Array;
      const surface = pose.subarray(0, 24),
        window = pose.subarray(24, 48),
        ordinary = pose.subarray(48, 72);
      if (!state.active) idleSaturation = surface[19];
      expect(surface[19] - idleSaturation).toBeGreaterThanOrEqual(
        state.active ? 0.01 : 0,
      );
      expect(surface[20]).toBe(0);
      expect(window[20]).toBe(state.producing ? 1 : 0);
      expect(ordinary[19]).toBeCloseTo(fog === 0 ? 1 : 0.66);
      expect(ordinary[20]).toBe(0);
      expect(ordinary[21]).toBe(1);
      // Active plant walls and glazing need contrast even when charging
      // without lit windows. Idle facilities retain the neutral multiplier.
      expect(surface[21]).toBeGreaterThanOrEqual(state.active ? 1.1 : 1);
      expect(surface[21]).toBeLessThanOrEqual(state.active ? 1.2 : 1);
      expect(window[21]).toBe(surface[21]);
      expect(surface[16]).toBeCloseTo(fog === 0 ? 0 : 0.22);
      expect(surface[19]).toBeLessThanOrEqual(fog === 0 ? 1.31 : 0.661);
      expect(renderer.diagnostics(true).scene![0].producing).toBe(
        state.producing,
      );
      expect(renderer.diagnostics().drawCalls).toBe(1);
      expect(renderer.diagnostics().meshCount).toBe(1);
      expect(callbacks.size).toBe(0);
      allocations ??= gl.bufferData.mock.calls.length;
      expect(gl.bufferData).toHaveBeenCalledTimes(allocations);
    }
  }
  renderer.dispose();
});

it("retains the motion phase while charging switches to discharge and materials rebuild", () => {
  const { renderer } = setup();
  const charging = { ...scene()[0], active: true, producing: false };
  renderer.update([charging], frame);
  flush(0);
  flush(1000);
  const phase = renderer.diagnostics().phases["facility-0"];
  expect(phase).toBeGreaterThan(0);
  renderer.update([{ ...charging, producing: true }], {
    ...frame,
    playbackRate: 0.7,
  });
  flush(2000);
  expect(renderer.diagnostics().phases["facility-0"]).toBeCloseTo(
    phase + (0.7 * Math.PI * 2) / 8,
  );
  renderer.dispose();
});

it("raises river and lake water in the same draw passes when the watershed gets wetter", () => {
  const { renderer, gl } = setup();
  const instances: MapInstance[] = (
    ["lake", "river", "ocean", "headwaters"] as const
  ).map((kind, index) => ({
    id: kind,
    model:
      kind === "headwaters"
        ? getTerrainModel("river", { ports: [1] })
        : getTerrainModel(kind),
    position: [index, 0, 0],
    active: false,
    fog: 0,
  }));
  const weather = {
    rain: 0,
    snowfall: 0,
    cloud: 0.4,
    wind: 0.25,
    waterLevel: 0,
    snowpack: 0.2,
  };
  renderer.update(instances, { ...frame, weather: weather });
  flush(0);
  const dry = renderer.diagnostics(true);
  const surfaces = (stats: typeof dry) =>
    stats.scene!.map(
      ({ id, waterSurfaceY }) => [id, waterSurfaceY?.[0]] as const,
    );
  const dryLevels = Object.fromEntries(surfaces(dry));
  expect(dryLevels.lake).toBeCloseTo(WATERSHED_LEVEL_OFFSETS[0]);
  expect(dryLevels.river).toBeCloseTo(dryLevels.lake!);
  expect(dryLevels.ocean).toBe(0);
  expect(dryLevels.headwaters).toBeGreaterThan(dryLevels.lake! + 0.03);
  expect(dryLevels.headwaters).toBeLessThan(0);
  expect(gl.uniform4f).toHaveBeenCalledWith(
    { name: "uWeather" },
    0.4,
    0.25,
    0,
    0.2,
  );

  gl.bufferSubData.mockClear();
  renderer.update(instances, {
    ...frame,
    weather: { ...weather, waterLevel: 1 },
  });
  expect(renderer.diagnostics(true).scene).toEqual(dry.scene);
  flush(100);
  const wet = renderer.diagnostics(true);
  const wetLevels = Object.fromEntries(surfaces(wet));
  expect(wetLevels.lake).toBeGreaterThan(dryLevels.lake! + 0.04);
  expect(wetLevels.river).toBeCloseTo(wetLevels.lake!);
  expect(wetLevels.ocean).toBe(dryLevels.ocean);
  expect(wetLevels.headwaters).toBeCloseTo(wetLevels.river!);
  expect(wet.drawCalls).toBe(dry.drawCalls);
  expect(gl.bufferSubData).not.toHaveBeenCalled();
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it("fades dry stream relief with stored reservoir level, independently of weather", () => {
  const { renderer, gl } = setup();
  const river = getTerrainModel("river", {
    ports: [1],
    riverCourse: "source",
    riverWidths: 1 << 2,
  });
  const reservoir = {
    ...scene()[0],
    model: lakeReservoirTerrain(river),
    position: [0, 0, 0] as const,
  };
  const level = (
    waterLevel: number,
    weatherLevel = 0,
    model = reservoir.model,
  ) => {
    renderer.update([{ ...reservoir, model, waterLevel }], {
      ...frame,
      weather: {
        rain: 0,
        snowfall: 0,
        cloud: 0,
        wind: 0,
        waterLevel: weatherLevel,
        snowpack: 0,
      },
    });
    flush(0);
    return renderer.diagnostics(true).scene![0].waterSurfaceY![0];
  };
  expect(level(0)).toBeGreaterThan(WATERSHED_LEVEL_OFFSETS[0]);
  expect(level(1)).toBeCloseTo(WATERSHED_LEVEL_OFFSETS[1], 6);
  expect(level(0.5, 0)).toBeCloseTo(level(0.5, 1), 6);
  expect(level(0.5, 0, river)).toBeLessThan(level(0.5, 1, river));
  const sources = gl.shaderSource.mock.calls.map((call: unknown[]) =>
    String(call[1]),
  );
  expect(sources).toContainEqual(
    expect.stringMatching(
      /world\.y\s*-=\s*aPosition\.y\s*\*\s*\(fixedWaterHeight\s*\?\s*aMaterial\.y\s*:\s*uWeather\.z\)/,
    ),
  );
  renderer.dispose();
});

it("shades joined reservoir water like the tailwater while applying independent heights", () => {
  const { renderer, gl } = setup();
  const lake = getTerrainModel("lake", { ports: [1, 4] });
  const start: MapInstance = {
    id: "terrain:dam",
    model: hydroTerrain(lake, 3, true),
    position: [0, 0, 0],
    active: false,
    fog: 0,
  };
  const basin = {
    ...start,
    id: "terrain:reservoir",
    model: lakeReservoirTerrain(lake),
    position: [-1, 0, 0] as const,
  };
  const render = (fill: number | undefined, weatherLevel: number) => {
    const waterOnly = (instance: MapInstance) => ({
      ...instance,
      waterLevel: fill,
      model: {
        ...instance.model,
        parts: instance.model.parts.filter(
          (part) => part.material === "river-water" || part.waterLevelRange,
        ),
      },
    });
    renderer.update([waterOnly(start), waterOnly(basin)], {
      ...frame,
      weather: {
        rain: 0,
        snowfall: 0,
        cloud: 0,
        wind: 0,
        waterLevel: weatherLevel,
        snowpack: 0,
      },
    });
    gl.bufferSubData.mockClear();
    flush(0);
    const poses = gl.bufferSubData.mock.calls.flatMap(([, , data]) =>
      Array.from({ length: data.length / 24 }, (_, i) => data[i * 24 + 22]),
    );
    expect(new Set(poses).size).toBe(1);

    const drawn = renderer.diagnostics(true).scene!;
    const [level] = drawn.find(({ id }) => id === basin.id)!.waterSurfaceY!;
    const dam = drawn.find(({ id }) => id === start.id)!.waterSurfaceY!;
    const tailwater = WATERSHED_LEVEL_OFFSETS[weatherLevel];
    expect(dam).toEqual(expect.arrayContaining([level]));
    expect(
      dam.find((height) => Math.abs(height - tailwater) < 1e-7),
    ).toBeDefined();
    return level;
  };

  expect(render(0, 1)).toBeCloseTo(WATERSHED_LEVEL_OFFSETS[0]);
  expect(render(1, 0)).toBeCloseTo(WATERSHED_LEVEL_OFFSETS[1]);
  expect(render(undefined, 1)).toBeCloseTo(WATERSHED_LEVEL_OFFSETS[1]);
  renderer.dispose();
});

it("keeps the underlying routed current submitted at the active tailwater outlet", () => {
  const { renderer, gl } = setup();
  const river = getTerrainModel("river", { ports: [1, 4] });
  const bearing = Math.PI / 2;
  const damRoute = packRiverCurrent([1, 4], 1, 1, 0, false);
  const nextRoute = packRiverCurrent([1, 4], 1, 0, 0, false);
  const [dam, downstream] = scene(false);
  const nextTile = {
    ...downstream,
    model: river,
    riverCurrent: nextRoute,
  };
  const damTile = {
    ...dam,
    model: hydroTerrain(river, bearing),
    riverCurrent: damRoute,
  };
  const currents = (spillwayActive: boolean, time: number) => {
    gl.bufferSubData.mockClear();
    renderer.update([{ ...damTile, spillwayActive }, nextTile], {
      ...frame,
      graphicsQuality: "high",
    });
    flush(time);
    return gl.bufferSubData.mock.calls
      .map(([, , pose]) => pose)
      .filter((pose) => pose[22] === 6)
      .map((pose) => ({ x: pose[12], route: pose[20], profile: pose[21] }))
      .sort((a, b) => a.x - b.x);
  };
  expect(currents(false, 0)).toEqual([
    { x: 0, route: damRoute, profile: 1 },
    { x: 1, route: nextRoute, profile: 1 },
  ]);
  const running = currents(true, 16);
  expect(running).toHaveLength(2);
  expect(running.map(({ route }) => route)).toEqual([damRoute, nextRoute]);
  expect(running[0].profile).toBeLessThan(0);
  expect(running[1]).toEqual({ x: 1, route: nextRoute, profile: 1 });
  renderer.dispose();
});

it("keeps empty hydro level with its river and fills only the upstream side", () => {
  const { renderer, gl } = setup();
  const riverModel = getTerrainModel("river", { ports: [1, 4] });
  const hydroModel = hydroTerrain(riverModel, 3);
  const base: MapInstance = {
    id: "river",
    model: riverModel,
    position: [0, 0, 0],
    active: false,
    fog: 0,
  };
  const basin = {
    ...base,
    id: "hydro",
    model: hydroModel,
    position: [1, 0, 0] as const,
  };
  const surfaces = (weatherLevel: number, stored: number) => {
    renderer.update([base, { ...basin, waterLevel: stored }], {
      ...frame,
      weather: {
        rain: 0,
        snowfall: 0,
        cloud: 0,
        wind: 0,
        waterLevel: weatherLevel,
        snowpack: 0,
      },
    });
    flush(0);
    return Object.fromEntries(
      renderer
        .diagnostics(true)
        .scene!.map(({ id, waterSurfaceY }) => [id, waterSurfaceY!]),
    );
  };
  for (const weather of [0, 0.8]) {
    const empty = surfaces(weather, 0);
    expect(empty.hydro).toEqual([empty.river[0], empty.river[0]]);
    gl.bufferSubData.mockClear();
    const full = surfaces(weather, 1);
    const [upstream, downstream] = full.hydro;
    expect(upstream).toBeGreaterThan(0);
    expect(downstream).toBe(empty.river[0]);
    expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
  }
  renderer.dispose();
});

it("raises real Hydro and upper Pumped Hydro water while lowering the lower basin", () => {
  const { renderer, gl } = setup();
  const instances: MapInstance[] = (["hydro", "pumped-hydro"] as const).map(
    (kind, index) => ({
      id: kind,
      model: getStructureModel(kind),
      position: [index, 0, 0],
      active: false,
      fog: 0,
      waterLevel: 0,
    }),
  );
  const staticTiles = scene(false);
  renderer.update([...staticTiles, ...instances], frame);
  flush(0);
  const water = () => {
    const scene = renderer.diagnostics(true).scene!;
    return instances.map(
      ({ id }) => scene.find((item) => item.id === id)!.waterSurfaceY!,
    );
  };
  const [emptyHydro, emptyPumped] = water();
  expect(emptyHydro).toBeUndefined();
  expect(emptyPumped).toHaveLength(2);

  gl.bufferSubData.mockClear();
  const filled = instances.map((instance) => ({ ...instance, waterLevel: 1 }));
  renderer.update([...staticTiles, ...filled], frame);
  flush(100);
  const [, fullPumped] = water();
  expect(gl.bufferSubData).toHaveBeenCalledTimes(2);
  expect(fullPumped[0]).toBeGreaterThan(emptyPumped[0] + 0.18);
  expect(fullPumped[1]).toBeLessThan(emptyPumped[1] - 0.04);

  gl.bufferSubData.mockClear();
  renderer.update([...staticTiles, instances[0], filled[1]], frame);
  flush(200);
  expect(water()).toEqual([emptyHydro, fullPumped]);
  expect(gl.bufferSubData).not.toHaveBeenCalled();
  renderer.dispose();
});

it.each([
  ["small", 0],
  ["medium", 3],
  ["large", -3],
] as const)(
  "keeps %s hydro flow strips on the chute at bearing %i throughout the animation",
  (size, bearing) => {
    const { renderer, gl } = setup();
    const dam = facingDam(getStructureModel("hydro", [], size), bearing);
    const [sheet, strips] = dam.parts.filter(
      (part) => part.material === "spillway-water",
    );
    const { positions, normals } = sheet.mesh;
    const bottom = positions[1];
    const top = positions[7];
    renderer.update(
      [{ ...scene()[0], model: { ...dam, parts: [strips] } }],
      frame,
    );

    function sample(timestamp: number): number {
      gl.bufferSubData.mockClear();
      flush(timestamp);
      expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
      const pose = gl.bufferSubData.mock.calls[0][2] as Float32Array;
      const vertices = strips.mesh.positions;
      for (let i = 0; i < vertices.length; i += 3) {
        const x = vertices[i] + pose[12];
        const y = vertices[i + 1] + pose[13];
        const z = vertices[i + 2] + pose[14];
        const clearance =
          (x - positions[0]) * normals[0] +
          (y - positions[1]) * normals[1] +
          (z - positions[2]) * normals[2];
        expect(clearance).toBeGreaterThan(0);
        expect(y).toBeGreaterThan(bottom);
        expect(y).toBeLessThan(top);
      }
      return pose[13];
    }

    sample(0);
    const highest = sample(2000);
    const lowest = sample(6000);
    expect(highest - lowest).toBeGreaterThan(0.025 * MAP_DAM_HEIGHT_SCALE);
    renderer.dispose();
  },
);

it("uploads the frost material when cold starts and ends while keeping surface water clear", () => {
  const { renderer, gl } = setup();
  const mesh = model.parts[0].mesh;
  const shoreline: MapModel = {
    ...model,
    parts: [{ mesh }, { mesh, material: "watershed-water" }],
  };
  for (const frost of [false, true, false]) {
    renderer.update([{ ...scene()[0], model: shoreline, frost }], frame);
    gl.bufferSubData.mockClear();
    flush(0);
    expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
    const pose = gl.bufferSubData.mock.calls[0][2] as Float32Array;
    expect(pose[23]).toBe(frost ? 1 : 0);
    expect(pose[47]).toBe(0);
    expect(renderer.diagnostics().meshCount).toBe(1);
  }
  renderer.dispose();
});

it("hands each ocean tile its shore mask instead of frost", () => {
  const { renderer, gl } = setup();
  const mesh = model.parts[0].mesh;
  const sea: MapModel = {
    ...model,
    parts: [{ mesh, material: "ocean-water" }],
  };
  const ocean = { ...scene()[0], model: sea, frost: true, shore: 0 };
  for (const shore of [0b110, 0b10_0000_0000_0001]) {
    renderer.update([{ ...ocean, shore }], frame);
    gl.bufferSubData.mockClear();
    flush(0);
    const pose = gl.bufferSubData.mock.calls[0][2] as Float32Array;
    expect(pose[22]).toBe(OCEAN_WATER_MATERIAL);
    expect(pose[23]).toBe(shore);
  }
  renderer.dispose();
});

test("hail accelerates down and rebounds twice with decreasing height", () => {
  expect(hailstoneRise(0.2) - hailstoneRise(0.1)).toBeGreaterThan(
    hailstoneRise(0.5) - hailstoneRise(0.4),
  );
  expect(hailstoneRise(0.57)).toBe(0);
  expect(hailstoneRise(0.69)).toBeGreaterThan(hailstoneRise(0.86));
  expect(hailstoneRise(0.86)).toBeGreaterThan(hailstoneRise(0.99));
  expect(hailstoneRise(0.99)).toBe(0);
});

test.each([
  [390, 48],
  [1280, 84],
])(
  "at %i px hail batches %i solid stones and stops offscreen",
  (width, budget) => {
    const { renderer, gl } = setup();
    const hail = hailModel(
      getTerrainModel("plains"),
      getStructureModel("solar-hail-damaged"),
      0,
      0,
    );
    const instances = Array.from({ length: 8 }, (_, index): MapInstance => ({
      id: `hail:${index}`,
      position: [index * 0.08, 0, 0],
      model: hail,
      fog: 0,
      active: true,
    }));
    const visible = { ...frame, width, scale: 0.5 };
    renderer.update(instances, visible);
    flush(0);
    expect(gl.drawArraysInstanced).toHaveBeenCalledTimes(1);
    expect(gl.drawArraysInstanced).toHaveBeenLastCalledWith(
      gl.TRIANGLES,
      0,
      24,
      budget,
    );
    const before = renderer.diagnostics(true).scene![0].max[1];
    flush(150);
    expect(renderer.diagnostics(true).scene![0].max[1]).not.toBe(before);
    renderer.update(instances, { ...visible, motionAllowed: false });
    flush(200);
    const held = renderer.diagnostics().phases["hail:0"];
    expect(callbacks.size).toBe(0);
    gl.bufferSubData.mockClear();
    renderer.update(instances, {
      ...visible,
      motionAllowed: false,
      scale: visible.scale * 1.01,
    });
    flush(300);
    expect(gl.bufferSubData).toHaveBeenCalled();
    renderer.update(instances, {
      ...visible,
      scale: visible.scale * 1.01,
      cameraX: 10_000,
    });
    flush(400);
    expect(renderer.diagnostics().drawCalls).toBe(0);
    expect(renderer.diagnostics().phases["hail:0"]).toBe(held);
    expect(callbacks.size).toBe(0);
    renderer.dispose();
  },
);

it("uses high-precision integers for the full 18-bit ocean shoreline mask", () => {
  const { gl, renderer } = setup();
  const sources: string[] = gl.shaderSource.mock.calls.map((call: unknown[]) =>
    String(call[1]),
  );
  const coastal = sources.find((source) =>
    source.includes("float shoreDistance("),
  )!;
  expect(coastal.slice(0, coastal.indexOf("float shoreDistance("))).toMatch(
    /precision\s+highp\s+int\s*;/,
  );
  expect(coastal).toMatch(
    /float shoreDistance\(\s*vec2 local,\s*uint mask\s*\)/,
  );
  expect(
    coastal.slice(
      coastal.indexOf("float shoreDistance("),
      coastal.indexOf(")", coastal.indexOf("float shoreDistance(")),
    ),
  ).not.toMatch(/mediump|lowp/);
  renderer.dispose();
});

it.each([
  ["llvmpipe (LLVM 15.0.0, 256 bits)", 1920, 1080, false, 1074, 604],
  [
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))",
    1920,
    1080,
    false,
    1074,
    604,
  ],
  [
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))",
    7680,
    4320,
    false,
    1074,
    604,
  ],
  [
    "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
    1920,
    1080,
    true,
    1920,
    1080,
  ],
])(
  "selects shoreline detail and physical resolution for %s at %i×%i",
  (rendererName, width, height, shoreline, drawWidth, drawHeight) => {
    const gl = mockContext();
    const sources: string[] = [];
    gl.shaderSource.mockImplementation((_shader: unknown, source: string) => {
      sources.push(source);
    });
    Object.assign(gl, {
      getExtension: jest.fn((name: string) =>
        name === "WEBGL_debug_renderer_info"
          ? { UNMASKED_RENDERER_WEBGL: 0x9246 }
          : null,
      ),
      getParameter: jest.fn(() => rendererName),
    });
    const { renderer, canvas } = setup(gl);
    const ocean = sources.find((source) => source.includes("oceanLit"));
    expect(ocean?.includes("float shoreDistance(")).toBe(shoreline);
    renderer.update(scene(), { ...frame, width, height, dpr: 1 });
    flush(0);
    expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, drawWidth, drawHeight);
    expect([canvas.style.width, canvas.style.height]).toEqual([
      `${width}px`,
      `${height}px`,
    ]);
    renderer.dispose();
  },
);

it.each([
  ["SwiftShader", "high", false],
  ["llvmpipe (LLVM 15.0.0, 256 bits)", "high", false],
  ["ANGLE Metal Renderer", "high", true],
  // Privacy settings can withhold the renderer name. Keep smoothing then.
  [null, "high", true],
  ["ANGLE Metal Renderer", "standard", false],
] as const)(
  "multisamples the map on %s at %s quality: %s",
  (backend, quality, antialias) => {
    const loseContext = jest.fn();
    const extensions: Record<string, object | null> = {
      WEBGL_debug_renderer_info: backend && { UNMASKED_RENDERER_WEBGL: 0x9246 },
      WEBGL_lose_context: { loseContext },
    };
    const gl = Object.assign(mockContext(), {
      getExtension: (name: string) => extensions[name] ?? null,
      getParameter: () => backend,
    });
    // The renderer may ask a spare canvas before creating the map's context.
    const getContext = jest
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(() => gl as never);
    const canvas = document.createElement("canvas") as MapCanvas;
    const renderer = new MapRenderer(canvas, jest.fn(), quality);
    // A canvas keeps the attributes of its first request.
    const map = (getContext.mock.instances as unknown[]).indexOf(canvas);
    expect(getContext.mock.calls[map][1]).toMatchObject({ antialias });
    // High releases its spare context. Standard never creates one.
    expect(loseContext).toHaveBeenCalledTimes(quality === "high" ? 1 : 0);
    renderer.dispose();
  },
);

it.each([false, true])(
  "routes land, ocean and mixed batches as the scene changes with optional shader rejection %s",
  (rejectLand) => {
    const gl = mockContext();
    const fragments = new Map<unknown, string>();
    const programs = new Map<unknown, string>();
    let current: unknown;
    const drawn: [string, number][] = [];
    const shadows = new Map<unknown, number>();
    gl.shaderSource.mockImplementation((shader, source) =>
      fragments.set(shader, source),
    );
    gl.attachShader.mockImplementation((program, shader) => {
      const source = fragments.get(shader)!;
      if (source.includes("uniform float uShadowAlpha;"))
        programs.set(
          program,
          source.includes("shoreDistance") ? "ocean" : "land",
        );
    });
    (gl.getProgramParameter as jest.Mock).mockImplementation(
      (program) => !rejectLand || programs.get(program) !== "land",
    );
    gl.useProgram.mockImplementation((program) => {
      current = program;
    });
    gl.uniform1i.mockImplementation((uniform, value) => {
      if (uniform.name === "uShadow") shadows.set(current, value);
    });
    gl.drawArraysInstanced.mockImplementation(() =>
      drawn.push([programs.get(current)!, shadows.get(current)!]),
    );
    const { renderer, canvas, state } = setup(gl);
    const [mixed, separate, water] = model.parts;
    const land = {
      ...separate,
      receivesShadow: false,
      castsShadow: true,
      motion: undefined,
    };
    const landProgram = rejectLand ? "ocean" : "land";
    renderer.update(
      [{ ...scene()[0], model: { ...model, parts: [land] } }],
      frame,
    );
    flush(0);
    expect(drawn).toEqual([
      [landProgram, 0],
      [landProgram, 1],
    ]);
    const allocations = gl.createProgram.mock.calls.length;
    expect([...programs.values()]).toEqual(["ocean", "land"]);
    drawn.length = 0;
    const instances = [
      {
        ...scene()[0],
        model: {
          ...model,
          parts: [
            {
              ...mixed,
              material: "ocean-water" as const,
              receivesShadow: true,
              castsShadow: false,
            },
            {
              ...mixed,
              material: undefined,
              receivesShadow: true,
              castsShadow: false,
            },
            {
              ...water,
              material: "ocean-water" as const,
              receivesShadow: true,
              castsShadow: false,
              motion: undefined,
            },
            land,
          ],
        },
      },
    ];
    const expected = [
      [landProgram, 0], // Land receivers
      ["ocean", 0],
      ["ocean", 0],
      [landProgram, 0], // Opaque casters
      [landProgram, 1],
    ];
    renderer.update(instances, frame);
    flush(8);
    expect(state).toHaveBeenLastCalledWith("ready");
    expect(drawn).toEqual(expected);
    renderer.update([...instances], { ...frame, cameraX: 1 });
    flush(16);
    expect(gl.createProgram).toHaveBeenCalledTimes(allocations);
    canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    canvas.dispatchEvent(new Event("webglcontextrestored"));
    drawn.length = 0;
    flush(32);
    expect(drawn).toEqual(expected);
    expect([...programs.values()]).toEqual(["ocean", "land", "ocean", "land"]);
    const owned = gl.createProgram.mock.results
      .slice(allocations)
      .map((result) => result.value);
    renderer.dispose();
    for (const program of owned)
      expect(
        gl.deleteProgram.mock.calls.filter(([p]: unknown[]) => p === program),
      ).toHaveLength(1);
  },
);

it.each([
  [390, 720, 585, 1080],
  [720, 390, 1440, 780],
])(
  "keeps Low compact %ix%i backing storage at CSS resolution without changing High",
  (width, height, highWidth, highHeight) => {
    const { renderer, canvas } = setup();
    const instances = scene(false);
    const compact = { ...frame, width, height, motionAllowed: false };
    renderer.update(instances, compact);
    flush(0);
    expect([canvas.width, canvas.height]).toEqual([width, height]);
    renderer.update(instances, { ...compact, graphicsQuality: "high" });
    flush(16);
    expect([canvas.width, canvas.height]).toEqual([highWidth, highHeight]);
    renderer.update(instances, compact);
    flush(32);
    expect([canvas.width, canvas.height]).toEqual([width, height]);
    renderer.dispose();
  },
);

it("switches graphics quality on the live canvas without reuploading settled geometry", () => {
  const { renderer, canvas, gl } = setup();
  const instances = scene(false);
  const desktop = {
    ...frame,
    width: 1920,
    height: 1080,
    dpr: 2,
    motionAllowed: false,
  };
  renderer.update(instances, desktop);
  flush(0);
  expect(canvas.width * canvas.height).toBeLessThanOrEqual(2_500_000);
  expect(renderer.diagnostics().graphicsQuality).toBe("standard");
  gl.bufferSubData.mockClear();
  renderer.update(instances, { ...desktop, graphicsQuality: "high" });
  flush(16);
  expect(renderer.diagnostics().graphicsQuality).toBe("high");
  expect(canvas.width * canvas.height).toBeGreaterThan(3_900_000);
  expect(canvas.width * canvas.height).toBeLessThanOrEqual(4_000_000);
  expect(gl.bufferSubData).not.toHaveBeenCalled();
  expect(callbacks.size).toBe(0);

  const linked = gl.createProgram.mock.calls.length;
  renderer.update(instances, desktop);
  flush(32);
  expect(renderer.diagnostics().graphicsQuality).toBe("standard");
  renderer.update(instances, { ...desktop, graphicsQuality: "high" });
  flush(48);
  expect(renderer.diagnostics().graphicsQuality).toBe("high");
  expect(gl.createProgram).toHaveBeenCalledTimes(linked);
  renderer.dispose();
});

it("keeps drawing Standard after the driver rejects High, then retries on restoration", () => {
  const gl = mockContext();
  const { renderer, canvas, state } = setup(gl);
  const instances = scene(false);
  const high = {
    ...frame,
    motionAllowed: false,
    graphicsQuality: "high" as const,
  };
  gl.getProgramParameter.mockReturnValueOnce(false);
  renderer.update(instances, high);
  flush(0);
  expect(renderer.diagnostics()).toMatchObject({
    graphicsQuality: "standard",
    frames: 1,
  });
  expect([canvas.width, canvas.height]).toEqual([585, 1080]);
  expect(state).toHaveBeenLastCalledWith("ready");
  const linked = gl.createProgram.mock.calls.length;
  renderer.update(instances, { ...high, cameraX: 1 });
  flush(16);
  expect(gl.createProgram).toHaveBeenCalledTimes(linked);

  canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  canvas.dispatchEvent(new Event("webglcontextrestored"));
  flush(32);
  expect(renderer.diagnostics().graphicsQuality).toBe("high");
  expect(state).toHaveBeenLastCalledWith("ready");
  renderer.dispose();
});

it("animates High water when visible and freezes its phase under reduced motion", () => {
  const { renderer, gl } = setup();
  const instances: MapInstance[] = [
    {
      ...scene(false)[0],
      model: getTerrainModel("lake"),
    },
  ];
  const high = { ...frame, graphicsQuality: "high" as const };
  const waterPhase = () =>
    gl.uniform1f.mock.calls
      .filter(([uniform]) => uniform?.name === "uWaterPhase")
      .at(-1)?.[1];
  renderer.update(instances, high);
  flush(0);
  const initial = waterPhase();
  expect(callbacks.size).toBe(1);
  flush(16);
  const advancing = waterPhase();
  expect(advancing).toBeGreaterThan(initial);

  renderer.update(instances, {
    ...high,
    motionAllowed: false,
    prefersReducedMotion: true,
  });
  flush(32);
  expect(waterPhase()).toBe(advancing);
  expect(callbacks.size).toBe(0);

  renderer.update(instances, { ...high, cameraX: 150, cameraY: 900 });
  flush(48);
  expect(waterPhase()).toBe(advancing);
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it("batches nighttime light pools only for served cities and disclosed operating plants in High", () => {
  const { renderer, gl } = setup();
  const city = getStructureModel(
    "city-medium",
    [],
    "medium",
    undefined,
    undefined,
    "high",
  );
  const plant = getStructureModel(
    "gas",
    [],
    "medium",
    undefined,
    undefined,
    "high",
  );
  const instances: MapInstance[] = [
    {
      id: "served-city",
      model: city,
      position: [0, 0, 0],
      fog: 0,
      active: false,
      onPlayerGrid: true,
    },
    {
      id: "unserved-city",
      model: city,
      position: [1, 0, 0],
      fog: 0,
      active: false,
    },
    {
      id: "operating-plant",
      model: plant,
      position: [2, 0, 0],
      fog: 0,
      active: true,
      motionKey: "plant",
    },
    {
      id: "inactive-plant",
      model: plant,
      position: [0.9, 0, 0],
      fog: 0,
      active: false,
      motionKey: "inactive",
    },
    {
      id: "undisclosed-plant",
      model: plant,
      position: [1.2, 0, 0],
      fog: 0,
      active: true,
    },
    {
      id: "fogged-plant",
      model: plant,
      position: [1.5, 0, 0],
      fog: 2,
      active: true,
      motionKey: "fogged",
    },
  ];
  const day = {
    ...frame,
    graphicsQuality: "high" as const,
    motionAllowed: false,
  };
  const night = { ...day, lighting: { ...day.lighting, night: 1 } };
  const pools = () =>
    gl.drawArraysInstanced.mock.calls.filter(
      ([, , vertices]) => vertices === 6,
    );
  renderer.update(instances, day);
  flush(0);
  expect(pools()).toHaveLength(0);
  renderer.update(instances, night);
  flush(16);
  expect(pools()).toEqual([[gl.TRIANGLES, 0, 6, 5]]);
  gl.drawArraysInstanced.mockClear();
  const blackout = { ...night, cityService: 0 };
  renderer.update(instances, blackout);
  flush(32);
  expect(pools()).toEqual([[gl.TRIANGLES, 0, 6, 5]]);

  gl.drawArraysInstanced.mockClear();
  const idleInstances = instances.map((instance) =>
    instance.id === "operating-plant"
      ? { ...instance, active: false }
      : instance,
  );
  renderer.update(idleInstances, blackout);
  flush(48);
  expect(pools()).toHaveLength(0);

  gl.drawArraysInstanced.mockClear();
  renderer.update(idleInstances, night);
  flush(64);
  expect(pools()).toEqual([[gl.TRIANGLES, 0, 6, 3]]);

  gl.drawArraysInstanced.mockClear();
  renderer.update(instances, { ...night, graphicsQuality: "standard" });
  flush(80);
  expect(pools()).toHaveLength(0);
  renderer.dispose();
});

it("moves High cloud shadows with wind and freezes them while hidden or reduced", () => {
  const { renderer, gl } = setup();
  const instances = scene(false);
  const high = {
    ...frame,
    graphicsQuality: "high" as const,
    weather: {
      rain: 0,
      snowfall: 0,
      cloud: 0.6,
      wind: 0.4,
      waterLevel: 0.5,
      snowpack: 0,
    },
  };
  const shadow = () =>
    gl.uniform3f.mock.calls
      .filter(([uniform]) => uniform?.name === "uCloudShadow")
      .at(-1)
      ?.slice(1);
  renderer.update(instances, high);
  flush(0);
  expect(shadow()).toEqual([expect.any(Number), expect.any(Number), 0]);
  expect(callbacks.size).toBe(1);
  flush(100);
  const travel = shadow()![2];
  expect(travel).toBeGreaterThan(0);

  const gust = { ...high, weather: { ...high.weather, wind: 0.8 } };
  renderer.update(instances, gust);
  flush(200);
  const gustTravel = shadow()![2];
  expect(gustTravel - travel).toBeGreaterThan(travel);

  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  expect(callbacks.size).toBe(0);
  hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  flush(10000);
  expect(shadow()![2]).toBe(gustTravel);

  renderer.update(instances, {
    ...gust,
    motionAllowed: false,
    prefersReducedMotion: true,
  });
  flush(10100);
  expect(shadow()![2]).toBe(gustTravel);
  expect(callbacks.size).toBe(0);

  for (const weather of [
    { ...high.weather, cloud: 0 },
    { ...high.weather, cloud: 1 },
    { ...high.weather, wind: 0 },
  ]) {
    renderer.update(instances, { ...high, weather });
    flush(10200);
    expect(shadow()![2]).toBe(gustTravel);
    expect(callbacks.size).toBe(0);
  }

  renderer.update(instances, {
    ...high,
    lighting: { ...frame.lighting, night: 1 },
  });
  flush(10300);
  expect(shadow()![1]).toBe(0);
  expect(callbacks.size).toBe(0);

  gl.uniform3f.mockClear();
  renderer.update(instances, { ...high, graphicsQuality: "standard" });
  flush(10400);
  expect(shadow()).toBeUndefined();
  expect(callbacks.size).toBe(0);
  renderer.dispose();
});

it.each(["standard", "high"] as const)(
  "culls short offscreen casters but retains raised shadows and offset parts on %s",
  (graphicsQuality) => {
    const { renderer } = setup();
    const part = {
      mesh: new MeshBuilder()
        .box([0, 0.04, 0], [0.2, 0.08, 0.2], [1, 1, 1])
        .build(),
      castsShadow: true,
    };
    const short: MapInstance = {
      ...scene(false)[0],
      id: "short",
      position: [4, 0, 0],
      model: { ...model, height: 0.08, parts: [part] },
    };
    const instances: MapInstance[] = [
      short,
      { ...short, id: "raised", position: [4, 0.6, 0] },
      {
        ...short,
        id: "offset",
        model: { ...short.model, parts: [{ ...part, position: [-2, 0, 0] }] },
      },
      {
        ...short,
        id: "moving",
        model: { ...short.model, parts: [{ ...part, motion: "sway" }] },
      },
    ];
    const view = {
      ...frame,
      graphicsQuality,
      lighting: { ...frame.lighting, direction: [0.96, 0.25, 0] as Vec3 },
    };
    const drawn = () => renderer.diagnostics(true).scene!.map(({ id }) => id);
    renderer.update(instances, view);
    flush(0);
    expect(drawn()).toEqual(["raised", "offset", "moving"]);
    renderer.update(instances, { ...view, cameraX: 256 });
    flush(16);
    expect(drawn()).toContain("short");
    renderer.dispose();
  },
);

it("preserves the last painted surface when the first shared copy is culled", () => {
  const { renderer } = setup();
  const surface = (id: string, color: Vec3): MapInstance => ({
    ...scene(false)[0],
    id,
    model: {
      ...model,
      parts: [
        { mesh: new MeshBuilder().box([0, 0, 0], [1, 0.02, 1], color).build() },
      ],
    },
  });
  const a = surface("A", [1, 0, 0]),
    b = surface("B", [0, 0, 1]);
  // Both boxes cover the same pixels at the same depth. LEQUAL gives B the last word.
  renderer.update(
    [{ ...a, id: "offscreen", position: [4, 0, 0] }, b, a],
    frame,
  );
  flush(0);
  expect(renderer.diagnostics(true).scene!.map((item) => item.id)).toEqual([
    "A",
    "B",
  ]);
  renderer.dispose();
});

it("keeps the border pass active when only its shadow margin intersects the view", () => {
  const { renderer, gl } = setup();
  renderer.update(
    [
      {
        ...scene(false)[0],
        position: [4, 0, 0],
        model: {
          ...model,
          parts: [{ mesh: model.parts[0].mesh, material: "map-border" }],
        },
      },
    ],
    frame,
  );
  flush(0);
  expect(gl.disable).toHaveBeenCalledWith(gl.DEPTH_TEST);
  renderer.dispose();
});

it("keeps mounted terrain through the pan buffer and culls distant ground", () => {
  const { renderer } = setup();
  // At 96 px per hex the right edge is just past x=2. The mounted
  // artwork can extend another hex plus two quarter-hex pan margins.
  const ground = (x: number): MapInstance => ({
    ...scene(false)[0],
    id: `terrain:${x}`,
    position: [x, 0, 0],
    model: getTerrainModel("plains"),
  });
  renderer.update([ground(3.5), ground(4)], frame);
  flush(0);
  expect(renderer.diagnostics(true).scene!.map(({ id }) => id)).toEqual([
    "terrain:3.5",
  ]);
  renderer.dispose();
});

it("keeps a translated edge tree's fog offset separate from its world position", () => {
  const { renderer, gl } = setup();
  const forest = getTerrainModel("forest", { adjacentEdges: 1 });
  const tree = forest.parts.find(
    (part) => part.position && part.material === "forest-canopy",
  )!;
  const [x, , z] = tree.position!;
  renderer.update(
    [
      {
        ...scene(false)[0],
        id: "terrain:forest",
        position: [3, 0, 4],
        cornerFog: 0x333334,
        model: { ...forest, parts: [tree] },
      },
    ],
    frame,
  );
  flush(0);
  const pose = gl.bufferSubData.mock.calls[0][2] as Float32Array;
  expect(pose[12]).toBeCloseTo(3 + x);
  expect(pose[14]).toBeCloseTo(4 + z);
  expect(pose[3]).toBeCloseTo(x);
  expect(pose[11]).toBeCloseTo(z);
  renderer.dispose();
});

test("tracker normals face the sun, park at night and stay still between lighting changes", () => {
  const { renderer, gl } = setup();
  const model = getStructureModel(
    "solar",
    [],
    "medium",
    undefined,
    undefined,
    "standard",
    true,
  );
  const instances = [{ ...scene(false)[0], model }];
  const normalX = (minute: number) => {
    gl.bufferSubData.mockClear();
    renderer.update(instances, {
      ...frame,
      playbackRate: 0,
      motionAllowed: false,
      lighting: mapLighting({
        minute,
        sunrise: 360,
        sunset: 1080,
        daylight: "normal",
      }),
    });
    flush(minute);
    expect(callbacks.size).toBe(0);
    const rows = gl.bufferSubData.mock.calls.find(
      ([, , data]) => data.length === 3 * 24,
    );
    return rows![2][4];
  };
  expect(normalX(480)).toBeGreaterThan(0.6);
  expect(normalX(720)).toBeCloseTo(0);
  expect(normalX(960)).toBeLessThan(-0.6);
  expect(normalX(1200)).toBeCloseTo(0);
  expect(renderer.diagnostics().phases).toEqual({});
  renderer.dispose();
});

test("nighttime wind keeps spinning without reuploading parked trackers", () => {
  const { renderer, gl } = setup();
  const [solar, wind] = scene();
  renderer.update(
    [
      {
        ...solar,
        model: getStructureModel(
          "solar",
          [],
          "medium",
          undefined,
          undefined,
          "standard",
          true,
        ),
      },
      { ...wind, model: getStructureModel("wind") },
    ],
    {
      ...frame,
      lighting: mapLighting({
        minute: 0,
        sunrise: 360,
        sunset: 1080,
        daylight: "normal",
      }),
    },
  );
  flush(0);
  gl.bufferSubData.mockClear();
  flush(100);
  expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
  renderer.dispose();
});

test("terrain-fitted trackers turn together without uploading the hillside profile again", () => {
  const { renderer, gl } = setup();
  const terrain = getTerrainModel("hills", { variant: 1, adjacentEdges: 3 });
  const plant = getStructureModel(
    "solar",
    [],
    "large",
    undefined,
    terrain,
    "high",
    true,
  );
  const panels = plant.parts.find((part) => part.motion === "tracker")!;
  const instances = [
    { ...scene(false)[0], model: { ...plant, parts: [panels] } },
  ];
  const draw = (minute: number) => {
    renderer.update(instances, {
      ...frame,
      motionAllowed: false,
      lighting: mapLighting({
        minute,
        sunrise: 360,
        sunset: 1080,
        daylight: "normal",
      }),
    });
    flush(minute);
    return renderer.diagnostics(true).scene![0];
  };
  const morning = draw(480);
  expect(morning.min[1]).toBeGreaterThan(0);
  expect(morning.max[1]).toBeGreaterThan(0.1);
  expect(morning.max[0] - morning.min[0]).toBeGreaterThan(0.5);
  gl.bufferData.mockClear();
  gl.bufferSubData.mockClear();
  const noon = draw(720);
  expect(noon.max[0] - noon.min[0]).toBeGreaterThan(
    morning.max[0] - morning.min[0],
  );
  expect(gl.bufferData).not.toHaveBeenCalled();
  expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
  renderer.dispose();
});
