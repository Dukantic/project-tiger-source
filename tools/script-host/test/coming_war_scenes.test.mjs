// SPDX-FileCopyrightText: Copyright 2026 Destiny 1 Preservation Project
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The Coming War (mission_darksnow): the party's ship flies in at the airfield. A replay on the content export (D1_BUNDLES_DIR; skipped
// without it) in which the test reports the triggers itself. Offline: says nothing about what the game shows.
import assert from "node:assert/strict";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { findBullshcript, loadBullshcript } from "../src/bullshcript.mjs";
import { IncidentTable } from "../src/incidents.mjs";
import { ScriptSet, synthesiseLifetimeBinders } from "../src/scripts.mjs";
import { ActivitySession, bundlesPathFor, readBundlesFile } from "../src/session.mjs";

const W = "mission_darksnow";
const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "../../../ps4/scripts/56578");
const file = bundlesPathFor(W, process.env);
const skip = !findBullshcript() ? "no built BullShcript checkout (set D1_BULLSHCRIPT_DIR)" : !file ? "no content export (set D1_BUNDLES_DIR)" : false;

// Plays from phase `phaseIndex` on. `reports`: [second, message type, row name, more fields].
async function replay(phaseIndex, seconds, reports, kinds) {
  const bs = await loadBullshcript();
  const bundles = readBundlesFile(file);
  const rows = bundles.bundles.flatMap((b) => b.rows.map((r) => ({ ...r, bundle: b.bundle >>> 0 })));
  const names = new Map(rows.map((r) => [`${r.bundle}:${r.typeId}:${r.typeIndex}`, r.name]));
  const { scripts } = synthesiseLifetimeBinders(ScriptSet.fromDir(bs.api, join(SCRIPTS, W)), bundles);
  const session = await ActivitySession.create({
    activity: W, assist: { kinds: new Set(kinds), seconds: 20 }, bs, bundles, emit: () => undefined, incidents: IncidentTable.load(), phaseIndex, scripts,
  });
  const seen = []; // { at, name, kind, state }
  const take = (messages) => {
    for (const m of messages) {
      if (m.type === "activity_complete") seen.push({ at: session.runtime.now, name: "activity_complete" });
      for (const c of m.type === "rows" ? m.changes : []) {
        seen.push({ at: session.runtime.now, kind: c.kind, name: names.get(`${c.item.bundle >>> 0}:${c.item.typeId}:${c.item.typeIndex}`) ?? "", state: c.state });
      }
    }
  };
  take(session.handle({ type: "start" }));
  take(session.handle({ key: "0", type: "player_spawned" }));
  const due = [...reports];
  for (let tick = 1; tick <= seconds * session.tickHz; tick++) {
    take(session.handle({ now: tick, type: "tick" }));
    while (due.length && session.runtime.now >= due[0][0]) {
      const [, type, name, more] = due.shift();
      const row = rows.find((r) => r.name === name);
      assert.ok(row, `no row ${name}`);
      take(session.handle({ bundle: row.bundle, key: "0", type, type_index: row.typeIndex, ...more }));
    }
  }
  return seen;
}

describe("The Coming War's ship (replay)", { skip }, () => {
  const SHIP = "exfil_airfield_phase.ci_159_sep_entry";
  const FILM = "outro_cine_airfield_phase.bookend_159_sep_exit_cinematic._cinematic";
  const FLY_IN = 30;
  const EXFIL = 60;
  const play = () => replay(5, 100, [
    [FLY_IN, "trigger", "exfil_airfield_phase.ship_fly_in_trigger"],
    [EXFIL, "trigger", "exfil_airfield_phase.exfil_trigger_volume_objective._player_trigger"],
    [90, "cinematic_finished", FILM],
  ], ["ready"]);

  it("flies in at the fly-in trigger and hovers until the outro's film, never beside it", async () => {
    const seen = await play();
    const scenes = seen.filter((s) => s.kind === "cinematic").map((s) => [s.name, Boolean(s.state.playing), s.at]);
    assert.deepEqual(scenes.map(([name, playing]) => [name, playing]), [[SHIP, true], [SHIP, false], [FILM, true], [FILM, false]]);
    assert.ok(scenes[0][2] >= FLY_IN && scenes[0][2] < FLY_IN + 2, `the ship comes at ${scenes[0][2]} s`);
    assert.equal(scenes[1][2], scenes[2][2], "the ship's scene ends as the film begins");
    assert.ok(scenes[2][2] > EXFIL);
  });

  it("does not hold the players as a film does while it plays", async () => {
    const seen = await play();
    const film = seen.find((s) => s.name === FILM).at;
    assert.deepEqual(seen.filter((s) => s.kind === "lifetime" && s.at >= FLY_IN && s.at < EXFIL), []);
    assert.ok(seen.some((s) => s.name === "activity_complete" && s.at <= film));
  });
});
