const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  SteamInput,
  ACTION_SETS,
  INPUT_DECLARATIONS,
  loadInputFunctions,
  readGlyph,
} = require("./steam-input.cjs");
const { SteamService } = require("./steam.cjs");

// KeyValues permits repeated group/preset keys, so preserve entries as pairs.
function parseVdf(text) {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}]/g) ?? [];
  let index = 0;
  function object(nested = false) {
    const entries = [];
    while (index < tokens.length && tokens[index] !== "}") {
      const key = JSON.parse(tokens[index++]);
      const token = tokens[index++];
      if (token === "{") entries.push([key, object(true)]);
      else entries.push([key, JSON.parse(token)]);
    }
    if (nested) assert.equal(tokens[index++], "}", "unclosed VDF object");
    return entries;
  }
  const result = object();
  assert.equal(index, tokens.length);
  return result;
}
const value = (entries, name) => entries.find(([key]) => key === name)?.[1];
const manifestPath = path.join(__dirname, "../steamworks/input/actions.vdf");
const manifest = value(
  parseVdf(fs.readFileSync(manifestPath, "utf8")),
  "Action Manifest",
);

function fixture(definition = manifest) {
  const calls = [];
  const frames = [];
  const errors = [];
  const state = {
    controllers: [1n],
    down: new Set(),
    sticks: new Map(),
    now: 0,
    origin: 1,
    active: true,
  };
  const sets = new Map();
  const available = value(definition, "actions");
  const api = {
    input: () => "input",
    init: (...args) => {
      calls.push(["init", ...args]);
      return true;
    },
    shutdown: (...args) => {
      calls.push(["shutdown", ...args]);
      return true;
    },
    manifest: (...args) => {
      calls.push(["manifest", ...args]);
      return true;
    },
    runFrame: (...args) => calls.push(["runFrame", ...args]),
    controllers: (_input, buffer) => {
      state.controllers.forEach((handle, index) =>
        buffer.writeBigUInt64LE(handle, index * 8),
      );
      return state.controllers.length;
    },
    actionSet: (_input, name) => (value(available, name) ? name : 0),
    activate: (_input, controller, set) => sets.set(controller, set),
    action: (_input, name) =>
      available.some(([, set]) => value(value(set, "Button"), name)) ? name : 0,
    analogHandle: (_input, name) =>
      value(available, "Gameplay")?.some(
        ([category, actions]) =>
          category === "StickPadGyro" && value(actions, name),
      )
        ? name
        : 0,
    analogData: (_input, controller, action) => ({
      bActive: action.startsWith(`${sets.get(controller)}_`),
      x: 0,
      y: 0,
      ...state.sticks.get(`${controller}:${action}`),
    }),
    data: (_input, controller, action) => ({
      bActive: state.active && action.startsWith(`${sets.get(controller)}_`),
      bState: state.down.has(action),
    }),
    origins: (_input, _controller, _set, _action, buffer) => {
      buffer.writeInt32LE(state.origin);
      return state.origin ? 1 : 0;
    },
    label: (_input, origin) => (origin === 1 ? "A Button" : "Cross Button"),
    glyph: () => undefined,
    vibration: (...args) => calls.push(["vibration", ...args]),
  };
  const input = new SteamInput(
    api,
    manifestPath,
    (frame) => frames.push(frame),
    (error) => errors.push(error),
    () => state.now,
  );
  input.setEnabled(true);
  function poll(elapsed = 34) {
    state.now += elapsed;
    input.poll();
  }
  function press(action, context = input.context) {
    state.down.add(`${context}_${action === "select" ? "menuAlt" : action}`);
    poll();
  }
  function release() {
    state.down.clear();
    poll();
  }
  // Activate the set, then observe a neutral frame before accepting presses.
  poll();
  poll();
  return { api, calls, frames, errors, state, input, poll, press, release };
}

test("manifest supplies unique, localized actions and every default layout binds each action", () => {
  const definitions = value(manifest, "actions");
  const english = value(value(manifest, "localization"), "english");
  const names = new Set();
  const analogActions = value(value(definitions, "Gameplay"), "StickPadGyro");
  for (const [name, definition] of analogActions) {
    assert.equal(value(definition, "input_mode"), "joystick_move");
    assert.ok(value(english, value(definition, "title").slice(1)));
    names.add(name);
  }
  for (const [context, actions] of Object.entries(ACTION_SETS)) {
    const set = value(definitions, context);
    assert.ok(value(english, value(set, "title").slice(1)));
    for (const action of actions) {
      const name = `${context}_${action === "select" ? "menuAlt" : action}`;
      assert.ok(!names.has(name));
      names.add(name);
      assert.ok(
        value(english, value(value(set, "Button"), name).slice(1)),
        name,
      );
    }
  }
  const configs = value(manifest, "configurations");
  assert.equal(configs.length, 6);
  for (const [type, paths] of configs) {
    const file = value(paths[0][1], "path");
    const config = value(
      parseVdf(
        fs.readFileSync(path.join(path.dirname(manifestPath), file), "utf8"),
      ),
      "controller_mappings",
    );
    assert.equal(value(config, "controller_type"), type);
    assert.deepEqual(value(config, "actions"), definitions);
    const groups = config
      .filter(([key]) => key === "group")
      .map(([, group]) => group);
    const presets = config
      .filter(([key]) => key === "preset")
      .map(([, preset]) => preset);
    for (const preset of presets) {
      const context = value(preset, "name");
      const bound = new Set();
      const analogBindings = new Map();
      const byInput = new Map();
      const bySourceInput = new Map();
      for (const [id] of value(preset, "group_source_bindings")) {
        const group = groups.find((candidate) => value(candidate, "id") === id);
        assert.ok(group, `${file} preset references a missing group`);
        const source = value(value(preset, "group_source_bindings"), id);
        const analogAction = value(group, "gameactions")?.find(
          ([set]) => set === context,
        )?.[1];
        if (analogAction) {
          assert.equal(value(group, "mode"), "joystick_move", file);
          analogBindings.set(source, analogAction);
        }
        for (const [inputName, input] of value(group, "inputs")) {
          const binding = value(
            value(value(value(input, "activators"), "Full_Press"), "bindings"),
            "binding",
          );
          const match = /^game_action (\w+) (\w+)$/.exec(binding);
          assert.ok(
            match,
            "defaults use semantic actions without OS key/mouse duplication",
          );
          assert.equal(match[1], context);
          assert.ok(names.has(match[2]), `${file} unknown action ${match[2]}`);
          bound.add(match[2]);
          byInput.set(inputName, match[2]);
          bySourceInput.set(`${source} ${inputName}`, match[2]);
          if (match[2].startsWith("Gameplay_pan"))
            assert.equal(source, "right_joystick active", file);
        }
      }
      assert.deepEqual(
        [...bound].sort(),
        ACTION_SETS[context]
          .filter((action) => !action.startsWith("pan"))
          .map(
            (action) =>
              `${context}_${action === "select" ? "menuAlt" : action}`,
          )
          .sort(),
      );
      if (context === "Gameplay") {
        assert.equal(byInput.get("left_bumper"), "Gameplay_speedDown", file);
        assert.equal(byInput.get("right_bumper"), "Gameplay_speedUp", file);
        assert.deepEqual(
          [...analogBindings.values()].sort(),
          analogActions.map(([name]) => name).sort(),
          file,
        );
        assert.equal(
          analogBindings.get("joystick active"),
          "Gameplay_leftStick",
          file,
        );
        assert.equal(
          analogBindings.get("right_joystick active"),
          "Gameplay_rightStick",
          file,
        );
        assert.equal(
          bySourceInput.get("left_trigger active click"),
          "Gameplay_previousPane",
          file,
        );
        assert.equal(
          bySourceInput.get("right_trigger active click"),
          "Gameplay_nextPane",
          file,
        );
        assert.equal(
          bySourceInput.get("joystick active click"),
          "Gameplay_previousChart",
          file,
        );
        assert.equal(
          bySourceInput.get("right_joystick active click"),
          "Gameplay_nextChart",
          file,
        );
      }
      assert.equal(
        byInput.get("button_escape"),
        `${context}_menu`,
        `${file} Start opens the game menu`,
      );
      assert.equal(
        byInput.get("button_menu"),
        `${context}_menuAlt`,
        `${file} View/Select toggles map layers in gameplay and stays menuAlt in menus`,
      );
      assert.equal(
        byInput.get("button_a"),
        `${context}_confirm`,
        `${file} A stays Confirm`,
      );
      assert.equal(
        byInput.get("button_b"),
        `${context}_back`,
        `${file} B remains local Back`,
      );
    }
  }
});

test("publishes D-pad holds and release in Menu for solo and couch sliders", () => {
  const f = fixture();
  const devices = [];
  f.input.setDevicePublisher((frames) => devices.push(frames));
  f.poll();
  f.poll();
  f.state.down.add("Menu_right");
  f.poll();
  assert.deepEqual(f.frames.at(-1).actions, ["right"]);
  assert.equal(f.frames.at(-1).dpadHorizontal, 1);
  assert.equal(devices.at(-1)[0].dpadHorizontal, 1);
  f.poll();
  assert.deepEqual(f.frames.at(-1).actions, []);
  assert.equal(f.frames.at(-1).dpadHorizontal, 1);
  assert.equal(devices.at(-1)[0].dpadHorizontal, 1);
  f.release();
  assert.equal(f.frames.at(-1).dpadHorizontal, 0);
  assert.equal(devices.at(-1)[0].dpadHorizontal, 0);
});

test("couch routes linear stick axes and a horizontal hold only to their controller", () => {
  const f = fixture();
  f.state.controllers = [1n, 2n];
  const frames = [];
  f.input.setDeviceMode(true);
  f.input.setDevicePublisher((devices) => frames.push(devices));
  f.input.setDeviceContext("1", "Gameplay");
  f.poll();
  f.poll();
  f.state.sticks.set("1:Gameplay_leftStick", { x: 0.3, y: 0 });
  f.state.sticks.set("1:Gameplay_rightStick", { x: 0, y: 0.7 });
  f.state.down.add("Gameplay_right");
  f.poll();
  assert.deepEqual(frames.at(-1)[0].sticks, {
    leftStick: { x: 0.3, y: -0 },
    rightStick: { x: 0, y: -0.7 },
  });
  assert.equal(frames.at(-1)[0].dpadHorizontal, 1);
  assert.equal(frames.at(-1)[1].sticks, undefined);
  f.poll();
  assert.deepEqual(frames.at(-1)[0].actions, []);
  assert.equal(frames.at(-1)[0].dpadHorizontal, 1);
  f.state.sticks.set("1:Gameplay_leftStick", { x: 0.01, y: 0 });
  f.state.sticks.delete("1:Gameplay_rightStick");
  f.release();
  assert.deepEqual(frames.at(-1)[0].sticks, {});
  assert.equal(frames.at(-1)[0].dpadHorizontal, 0);
});

test("couch bumpers switch panes and triggers retain speed controls with the matching glyphs", () => {
  const f = fixture();
  f.input.setContext("Gameplay");
  f.input.setDeviceMode(true);
  const frames = [];
  f.input.setDevicePublisher((devices) => frames.push(devices));
  f.api.origins = (_input, _controller, _set, action, buffer) => {
    const origin = { Gameplay_speedUp: 1, Gameplay_nextPane: 2 }[action];
    if (!origin) return 0;
    buffer.writeInt32LE(origin);
    return 1;
  };
  f.api.label = (_input, origin) => (origin === 1 ? "RB" : "RT");
  f.poll();
  f.poll();
  f.press("speedUp");
  assert.deepEqual(f.frames.at(-1).actions, ["speedUp"]);
  assert.deepEqual(frames.at(-1)[0].actions, ["nextPane"]);
  assert.equal(frames.at(-1)[0].glyphs.nextPane.label, "RB");
  assert.equal(frames.at(-1)[0].glyphs.speedUp.label, "RT");
  f.release();
  f.press("nextPane");
  assert.deepEqual(frames.at(-1)[0].actions, ["speedUp"]);
});

test("real authored manifest resolves Menu and Gameplay actions through the polling API", () => {
  const f = fixture();
  for (const context of Object.keys(ACTION_SETS)) {
    f.input.setContext(context);
    f.poll();
    f.poll();
    for (const action of ACTION_SETS[context]) {
      f.press(action);
      assert.deepEqual(
        f.frames.at(-1).actions,
        [action],
        `${context}_${action === "select" ? "menuAlt" : action}`,
      );
      f.release();
    }
  }
  assert.deepEqual(f.calls[0], ["init", "input", true]);
  assert.deepEqual(f.calls[1], ["manifest", "input", manifestPath]);
});

test("a broken manifest action fails the actual action dispatch contract", () => {
  const broken = structuredClone(manifest);
  const buttons = value(value(value(broken, "actions"), "Menu"), "Button");
  buttons.find(([name]) => name === "Menu_confirm")[0] = "wrong_confirm";
  const f = fixture(broken);
  f.press("confirm");
  assert.ok(!f.frames.some((frame) => frame.actions.includes("confirm")));
  // The valid neighboring action still dispatches: this isn't an inactive fixture.
  f.press("back");
  assert.deepEqual(f.frames.at(-1).actions, ["back"]);
});

test("held map-pan input follows the poll while speed changes fire once", () => {
  const f = fixture();
  f.input.setContext("Gameplay");
  f.poll();
  f.poll();
  f.state.down.add("Gameplay_panRight");
  f.state.down.add("Gameplay_speedUp");
  f.poll();
  assert.equal(f.frames.at(-1).context, "Gameplay");
  assert.deepEqual(f.frames.at(-1).actions, ["speedUp", "panRight"]);
  f.poll();
  assert.deepEqual(f.frames.at(-1).actions, ["panRight"]);
  const count = f.frames.length;
  f.release();
  f.poll();
  assert.equal(f.frames.length, count);
});

test("confirmation is edge-only while directions repeat after a bounded delay", () => {
  const f = fixture();
  f.press("confirm");
  const confirmed = f.frames.length;
  f.poll(1000);
  assert.equal(f.frames.length, confirmed);
  f.release();
  f.press("down");
  const moved = f.frames.length;
  f.poll(399);
  assert.equal(f.frames.length, moved);
  f.poll(1);
  assert.deepEqual(f.frames.at(-1).actions, ["down"]);
  f.poll(120);
  assert.equal(f.frames.length, moved + 2);
});

test("context changes, focus/overlay suspension and hotplug require release before activation", () => {
  const f = fixture();
  f.press("confirm");
  const transition = f.frames.length;
  f.input.setContext("Gameplay");
  f.state.down.add("Gameplay_confirm");
  f.poll();
  f.poll();
  assert.deepEqual(f.input.setContext("Gameplay").actions, []);
  assert.ok(
    !f.frames
      .slice(transition)
      .some((frame) => frame.actions.includes("confirm")),
  );
  f.release();
  f.press("confirm");
  assert.deepEqual(f.frames.at(-1).actions, ["confirm"]);
  f.input.setEnabled(false);
  const before = f.frames.length;
  f.poll(1000);
  f.input.setEnabled(true);
  f.poll();
  assert.equal(f.frames.length, before);
  f.release();
  f.press("pause");
  assert.deepEqual(f.frames.at(-1).actions, ["pause"]);
  f.state.controllers = [];
  f.poll();
  assert.deepEqual(f.frames.at(-1), {
    connected: false,
    disconnected: true,
    actions: [],
    glyphs: {},
  });
  f.state.controllers = [2n];
  f.poll();
  f.poll();
  assert.deepEqual(f.frames.at(-1).actions, []);
  f.release();
  f.press("pause");
  assert.deepEqual(f.frames.at(-1).actions, ["pause"]);
});

test("native failure disconnects once and shuts down without breaking local play", () => {
  const f = fixture();
  f.api.runFrame = () => {
    throw new Error("Steam exited");
  };
  f.poll();
  f.poll();
  assert.equal(f.errors.length, 1);
  assert.equal(f.frames.filter((frame) => frame.disconnected).length, 1);
  assert.equal(f.calls.filter(([name]) => name === "shutdown").length, 1);
  assert.equal(f.input.frame.connected, false);
});

test("unsupported Steam and invalid contexts leave keyboard/mouse play available", () => {
  const service = new SteamService();
  assert.deepEqual(service.setInputContext("Menu"), {
    connected: false,
    actions: [],
    glyphs: {},
  });
  assert.throws(
    () => service.setInputContext("menu"),
    /Invalid Steam Input context/,
  );
  const input = new SteamInput(null, manifestPath, () =>
    assert.fail("unsupported input emitted a frame"),
  );
  input.start();
  input.poll();
  input.dispose();
  assert.equal(input.timer, undefined);
});

test("late-loaded bindings rearm only after active neutral data and prompts follow actual origins", () => {
  const f = fixture();
  f.state.active = false;
  f.input.setEnabled(false);
  f.input.setEnabled(true);
  f.poll();
  f.state.active = true;
  f.press("confirm");
  assert.ok(!f.frames.some((frame) => frame.actions.includes("confirm")));
  f.release();
  f.press("confirm");
  assert.deepEqual(f.frames.at(-1).actions, ["confirm"]);
  assert.equal(f.frames.at(-1).glyphs.confirm.label, "A Button");
  f.state.origin = 2;
  f.poll(1000);
  assert.equal(f.frames.at(-1).glyphs.confirm.label, "Cross Button");
  f.state.origin = 0;
  f.poll(1000);
  assert.deepEqual(f.frames.at(-1).glyphs, {});
});

test("glyphs expose only bounded PNG data and never expose local paths", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "electrify-glyph-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "glyph.png");
  fs.writeFileSync(file, Buffer.from("89504e470d0a1a0a", "hex"));
  assert.match(readGlyph(file), /^data:image\/png;base64,/);
  assert.equal(readGlyph("relative.png"), undefined);
  fs.writeFileSync(file, "<svg>unsafe remote content</svg>");
  assert.equal(readGlyph(file), undefined);
  fs.writeFileSync(file, Buffer.alloc(128 * 1024 + 1));
  assert.equal(readGlyph(file), undefined);
});

test("optional native symbol failures do not disable other Steam APIs", () => {
  const calls = [];
  const library = {
    func: (...args) => {
      calls.push(args);
      return () => {};
    },
  };
  const struct = {};
  assert.ok(loadInputFunctions(library, { struct: () => struct }));
  assert.equal(calls.length, Object.keys(INPUT_DECLARATIONS).length + 5);
  assert.deepEqual(calls.at(-5), [
    "SteamAPI_ISteamInput_GetDigitalActionData",
    struct,
    ["void *", "uint64_t", "uint64_t"],
  ]);
  assert.deepEqual(calls.at(-1), [
    "void SteamAPI_ISteamInput_TriggerVibration(void *, uint64_t, uint16_t, uint16_t)",
  ]);
  const withoutVibration = loadInputFunctions(
    {
      func: (declaration) => {
        if (declaration.includes("_TriggerVibration"))
          throw new Error("older SDK");
        return () => {};
      },
    },
    { struct: () => struct },
  );
  assert.ok(withoutVibration.data);
  assert.equal(withoutVibration.vibration, undefined);
  assert.equal(
    loadInputFunctions(
      {
        func: () => {
          throw new Error("older SDK");
        },
      },
      {},
    ),
    null,
  );
});

test("every SteamInput006 export and its returned bool struct resolves in the pinned SDK", () => {
  assert.equal(typeof loadInputFunctions()?.vibration, "function");
});

test("couch vibration is bounded, targets exact 64-bit handles and stops on focus loss or disconnect", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { api, calls, input, state, poll } = fixture();
  t.after(() => input.dispose());
  const xbox = 9223372036854775809n;
  const dualSense = 9223372036854775810n;
  const replacement = 9223372036854775811n;
  const haptics = () => calls.filter(([name]) => name === "vibration");
  const broadcast = 0xffffffffffffffffn;
  state.controllers = [dualSense, xbox, broadcast];
  poll();
  assert.equal(input.vibrate(String(xbox), "confirm"), false); // Solo uses its existing backend.
  input.setDeviceMode(true);
  assert.equal(input.vibrate(String(xbox), "confirm"), true);
  assert.equal(input.vibrate(String(xbox), "confirm"), false); // No duplicate pulse in this sample.
  assert.equal(input.vibrate(String(dualSense), "milestone"), true);
  assert.equal(input.vibrate(String(broadcast), "confirm"), false);
  assert.equal(input.vibrate("0", "confirm"), false);
  assert.deepEqual(haptics(), [
    ["vibration", "input", xbox, 8000, 12000],
    ["vibration", "input", dualSense, 8000, 12000],
  ]);
  t.mock.timers.tick(35);
  assert.deepEqual(haptics().at(-1), ["vibration", "input", xbox, 0, 0]);
  input.setEnabled(false);
  assert.deepEqual(haptics().at(-1), ["vibration", "input", dualSense, 0, 0]);
  assert.equal(input.vibrate(String(xbox), "confirm"), false);
  t.mock.timers.tick(70);
  assert.equal(haptics().length, 4); // Cancelled timers cannot touch subsequent devices.

  input.setEnabled(true);
  poll(200);
  assert.equal(input.vibrate(String(xbox), "milestone"), true);
  state.controllers = [replacement, dualSense];
  poll();
  assert.deepEqual(haptics().at(-1), ["vibration", "input", xbox, 0, 0]);
  assert.equal(input.vibrate(String(xbox), "confirm"), false);
  assert.equal(input.vibrate(String(replacement), "milestone"), true);
  t.mock.timers.tick(69);
  assert.deepEqual(haptics().at(-1), [
    "vibration",
    "input",
    replacement,
    8000,
    12000,
  ]);
  t.mock.timers.tick(1);
  assert.deepEqual(haptics().at(-1), ["vibration", "input", replacement, 0, 0]);
  poll(200);
  assert.equal(input.vibrate(String(replacement), "confirm"), true);
  input.releaseDevice(String(replacement));
  assert.deepEqual(haptics().at(-1), ["vibration", "input", replacement, 0, 0]);

  api.vibration = () => {
    throw new Error("unsupported controller");
  };
  poll(200);
  assert.equal(input.vibrate(String(replacement), "confirm"), false);
  assert.equal(input.initialized, true);
});

test("couch input retains same-frame device actions and independent contexts", () => {
  const { input, state, poll } = fixture();
  const devices = [];
  input.setDevicePublisher((frame) => devices.push(frame));
  input.setDeviceMode(true);
  state.controllers = [1n, 2n];
  input.setDeviceContext("1", "Gameplay");
  input.setDeviceContext("2", "Menu");
  poll();
  poll();
  state.down = new Set(["Gameplay_confirm", "Menu_confirm"]);
  poll();
  assert.deepEqual(
    devices.at(-1).map((frame) => [frame.id, frame.actions]),
    [
      ["1", ["confirm"]],
      ["2", ["confirm"]],
    ],
  );
  assert.deepEqual(
    devices.at(-1).map((frame) => frame.confirmHeld),
    [true, true],
  );
  const held = devices.length;
  poll();
  assert.equal(devices.length, held);
  state.down.delete("Menu_confirm");
  poll();
  assert.equal(devices.length, held + 1);
  assert.deepEqual(
    devices
      .at(-1)
      .map((frame) => [frame.id, !!frame.confirmHeld, frame.actions]),
    [
      ["1", true, []],
      ["2", false, []],
    ],
  );
  state.down.clear();
  poll();
  state.controllers = [1n];
  state.down.add("Gameplay_confirm");
  poll();
  assert.deepEqual(
    devices.at(-1).map((frame) => [frame.id, frame.connected, frame.actions]),
    [
      ["1", true, ["confirm"]],
      ["2", false, []],
    ],
  );
  input.dispose();
});

test("replacement and global dialog release barriers disarm held controls per device", () => {
  const { input, state, poll } = fixture();
  const devices = [];
  input.setDevicePublisher((frame) => devices.push(frame));
  input.setDeviceMode(true);
  poll();
  poll();
  state.down.add("Menu_confirm");
  poll();
  assert.deepEqual(devices.at(-1)[0].actions, ["confirm"]);
  input.releaseDevice("1");
  const before = devices.length;
  poll();
  poll();
  assert.equal(devices.length, before + 1);
  assert.deepEqual(devices.at(-1)[0].actions, []);
  assert.equal(devices.at(-1)[0].confirmHeld, undefined);
  state.down.clear();
  poll();
  state.down.add("Menu_confirm");
  poll();
  assert.deepEqual(devices.at(-1)[0].actions, ["confirm"]);
  input.dispose();
});

test("per-device glyph PNGs are serialized only on origin refresh, not every input poll", () => {
  const f = fixture();
  const devices = [];
  let serialized = 0;
  f.input.setDevicePublisher((frames) => devices.push(frames));
  f.input.readGlyphs = () => {
    const glyphs = {
      confirm: {
        label: f.state.origin === 1 ? "A" : "Cross",
        image: "data:image/png;base64," + "a".repeat(120000),
      },
    };
    return {
      ...glyphs,
      toJSON: () => {
        serialized++;
        return glyphs;
      },
    };
  };
  f.poll(1001);
  const count = serialized;
  const published = devices.length;
  for (let i = 0; i < 20; i++) f.poll(10);
  assert.equal(serialized, count);
  assert.equal(devices.length, published);
  f.state.origin = 2;
  f.poll(1001);
  assert.equal(devices.length, published + 1);
  assert.equal(devices.at(-1)[0].glyphs.confirm.label, "Cross");
  f.state.controllers = [];
  f.poll();
  assert.equal(devices.at(-1)[0].disconnected, true);
});

test("a neutral bound stick differs from a digital-only controller", () => {
  for (const available of [true, false]) {
    const f = fixture();
    if (!available) f.api.analogData = undefined;
    f.input.setContext("Gameplay");
    f.poll();
    f.poll();
    f.press("down");
    assert.equal(f.frames.at(-1).navigationStickAvailable, available);
  }
});
