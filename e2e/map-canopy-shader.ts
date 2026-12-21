import type { Locator } from "@playwright/test";
import type { RGB } from "../src/components/base/territory-3d/Types";

/** Read the colors emitted by the vertex program the live map actually painted with. */
export function readCanopyResponse(canvas: Locator, colors: RGB[]) {
  return canvas.evaluate((element: HTMLCanvasElement, samples) => {
    const map = element.getContext("webgl2")!;
    const painted = map.getParameter(map.CURRENT_PROGRAM) as WebGLProgram;
    const original = map
      .getAttachedShaders(painted)
      ?.find(
        (shader) =>
          map.getShaderParameter(shader, map.SHADER_TYPE) === map.VERTEX_SHADER,
      );
    const source = original && map.getShaderSource(original);
    if (!source)
      throw new Error("The painted map vertex shader is unavailable");

    // Run only the installed vertex shader. Transform feedback avoids fragile
    // pixel sampling and leaves the player's actual WebGL state untouched.
    const gl = document.createElement("canvas").getContext("webgl2")!;
    const program = gl.createProgram()!;
    const vertex = gl.createShader(gl.VERTEX_SHADER)!;
    const fragment = gl.createShader(gl.FRAGMENT_SHADER)!;
    const buffer = gl.createBuffer()!;
    const output = new Float32Array(7);
    try {
      gl.shaderSource(vertex, source);
      gl.shaderSource(
        fragment,
        "#version 300 es\nprecision highp float;\nout vec4 color;\nvoid main() { color = vec4(1.0); }",
      );
      for (const shader of [vertex, fragment]) {
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
          throw new Error(
            gl.getShaderInfoLog(shader) ?? "Map probe shader rejected",
          );
        gl.attachShader(program, shader);
      }
      gl.transformFeedbackVaryings(
        program,
        ["vColor", "vStyle"],
        gl.INTERLEAVED_ATTRIBS,
      );
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw new Error(
          gl.getProgramInfoLog(program) ?? "Map probe program rejected",
        );

      gl.useProgram(program);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, buffer);
      gl.bufferData(
        gl.TRANSFORM_FEEDBACK_BUFFER,
        output.byteLength,
        gl.STREAM_READ,
      );
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
      gl.enable(gl.RASTERIZER_DISCARD);
      const colorLocation = gl.getAttribLocation(program, "aColor");
      const materialLocation = gl.getAttribLocation(program, "aMaterial");
      const drynessLocation = gl.getUniformLocation(program, "uGroundDryness");
      if (colorLocation < 0 || materialLocation < 0 || !drynessLocation)
        throw new Error("The painted map program has no canopy inputs");
      // The map's instance material selector uses 9 for forest-canopy.
      gl.vertexAttrib3f(materialLocation, 0, 1, 9);

      const read = (dryness: number) => {
        gl.uniform1f(drynessLocation, dryness);
        gl.beginTransformFeedback(gl.POINTS);
        gl.drawArrays(gl.POINTS, 0, 1);
        gl.endTransformFeedback();
        gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, output);
        if (gl.getError() !== gl.NO_ERROR)
          throw new Error("Could not read the painted canopy color");
        return Array.from(output);
      };
      // Every corner has the same fog. The edge must shade identically
      // whether its position comes from the mesh or the instance.
      const position = gl.getAttribLocation(program, "aPosition");
      const transform = gl.getAttribLocation(program, "aTransform");
      gl.vertexAttrib4f(
        gl.getAttribLocation(program, "aStyle"),
        0,
        1,
        -0x333334,
        1,
      );
      const fog = (x: number, offset: number) => {
        gl.vertexAttrib3f(position, x, 0, 0);
        gl.vertexAttrib4f(transform, 1, 0, 0, offset);
        gl.vertexAttrib4f(transform + 2, 0, 0, 1, 0);
        return read(0)[3];
      };
      const center = fog(0, 0);
      const translated = fog(0, 0.5);
      const baked = fog(0.5, 0);
      const drought = samples.map((color) => {
        gl.vertexAttrib3f(colorLocation, ...color);
        const healthy = read(0);
        const parched = read(0.84);
        return Math.max(
          ...healthy
            .slice(0, 3)
            .map((channel, index) => Math.abs(channel - parched[index])),
        );
      });
      return { center, translated, baked, drought };
    } finally {
      gl.deleteBuffer(buffer);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      gl.deleteProgram(program);
    }
  }, colors);
}
