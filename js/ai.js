/* Computer opponent.
 * 1. List geometric "pot" candidates (ghost-ball method).
 * 2. Simulate the best ones with the real physics and score them with the real rules.
 * 3. If nothing is on, search for a legal safety shot.
 * 4. Add human-like error that depends on the difficulty.
 * `plan` is a generator so the game can spread the work over several frames. */
(function (root) {
  'use strict';
  const Pool = (root.Pool = root.Pool || {});
  const C = Pool.config;
  const { W, H, R } = C;
  const rules = Pool.rules;
  const { POCKET_TARGETS } = Pool.table;

  const LEVELS = {
    easy: { aimError: 1.9, powerError: 0.14, candidates: 4, powers: [0.34, 0.52], spins: [0], safetySteps: 36, robust: false, maxCut: 58 },
    medium: { aimError: 0.7, powerError: 0.07, candidates: 8, powers: [0.3, 0.45, 0.62], spins: [0], safetySteps: 72, robust: false, maxCut: 68 },
    hard: { aimError: 0.14, powerError: 0.02, candidates: 12, powers: [0.28, 0.4, 0.55, 0.72], spins: [0, -0.35, 0.3], safetySteps: 120, robust: true, maxCut: 76 }
  };

  const DEG = Math.PI / 180;

  function gaussian() {
    const u = 1 - Math.random(), v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function clearPath(world, x1, y1, x2, y2, skip) {
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    for (const b of world.balls) {
      if (!b.active || skip.includes(b.n)) continue;
      let t = ((b.x - x1) * dx + (b.y - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      if ((b.x - x1 - dx * t) ** 2 + (b.y - y1 - dy * t) ** 2 < (2 * R - 0.6) ** 2) return false;
    }
    return true;
  }

  /* Geometric pot chances from the current cue ball position. */
  function potCandidates(world, targets, maxCut = 76) {
    const cue = world.cue;
    const list = [];
    for (const n of targets) {
      const t = world.ball(n);
      POCKET_TARGETS.forEach((p, pocket) => {
        const d2 = Math.hypot(p.x - t.x, p.y - t.y);
        const ux = (p.x - t.x) / d2, uy = (p.y - t.y) / d2;
        // Side pockets only accept balls that arrive reasonably square.
        if ((pocket === 1 || pocket === 4) && Math.abs(uy) < 0.5) return;
        const gx = t.x - ux * 2 * R, gy = t.y - uy * 2 * R;
        if (gx < R - 1 || gx > W - R + 1 || gy < R - 1 || gy > H - R + 1) return;
        const d1 = Math.hypot(gx - cue.x, gy - cue.y);
        if (d1 < 1) return;
        const cos = ((gx - cue.x) * ux + (gy - cue.y) * uy) / d1;
        if (cos < Math.cos(maxCut * DEG)) return;
        if (!clearPath(world, cue.x, cue.y, gx, gy, [0, n])) return;
        if (!clearPath(world, t.x, t.y, p.x, p.y, [0, n])) return;
        const score = (cos * cos) / ((1 + d1 / 500) * (1 + d2 / 320));
        list.push({ n, pocket, score, angle: Math.atan2(gy - cue.y, gx - cue.x) });
      });
    }
    return list.sort((a, b) => b.score - a.score);
  }

  /* Play a shot out on a copy of the table. */
  function simulate(world, state, shot) {
    const w = world.clone();
    const s = { ...state, groups: state.groups.slice() };
    const rec = rules.createShot(s, w, shot.calledPocket);
    w.strike(shot.angle, Pool.powerToSpeed(shot.power), shot.side || 0, shot.vert || 0);
    let t = 0;
    while (w.isMoving() && t < 25) {
      t += w.step();
      for (const ev of w.events) rules.record(rec, ev);
      w.events.length = 0;
    }
    const result = rules.evaluate(s, rec);
    if (result.spotEight) w.spot(8);
    return { world: w, state: s, result, rec };
  }

  function scoreOutcome(out, me) {
    const { result, state, world } = out;
    if (result.winner !== null) return result.winner === me ? 10000 : -10000;
    let score = 0;
    if (result.foul) score -= 400;
    else if (result.illegalBreak) score -= 200;
    if (result.continued) {
      score += 200;
      const next = potCandidates(world, rules.legalTargets(state, world, me));
      score += next.length ? Math.min(1, next[0].score * 1.6) * 80 + Math.min(next.length, 5) * 3 : 0;
    } else if (!result.foul) {
      // Turn passes: prefer leaving the opponent nothing easy.
      const theirs = potCandidates(world, rules.legalTargets(state, world, 1 - me));
      score -= theirs.length ? theirs[0].score * 120 : -30;
    }
    return score;
  }

  function randomSpot(world, kitchen) {
    for (let i = 0; i < 400; i++) {
      const x = R + Math.random() * ((kitchen ? C.HEAD_X : W - R) - R);
      const y = R + Math.random() * (H - 2 * R);
      if (world.canPlace(x, y, kitchen)) return { x, y };
    }
    return { x: C.HEAD_X - 40, y: H / 2 };
  }

  /* Ball in hand: put the cue ball where the easiest pot is. */
  function choosePlacement(world, targets, kitchen) {
    const probe = world.clone();
    const cue = probe.cue;
    cue.active = true;
    let best = null;
    const tryAt = (x, y) => {
      if (!probe.canPlace(x, y, kitchen)) return;
      cue.x = x;
      cue.y = y;
      const c = potCandidates(probe, targets)[0];
      // A little distance from the ghost ball gives better control.
      if (c && (!best || c.score > best.score)) best = { x, y, score: c.score };
    };
    for (const n of targets) {
      const t = probe.ball(n);
      for (const p of POCKET_TARGETS) {
        const d = Math.hypot(p.x - t.x, p.y - t.y);
        const ux = (p.x - t.x) / d, uy = (p.y - t.y) / d;
        for (const back of [90, 150]) tryAt(t.x - ux * (2 * R + back), t.y - uy * (2 * R + back));
      }
    }
    for (let i = 0; i < 60; i++) {
      const s = randomSpot(probe, kitchen);
      tryAt(s.x, s.y);
    }
    return best || randomSpot(probe, kitchen);
  }

  /* Returns {angle, power, side, vert, calledPocket, cuePos}. */
  function* plan(world, state, difficulty = 'medium') {
    const level = LEVELS[difficulty] || LEVELS.medium;
    const me = state.turn;
    const table = world.clone();
    const cue = table.cue;
    let cuePos = null;

    if (state.breakShot) {
      const y = H / 2 + (Math.random() < 0.5 ? -1 : 1) * (10 + Math.random() * 45);
      cuePos = { x: C.HEAD_X - 6, y };
      const apex = table.balls
        .filter((b) => b.n !== 0)
        .reduce((a, b) => (b.x < a.x ? b : a));
      const angle = Math.atan2(apex.y - y, apex.x - cuePos.x) + gaussian() * 0.15 * DEG;
      yield;
      return { angle, power: 0.97, side: 0, vert: 0, calledPocket: null, cuePos };
    }

    const targets = rules.legalTargets(state, table, me);
    if (state.ballInHand) {
      cuePos = choosePlacement(table, targets, state.kitchen);
      cue.x = cuePos.x;
      cue.y = cuePos.y;
      cue.active = true;
      yield;
    }

    const onEight = rules.isOnEight(state, table, me);
    const called = (pocket) => (onEight && state.callPocket ? pocket : null);

    let best = null;
    const consider = (shot) => {
      const out = simulate(table, state, shot);
      let score = scoreOutcome(out, me);
      if (!best || score > best.score) best = { shot, score };
      return { score, out };
    };

    // Pots.
    const pots = [];
    for (const c of potCandidates(table, targets, level.maxCut).slice(0, level.candidates)) {
      for (const power of level.powers) {
        for (const vert of level.spins) {
          const shot = { angle: c.angle, power, side: 0, vert, calledPocket: called(c.pocket) };
          const out = simulate(table, state, shot);
          const sunk = out.result.continued || out.result.winner === me;
          // Prefer the straighter chance and a gentle pace.
          const score = scoreOutcome(out, me) + (sunk ? c.score * 60 - power * 8 : 0);
          pots.push({ shot, score });
          if (!best || score > best.score) best = { shot, score };
          yield;
        }
      }
    }

    // Strong players double-check that a shot survives a tiny stroke error.
    if (level.robust && pots.length) {
      pots.sort((a, b) => b.score - a.score);
      let bestRobust = null;
      for (const p of pots.slice(0, 6)) {
        if (p.score <= 0) break;
        let total = p.score;
        for (const d of [-0.2, 0.2]) {
          total += scoreOutcome(simulate(table, state, { ...p.shot, angle: p.shot.angle + d * DEG }), me);
          yield;
        }
        const mean = total / 3;
        if (!bestRobust || mean > bestRobust.score) bestRobust = { shot: p.shot, score: mean };
      }
      if (bestRobust) best = bestRobust;
    }

    // Safety / escape search when there is no good pot.
    if (!best || best.score < 100) {
      const offset = Math.random() * 2 * Math.PI;
      for (let i = 0; i < level.safetySteps; i++) {
        const angle = offset + (i / level.safetySteps) * 2 * Math.PI;
        for (const power of [0.3, 0.52]) {
          const shot = { angle, power, side: 0, vert: 0, calledPocket: null };
          if (onEight && state.callPocket) {
            // Call whichever pocket the 8 would drop into.
            const dry = simulate(table, state, shot);
            const eight = dry.rec.pocketed.find((p) => p.n === 8);
            shot.calledPocket = eight ? eight.pocket : 0;
          }
          consider(shot);
          yield;
        }
      }
      // Fine sweep towards each legal ball, in case the coarse search missed them.
      if (best.score <= -300) {
        for (const n of targets) {
          const t = table.ball(n);
          const base = Math.atan2(t.y - cue.y, t.x - cue.x);
          const spread = Math.asin(Math.min(1, (2 * R) / Math.hypot(t.x - cue.x, t.y - cue.y)));
          for (const f of [0, -0.5, 0.5, -0.85, 0.85]) {
            consider({ angle: base + f * spread, power: 0.45, side: 0, vert: 0, calledPocket: called(0) });
            yield;
          }
        }
      }
    }

    const shot = best.shot;
    return {
      angle: shot.angle + gaussian() * level.aimError * DEG,
      power: Math.max(0.08, Math.min(1, shot.power * (1 + gaussian() * level.powerError))),
      side: shot.side || 0,
      vert: shot.vert || 0,
      calledPocket: shot.calledPocket,
      cuePos
    };
  }

  Pool.ai = { plan, simulate, potCandidates, LEVELS };
})(typeof window !== 'undefined' ? window : globalThis);
