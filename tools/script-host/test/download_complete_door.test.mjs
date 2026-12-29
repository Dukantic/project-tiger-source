// SPDX-FileCopyrightText: Copyright 2026 Destiny 1 Preservation Project
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Download Complete's first console (Overwatch, "Access the laboratory"): the door beside it opens once it is used. The door
// stands where Dust Palace's third door does; the recorded order there is position 0, then 1 at the use.
// Offline: nothing here says the door moves in the game. The replay needs the content export (D1_BUNDLES_DIR).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { loadBullshcript } from "../src/bullshcript.mjs";
import { IncidentTable } from "../src/incidents.mjs";
import { ScriptSet, synthesiseLifetimeBinders } from "../src/scripts.mjs";
import { ActivitySession, bundlesPathFor, readBundlesFile } from "../src/session.mjs";

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../ps4/scripts/56578");
const WORLD = "mission_pitbull";
const PENTHOUSE = 0x88fb49f0;
const CONSOLE = "pitbull_penthouse_interactable_placement._object";

describe("Download Complete's laboratory door", () => {
  it("is shut as the console is offered and opened right after it", () => {
    const enc = readFileSync(join(SCRIPTS, WORLD, "es", WORLD, WORLD, "bundle_88fb49f0.es"), "utf8");
    assert.match(enc, /dummy_door3_object\.create\(\)\n    dummy_door3_object\.set_device_position\(0\)/);
    const phase = readFileSync(join(SCRIPTS, WORLD, "es", WORLD, WORLD, "mission_pitbull_mission2.esp"), "utf8");
    assert.match(phase, /interactable_used\(\), 180\).*\n.*disarm_interactable\(\)\n.*open_lab_door\(\)/);
  });

  const file = bundlesPathFor(WORLD);
  const skip = !file && "no content export (set D1_BUNDLES_DIR)";
  for (const used of [true, false]) {
    it(used ? "opens at the use" : "opens by itself when the use is never reported", { skip }, async () => {
      process.env.D1_AH_SCRIPTS_DEVICE_ROWS = "1";
      const bs = await loadBullshcript();
      const bundles = readBundlesFile(file);
      const rows = bundles.bundles.find((b) => b.bundle >>> 0 === PENTHOUSE).rows;
      const button = rows.find((r) => r.name === CONSOLE);
      const isDoor = (c) => c.item.bundle >>> 0 === PENTHOUSE &&
        rows.some((r) => /^dummy_door3_(object|device)$/.test(r.name) && r.typeId === c.item.typeId && r.typeIndex === c.item.typeIndex);
      const { scripts } = synthesiseLifetimeBinders(ScriptSet.fromDir(bs.api, join(SCRIPTS, WORLD)), bundles);
      const session = await ActivitySession.create({
        activity: WORLD, bs, bundles, scripts, phaseIndex: 1, emit: () => undefined, incidents: IncidentTable.load(),
        assist: { kinds: new Set(["ready"]), seconds: 2 },
      });
      const open = new Map(); // row type -> second
      const take = (messages) => {
        for (const m of messages) {
          for (const c of m.type === "rows" ? m.changes : []) {
            const position = c.kind === "device" ? c.state.position : c.state.device?.position;
            if (isDoor(c) && position === 1 && !open.has(c.item.typeId)) open.set(c.item.typeId, session.runtime.now);
          }
        }
      };
      let tick = 0;
      const run = (seconds) => {
        for (const end = tick + seconds * session.tickHz; tick < end;) take(session.handle({ now: ++tick, type: "tick" }));
      };
      take(session.handle({ type: "start" }));
      take(session.handle({ key: "0", type: "player_spawned" }));
      run(30);
      assert.equal(open.size, 0, "shut before the use");
      if (used) take(session.handle({ names: [button.nameHash, button.importIdent], type: "interaction" }));
      run(10);
      if (!used) {
        run(120);
        assert.equal(open.size, 0, "still shut before the limit");
        run(60);
      }
      assert.deepEqual([...open.keys()].sort((a, b) => a - b), [4, 22], "both rows of the door open");
    });
  }
});
