/* The computer opponent's search, shared by both games.
 *
 *  1. Propose shots from the geometry.
 *  2. Solve each aim with the real physics (this also absorbs throw and spin).
 *  3. Try speeds and spins; judge each result with the real rules.
 *  4. Weigh risk: replay the best ones with execution error.
 *  5. Look ahead at the position left behind.
 *  6. With no good pot, search for a safety.
 *
 * The computer gets nothing the player does not: it strikes the same physics
 * engine, and its stroke is then given an execution error like anyone's.
 * `plan` is a generator so the work can be spread over animation frames. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  CS.ai = CS.ai || {};
  const geo = () => CS.ai.geometry;
  const DEG = Math.PI / 180;

  const C = [0, 0], FOLLOW = [0, 0.3], DRAW = [0, -0.3], SCREW = [0, -0.45], TOP = [0, 0.45],
    RIGHT = [0.3, 0], LEFT = [-0.3, 0];

  const LEVELS = {
    beginner: {
      label: 'Beginner', aim: 1.2, power: 0.14, maxCut: 60, kinds: {}, candidates: 4, speeds: [1.25], caution: 0.15,
      spins: [C], refine: 1, robust: 0, depth: 0, safety: 24, maxMs: 2500
    },
    intermediate: {
      label: 'Intermediate', aim: 0.5, power: 0.08, maxCut: 68, kinds: { bank: 1 }, candidates: 7, speeds: [1, 1.5], caution: 0.6,
      spins: [C, FOLLOW], refine: 1, robust: 0, depth: 0, safety: 50, maxMs: 3500
    },
    advanced: {
      label: 'Advanced', aim: 0.22, power: 0.04, maxCut: 74, kinds: { bank: 2, kick: 1, combination: true },
      candidates: 10, speeds: [1, 1.45, 2.1], spins: [C, FOLLOW, DRAW], refine: 2, robust: 3, depth: 0,
      safety: 110, maxMs: 5000
    },
    professional: {
      label: 'Professional', aim: 0.09, power: 0.02, maxCut: 78,
      kinds: { bank: 3, kick: 2, combination: true, carom: true, kiss: true },
      candidates: 12, speeds: [0.95, 1.3, 1.8, 2.5], spins: [C, FOLLOW, DRAW, SCREW], refine: 3, robust: 5,
      depth: 1, safety: 200, maxMs: 6500
    },
    champion: {
      label: 'World Champion', aim: 0.028, power: 0.007, maxCut: 80,
      kinds: { bank: 3, kick: 3, combination: true, carom: true, kiss: true },
      candidates: 16, speeds: [0.9, 1.15, 1.5, 2, 2.7], spins: [C, FOLLOW, DRAW, SCREW, TOP, RIGHT, LEFT],
      refine: 4, robust: 8, depth: 2, safety: 340, maxMs: 9000
    }
  };

  function gaussian(random = Math.random) {
    const u = 1 - random(), v = random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  const clampSpeed = (table, v) => Math.max(table.physics.minSpeed, Math.min(table.physics.maxSpeed, v));

  /* Play a shot out on a copy of the table and let the rules judge it. */
  function simulate(world, state, shot) {
    const rules = CS.rules[state.game];
    const w = world.clone();
    const s = rules.cloneState(state);
    const rec = rules.createShot(s, w, shot.declaration || {});
    w.strike(shot.angle, shot.speed, shot.side || 0, shot.vert || 0);
    w.run((ev) => rules.record(rec, ev), 30);
    const outcome = rules.evaluate(s, w, rec);
    return { world: w, state: s, outcome, rec };
  }

  /* Physics only, following one object ball: does it drop, and if not how far
   * (and to which side) does it miss the pocket? */
  function trace(world, shot, target, pocket) {
    const w = world.clone();
    const aim = w.table.pockets[pocket].aim;
    const ball = w.ball(target);
    w.strike(shot.angle, shot.speed, shot.side || 0, shot.vert || 0);
    let best = Infinity, miss = null, moved = false;
    for (let t = 0; t < 12; ) {
      t += w.step();
      if (!ball.active) {
        const drop = w.events.find((e) => e.type === 'pocket' && e.n === target);
        if (drop.pocket === pocket) return { potted: true, miss: miss === null ? 0 : miss * 0.2, moved: true };
        return { potted: false, miss: miss === null ? null : miss, moved: true };
      }
      w.events.length = 0;
      const speed = Math.hypot(ball.vx, ball.vy);
      if (speed > 0) {
        moved = true;
        const dx = aim.x - ball.x, dy = aim.y - ball.y;
        const d = Math.hypot(dx, dy);
        if (d < best) {
          best = d;
          miss = (ball.vx * dy - ball.vy * dx >= 0 ? 1 : -1) * d;
        }
      } else if (moved || !w.isMoving()) break;
    }
    return { potted: false, miss, moved };
  }

  /* Secant search on the aim angle until the object ball finds the pocket. */
  function* solve(world, shot, idea, iterations) {
    let angle = shot.angle;
    let now = trace(world, { ...shot, angle }, idea.target, idea.pocket);
    yield;
    if (now.potted || !iterations) return { angle, potted: now.potted };
    let prevAngle = angle, prev = now;
    angle += 0.35 * DEG * (idea.p > 0.5 ? 0.5 : 1);
    for (let i = 0; i < iterations; i++) {
      now = trace(world, { ...shot, angle }, idea.target, idea.pocket);
      yield;
      if (now.potted) return { angle, potted: true };
      let step;
      if (now.miss === null || prev.miss === null || Math.abs(now.miss - prev.miss) < 1e-6) {
        step = (i % 2 ? -1 : 1) * 0.4 * DEG * (i + 1); // contact lost: probe around
      } else {
        step = (-now.miss * (angle - prevAngle)) / (now.miss - prev.miss);
      }
      prevAngle = angle;
      prev = now;
      angle += Math.max(-1.5 * DEG, Math.min(1.5 * DEG, step));
    }
    now = trace(world, { ...shot, angle }, idea.target, idea.pocket);
    yield;
    return { angle, potted: now.potted };
  }

  /* Keep the best ideas, without letting one kind crowd out the others. */
  function shortlist(ideas, limit) {
    const chosen = [];
    const perKind = {};
    const perBall = {};
    for (const idea of ideas) {
      const kind = idea.kind;
      const cap = kind === 'direct' ? limit : Math.ceil(limit / 4);
      const key = `${idea.target}:${idea.pocket}`;
      if ((perKind[kind] || 0) >= cap || (perBall[key] || 0) >= 2) continue;
      perKind[kind] = (perKind[kind] || 0) + 1;
      perBall[key] = (perBall[key] || 0) + 1;
      chosen.push(idea);
      if (chosen.length >= limit) break;
    }
    return chosen;
  }

  /* Ball in hand: try spots behind the easiest pots. */
  function placement(world, state, game, level) {
    const rules = CS.rules[state.game];
    const zone = rules.placementZone(state);
    const probe = world.clone();
    const table = probe.table;
    const cue = probe.cue;
    cue.active = true;
    const targets = game.targets(state, probe);
    const sigma = Math.max(level.aim, 0.1) * DEG;
    let best = null;
    const tryAt = (x, y) => {
      if (!probe.canPlace(x, y, zone, 0)) return;
      cue.x = x;
      cue.y = y;
      const p = geo().bestChance(probe, targets, sigma, level.maxCut);
      const score = p + (geo().canSee(probe, rules.legalTargets(state, probe)) ? 0.01 : 0);
      if (!best || score > best.score) best = { x, y, score };
    };
    for (const n of targets) {
      const ball = probe.ball(n);
      for (const pocket of table.pockets) {
        const d = Math.hypot(pocket.aim.x - ball.x, pocket.aim.y - ball.y);
        const ux = (pocket.aim.x - ball.x) / d, uy = (pocket.aim.y - ball.y) / d;
        for (const back of [0.2, 0.4]) {
          for (const turn of [0, 0.22, -0.22]) {
            const c = Math.cos(turn), s = Math.sin(turn);
            tryAt(ball.x - ux * 2 * table.R - (ux * c - uy * s) * back, ball.y - uy * 2 * table.R - (ux * s + uy * c) * back);
          }
        }
      }
    }
    // A grid over the permitted area, for when no ball can be played from behind.
    const maxX = zone === 'any' ? table.W : table.headX;
    const minX = zone === 'd' ? table.headX - table.dRadius : 0;
    for (let i = 1; i < 8; i++) {
      for (let j = 1; j < 8; j++) {
        const y = zone === 'd' ? table.H / 2 + ((j - 4) / 4) * table.dRadius : (table.H * j) / 8;
        tryAt(minX + ((maxX - minX) * i) / 8, y);
      }
    }
    if (!best) {
      const p = probe.findPlace(table.headX - 0.1, table.H / 2, zone, 0);
      return { x: p.x, y: p.y };
    }
    return { x: best.x, y: best.y };
  }

  /* Best continuation from a position, searched `depth` shots ahead (0..1). */
  function* lookAhead(world, state, game, level, depth) {
    const sigma = Math.max(level.aim, 0.1) * DEG;
    const ideas = game.ideas(world, state, { sigma, maxCut: level.maxCut }, {});
    let best = 0;
    for (const idea of shortlist(ideas, 3)) {
      if (idea.p * 1.3 <= best) break;
      const shot = { angle: idea.angle, speed: idea.speed * 1.2, side: 0, vert: 0, declaration: game.declare(state, world, idea) };
      const solved = yield* solve(world, shot, idea, 2);
      if (!solved.potted) continue;
      shot.angle = solved.angle;
      const out = simulate(world, state, shot);
      yield;
      if (out.outcome.winner === state.turn) return 1.5;
      if (!out.outcome.continued) continue;
      let value = idea.p;
      if (depth > 1) value *= 1 + 0.6 * (yield* lookAhead(out.world, out.state, game, level, depth - 1));
      else value *= 1 + 0.4 * game.position(out.world, out.state, sigma);
      best = Math.max(best, value);
    }
    return best;
  }

  /* When a caller asks for it (options.record), every shot the rules judge is
   * noted here. It only observes: nothing in the search reads it back. */
  function candidate(entry, cuePos) {
    const { shot, idea, out } = entry;
    const outcome = out ? out.outcome : null;
    return {
      kind: idea ? idea.kind : 'safety',
      target: idea ? idea.target : shot.first,
      first: idea ? idea.first : shot.first,
      pocket: idea ? idea.pocket : undefined,
      cushions: idea ? idea.cushions : undefined,
      ease: idea ? idea.p : undefined,
      angle: shot.angle, speed: shot.speed, side: shot.side || 0, vert: shot.vert || 0,
      declaration: { ...shot.declaration },
      cuePos: cuePos || null,
      keeps: outcome ? !!(outcome.continued || outcome.winner !== null) && !outcome.foul : false,
      foul: outcome ? outcome.foul || null : entry.foul || null,
      value: entry.value,
      score: entry.score,
      expected: entry.expected,
      reliability: entry.reliability,
      lookAhead: entry.lookAhead,
      samples: entry.samples
    };
  }

  function* potSearch(world, state, game, level, clock, log) {
    const table = world.table;
    const me = state.turn;
    const sigma = Math.max(level.aim, 0.1) * DEG;
    const ideas = shortlist(game.ideas(world, state, { sigma, maxCut: level.maxCut }, level.kinds), level.candidates);
    const found = [];

    for (const idea of ideas) {
      if (clock() > level.maxMs * 0.6 && found.length) break;
      const declaration = game.declare(state, world, idea);
      let works = 0;
      for (const [si, factor] of level.speeds.entries()) {
        for (const [ki, [side, vert]] of level.spins.entries()) {
          // Unlikely ideas do not deserve every variation.
          if (idea.p < 0.15 && ki > 2) continue;
          if (clock() > level.maxMs * 0.7 && found.length) break;
          const shot = { angle: idea.angle, speed: clampSpeed(table, idea.speed * factor), side, vert, declaration };
          if (level.refine) {
            const solved = yield* solve(world, shot, idea, si === 0 && ki === 0 ? level.refine : Math.min(level.refine, 2));
            if (!solved.potted) continue;
            shot.angle = solved.angle;
          }
          const out = simulate(world, state, shot);
          yield;
          if (out.outcome.winner === me || out.outcome.continued) {
            works++;
            const value = game.value(out, me, sigma);
            const entry = { shot, idea, value, score: value * (0.25 + 0.75 * idea.p), out };
            found.push(entry);
            if (log) log.push(entry);
          } else if (log) {
            log.push({ shot, idea, foul: out.outcome.foul, rejected: true });
          }
        }
        if (!level.refine && works) break;
      }
    }
    found.sort((a, b) => b.score - a.score);
    return found;
  }

  /* Replay the leading shots with execution error and keep the expected value. */
  function* weighRisk(world, state, game, level, found, clock) {
    const me = state.turn;
    const sigma = Math.max(level.aim, 0.1) * DEG;
    let seed = 12345;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const judged = [];
    const seen = {};
    for (const entry of found) {
      if (judged.length >= level.robust || (judged.length >= 2 && clock() > level.maxMs * 0.85)) break;
      const key = `${entry.idea.target}:${entry.idea.pocket}:${entry.idea.kind}`;
      if ((seen[key] = (seen[key] || 0) + 1) > 2) continue;
      let total = entry.value;
      let successes = 1;
      const samples = 6;
      for (let i = 0; i < samples; i++) {
        const shot = {
          ...entry.shot,
          angle: entry.shot.angle + gaussian(random) * Math.max(level.aim, 0.06) * DEG,
          speed: clampSpeed(world.table, entry.shot.speed * (1 + gaussian(random) * Math.max(level.power, 0.02)))
        };
        const out = simulate(world, state, shot);
        yield;
        if (out.outcome.winner === me || out.outcome.continued) successes++;
        total += game.value(out, me, sigma);
      }
      entry.expected = total / (samples + 1);
      entry.reliability = successes / (samples + 1);
      entry.samples = samples + 1;
      judged.push(entry);
    }
    judged.sort((a, b) => b.expected - a.expected);
    return judged;
  }

  /* Legal shots that leave the opponent as little as possible. */
  function* safetySearch(world, state, game, level, clock, log) {
    const table = world.table;
    const rules = CS.rules[state.game];
    const me = state.turn;
    const cue = world.cue;
    const sigma = Math.max(level.aim, 0.1) * DEG;
    const firsts = rules.legalTargets(state, world)
      .map((n) => world.ball(n))
      .sort((a, b) => Math.hypot(a.x - cue.x, a.y - cue.y) - Math.hypot(b.x - cue.x, b.y - cue.y));
    const pace = table.id === 'snooker' ? [1.1, 1.8, 2.7] : [0.8, 1.4, 2.6];
    const spins = level.safety > 100 ? [C, DRAW, RIGHT, LEFT] : [C];

    const shots = [];
    const push = (angle, speed, spin, first) =>
      shots.push({ angle, speed, side: spin[0], vert: spin[1], first, declaration: game.declare(state, world, { first, target: first }) });

    // Thin to full contacts on the nearest legal balls.
    const near = firsts.filter((b) => geo().canSee(world, [b.n])).slice(0, 6);
    for (const spin of spins) {
      for (const speed of pace) {
        for (const fraction of [0.9, -0.9, 0.55, -0.55, 0, 0.75, -0.75, 0.25, -0.25]) {
          for (const b of near) {
            const d = Math.hypot(b.x - cue.x, b.y - cue.y);
            const edge = Math.asin(Math.min(1, (2 * table.R) / d));
            push(Math.atan2(b.y - cue.y, b.x - cue.x) + fraction * edge, speed, spin, b.n);
          }
        }
      }
    }
    // Kicks, for when nothing is visible.
    if (!near.length) {
      for (const b of firsts.slice(0, 6)) {
        for (const count of [1, 2, 3]) {
          for (const rails of geo().railSequences(count)) {
            const points = geo().unfold(table, cue, b, rails);
            if (!points) continue;
            const angle = Math.atan2(points[1].y - cue.y, points[1].x - cue.x);
            for (const speed of pace) push(angle, speed * 1.25, C, b.n);
          }
        }
      }
    }

    let best = [];
    const judge = (shot) => {
      if (state.game === 'pool' && state.callPocket && shot.declaration.pocket !== undefined) {
        const dry = simulate(world, state, shot);
        const eight = dry.rec.pocketed.find((p) => p.n === 8);
        shot.declaration = { pocket: eight ? eight.pocket : 0 };
      }
      const out = simulate(world, state, shot);
      const value = game.value(out, me, sigma);
      const entry = { shot, value, out, legal: !out.outcome.foul };
      best.push(entry);
      if (log) log.push(entry);
    };
    for (let i = 0; i < Math.min(shots.length, level.safety); i++) {
      if (i > 20 && clock() > level.maxMs * 0.9 && best.some((e) => e.legal)) break;
      judge(shots[i]);
      yield;
    }
    // Nothing legal yet: sweep the whole circle.
    for (let pass = 0; pass < 2 && !best.some((e) => e.legal); pass++) {
      for (let k = 0; k < 120; k++) {
        const angle = ((k + pass * 0.5) / 120) * 2 * Math.PI;
        const first = firsts[0] ? firsts[0].n : 0;
        for (const speed of pass ? [3.2, 5] : [1.6, 2.6]) {
          judge({ angle, speed, side: 0, vert: 0, first, declaration: game.declare(state, world, { first, target: first }) });
          yield;
        }
        if (k % 10 === 9 && best.filter((e) => e.legal).length > 3) break;
      }
    }
    best.sort((a, b) => b.value - a.value);

    // Strong players make sure the safety survives their own error.
    if (level.robust) {
      const top = best.slice(0, level.robust);
      let seed = 999;
      const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (const entry of top) {
        let total = entry.value;
        for (let i = 0; i < 3; i++) {
          const out = simulate(world, state, {
            ...entry.shot,
            angle: entry.shot.angle + gaussian(random) * Math.max(level.aim, 0.08) * DEG,
            speed: clampSpeed(table, entry.shot.speed * (1 + gaussian(random) * Math.max(level.power, 0.025)))
          });
          total += game.value(out, me, sigma);
          yield;
        }
        entry.value = total / 4;
        entry.samples = 4;
      }
      best = top.sort((a, b) => b.value - a.value);
    }
    return best[0];
  }

  function* plan(world, state, levelName = 'advanced', options = {}) {
    // `tuning` is a strength between the named levels (js/ranking.js).
    const level = options.tuning || LEVELS[levelName] || LEVELS.advanced;
    const game = CS.ai.games[state.game];
    const random = options.random || Math.random;
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    // Thinking time, not counting the frames drawn between slices of work.
    let spent = 0;
    let resumed = now();
    const clock = () => spent + (now() - resumed);
    function* timed(generator) {
      for (;;) {
        const step = generator.next();
        if (step.done) return step.value;
        spent += now() - resumed;
        yield;
        resumed = now();
      }
    }

    const table = world.table;
    const copy = world.clone();
    let cuePos = null;

    const log = options.record ? [] : null;
    /* `entry` is the judged shot being played and `why` the branch that chose it. */
    const analyse = (shot, entry, why) => {
      const candidates = log.map((e) => candidate(e, cuePos));
      const at = log.indexOf(entry);
      const selected = at >= 0 ? candidates[at] : candidate({ shot }, cuePos);
      if (at < 0) Object.assign(selected, { keeps: undefined, first: shot.first, target: shot.first });
      return { level: levelName, why, threshold: game.safetyThreshold * (level.caution ?? 1),
        depth: level.depth, candidates, selected };
    };
    const finishShot = (shot, info, entry, why) => {
      const move = {
        angle: shot.angle + gaussian(random) * level.aim * DEG,
        speed: clampSpeed(table, shot.speed * (1 + gaussian(random) * level.power)),
        side: shot.side || 0,
        vert: shot.vert || 0,
        declaration: shot.declaration || {},
        cuePos,
        ...info
      };
      if (log) move.analysis = analyse(shot, entry, why);
      return move;
    };

    const trials = log ? [] : null;
    const opening = yield* timed(game.opening(copy, state, level, clock, trials));
    if (opening) {
      cuePos = opening.cuePos;
      let chosen = null;
      if (trials) {
        for (const t of trials) {
          const entry = { ...t, idea: { kind: 'break', cushions: undefined }, shot: t.shot };
          log.push(entry);
          if (t.shot === opening) chosen = entry;
        }
      }
      return finishShot(opening, { kind: 'break' }, chosen, 'break');
    }

    if (state.ballInHand) {
      cuePos = placement(copy, state, game, level);
      Object.assign(copy.cue, { x: cuePos.x, y: cuePos.y, active: true });
      // Placing counts as thinking; the frame drawn while suspended does not.
      spent += now() - resumed;
      yield;
      resumed = now();
    }

    let found = yield* timed(potSearch(copy, state, game, level, clock, log));
    let choice = found[0] || null;

    if (level.robust && found.length) {
      const judged = yield* timed(weighRisk(copy, state, game, level, found, clock));
      if (level.depth) {
        // Look further ahead from where each leading shot leaves the table.
        const sigma = Math.max(level.aim, 0.1) * DEG;
        for (const entry of judged.slice(0, 4)) {
          if (entry.out.outcome.winner !== null || clock() > level.maxMs * 0.95) continue;
          const next = yield* timed(lookAhead(entry.out.world, entry.out.state, game, level, level.depth));
          entry.expected += 60 * entry.reliability * next - 0.01 * sigma;
          entry.lookAhead = next;
        }
        judged.sort((a, b) => b.expected - a.expected);
      }
      choice = judged[0];
    }

    let safetyChecked = false;
    // A pot is worth it only if the expected result beats playing safe.
    const worth = choice ? (choice.expected !== undefined ? choice.expected : choice.score) : -Infinity;
    if (!choice || worth < game.safetyThreshold * (level.caution ?? 1)) {
      const safe = yield* timed(safetySearch(copy, state, game, level, clock, log));
      if (safe && (!choice || safe.value > worth || (choice.reliability !== undefined && choice.reliability < 0.3 && safe.value > -60))) {
        const why = !choice ? 'no-pot' : safe.value > worth ? 'safety-better' : 'pot-unreliable';
        return finishShot(safe.shot, { kind: 'safety', target: safe.shot.first }, safe, why);
      }
      safetyChecked = true;
    }
    if (!choice) {
      // Truly stuck: play towards a legal ball.
      const first = CS.rules[state.game].legalTargets(state, copy)[0];
      const b = copy.ball(first);
      return finishShot({
        angle: Math.atan2(b.y - copy.cue.y, b.x - copy.cue.x), speed: 2,
        declaration: game.declare(state, copy, { first, target: first }), first
      }, { kind: 'safety', target: first }, null, 'stuck');
    }
    const { idea } = choice;
    const why = safetyChecked ? 'pot-over-safety' : choice.expected !== undefined ? 'expected' : 'score';
    return finishShot(choice.shot, { kind: idea.kind, target: idea.target, pocket: idea.pocket, cushions: idea.cushions }, choice, why);
  }

  /* Decision offered to the incoming player after a foul or illegal break. */
  function chooseOption(world, state, levelName, result) {
    const level = LEVELS[levelName] || LEVELS.advanced;
    const sigma = Math.max(level.aim, 0.1) * DEG;
    return CS.ai.games[state.game].chooseOption(world, state, sigma, result);
  }

  Object.assign(CS.ai, { LEVELS, plan, chooseOption, simulate, trace, solve, gaussian });
})(typeof window !== 'undefined' ? window : globalThis);
