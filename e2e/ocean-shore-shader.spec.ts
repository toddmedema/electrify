import { expect, test } from "./fixtures";
import { OCEAN_FRAGMENT } from "../src/components/base/territory-3d/OceanShader";
import { SHORE_RING_POSITIONS } from "../src/components/base/territory-3d/Shoreline";

function shoreFunctions() {
  const start = OCEAN_FRAGMENT.indexOf("float hexEdgeDistance");
  const end = OCEAN_FRAGMENT.indexOf("float causticWeb");
  if (start < 0 || end <= start)
    throw new Error("ocean shader is missing shoreDistance");
  return OCEAN_FRAGMENT.slice(start, end);
}

test("each shore mask bit shades that ring position in WebGL", async ({
  page,
}) => {
  await page.setContent("<!doctype html><title>shore</title>");
  const samples = await page.evaluate(
    ({ functions, positions }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const gl = canvas.getContext("webgl2", {
        antialias: false,
        preserveDrawingBuffer: true,
      });
      if (!gl) throw new Error("WebGL2 unavailable");
      const compile = (type: number, source: string) => {
        const shader = gl.createShader(type);
        if (!shader) throw new Error("shader allocation failed");
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw new Error(
            gl.getShaderInfoLog(shader) || "shader compile failed",
          );
        return shader;
      };
      const program = gl.createProgram();
      if (!program) throw new Error("program allocation failed");
      gl.attachShader(
        program,
        compile(
          gl.VERTEX_SHADER,
          `#version 300 es
          void main() {
            gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
            gl_PointSize = 1.0;
          }`,
        ),
      );
      gl.attachShader(
        program,
        compile(
          gl.FRAGMENT_SHADER,
          `#version 300 es
          precision highp float;
          precision highp int;
          ${functions}
          uniform vec2 uLocal;
          uniform uint uMask;
          out vec4 outColor;
          void main() {
            float d = shoreDistance(uLocal, uMask);
            outColor = vec4(clamp(d * 0.25 + 0.5, 0.0, 1.0), 0.0, 0.0, 1.0);
          }`,
        ),
      );
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw new Error(gl.getProgramInfoLog(program) || "program link failed");
      gl.useProgram(program);
      gl.viewport(0, 0, 1, 1);
      const local = gl.getUniformLocation(program, "uLocal");
      const mask = gl.getUniformLocation(program, "uMask");
      const read = (x: number, z: number, bits: number) => {
        gl.uniform2f(local, x, z);
        gl.uniform1ui(mask, bits);
        gl.drawArrays(gl.POINTS, 0, 1);
        const pixel = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return pixel[0];
      };
      return positions.map(([x, z], bit) => ({
        bit,
        empty: read(x, z, 0),
        selected: read(x, z, 1 << bit),
        swapped: read(x, z, 1 << ((bit + 1) % positions.length)),
      }));
    },
    {
      functions: shoreFunctions(),
      positions: SHORE_RING_POSITIONS.map(([x, z]) => [x, z]),
    },
  );

  expect(samples).toHaveLength(SHORE_RING_POSITIONS.length);
  for (const sample of samples) {
    expect(sample.empty, `bit ${sample.bit} with no land`).toBeGreaterThan(250);
    expect(sample.selected, `bit ${sample.bit} at its own ring`).toBeLessThan(
      110,
    );
    expect(
      sample.swapped,
      `bit ${sample.bit} does not use the next ring`,
    ).toBeGreaterThan(sample.selected + 40);
  }
});
