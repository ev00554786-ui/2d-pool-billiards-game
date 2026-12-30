/* 8-ball strategy: what to pot, what a result is worth, and the break. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  CS.ai = CS.ai || {};
  CS.ai.games = CS.ai.games || {};

  const rules = () => CS.rules.pool;
  const geo = () => CS.ai.geometry;

  /* Balls whose potting keeps the turn. */
  function targets(state, world) {
    return rules().legalTargets(state, world);
  }

  function position(world, state, sigma, player = state.turn) {
    return geo().bestChance(world, rules().legalTargets(state, world, player), sigma);
  }

  const game = {
    safetyThreshold: 70,
    targets,

    ideas(world, state, options, kinds) {
      const legal = targets(state, world);
      return geo().candidates(world, legal, legal, kinds, options);
    },

    declare(state, world, idea) {
      if (rules().declarationNeeded(state, world) !== 'pocket') return {};
      return { pocket: idea.pocket !== undefined ? idea.pocket : 0 };
    },

    position,

    value(out, me, sigma) {
      const { outcome, state, world } = out;
      if (outcome.winner !== null) return outcome.winner === me ? 1000 : -1000;
      let value = 0;
      if (outcome.foul) value -= 160;
      else if (outcome.illegalBreak) value -= 60;
      if (outcome.continued) {
        const next = position(world, state, sigma, me);
        const mine = rules().legalTargets(state, world, me);
        value += 100 + 70 * next - mine.length * 2;
      } else {
        const opponent = 1 - me;
        const theirs = rules().legalTargets(state, world, opponent);
        const threat = outcome.foul
          ? 0.6 // ball in hand: they will have something
          : geo().bestChance(world, theirs, sigma);
        value -= 110 * threat;
        if (!outcome.foul && !geo().canSee(world, theirs)) value += 45;
      }
      return value;
    },

    /* A hard break, tried a few ways and the best of them chosen. */
    *opening(world, state, level, clock, trials) {
      if (!state.breakShot) return null;
      const table = world.table;
      const apex = world.balls.filter((b) => b.n !== 0).reduce((a, b) => (b.x < a.x ? b : a));
      const tries = level.robust ? level.robust * 3 : 1;
      let best = null;
      for (let i = 0; i < tries; i++) {
        const side = i % 2 ? 1 : -1;
        const y = table.H / 2 + side * (level.robust ? 0.03 + 0.04 * (i % 6) : 0.05 + Math.random() * 0.18);
        const cuePos = { x: table.headX - 0.01, y };
        const shot = {
          angle: Math.atan2(apex.y - y, apex.x - cuePos.x) + ((i % 3) - 1) * 0.004,
          speed: table.physics.maxSpeed * (0.92 + 0.02 * (i % 4)),
          side: 0, vert: i % 4 === 3 ? -0.15 : 0.05, cuePos, declaration: {}
        };
        if (!level.robust) return shot;
        const copy = world.clone();
        Object.assign(copy.cue, cuePos);
        const out = CS.ai.simulate(copy, state, shot);
        const value = (out.outcome.foul ? -100 : 0) + (out.outcome.illegalBreak ? -50 : 0) +
          (out.outcome.continued ? 100 : 0) - Math.abs(out.world.cue.x - table.W / 2) * 10;
        if (trials) trials.push({ shot, value, out });
        if (!best || value > best.value) best = { shot, value };
        yield;
        if (i > 8 && clock() > level.maxMs * 0.6) break;
      }
      return best.shot;
    },

    chooseOption(world, state, sigma) {
      // After an illegal break: play the table if it offers something.
      return position(world, state, sigma) > 0.35 ? 'accept' : 'rerack';
    }
  };

  CS.ai.games.pool = game;
})(typeof window !== 'undefined' ? window : globalThis);
