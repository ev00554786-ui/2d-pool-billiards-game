/* Snooker strategy: break building (red, high colour, red...), position, and
 * safety play that sends the cue ball to baulk or snookers the opponent. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  CS.ai = CS.ai || {};
  CS.ai.games = CS.ai.games || {};

  const rules = () => CS.rules.snooker;
  const geo = () => CS.ai.geometry;

  /* With a colour on, or a free ball, each ball is its own nomination. */
  function targets(state, world) {
    return rules().legalTargets(state, world);
  }

  /* How good is the table for whoever is to play, 0..1, favouring big colours. */
  function position(world, state, sigma) {
    const on = rules().legalTargets(state, world);
    if (state.on !== 'colour') return geo().bestChance(world, on, sigma);
    let best = 0;
    for (const n of on) {
      best = Math.max(best, geo().bestChance(world, [n], sigma) * (0.4 + (0.6 * rules().value(n)) / 7));
    }
    return best;
  }

  const game = {
    safetyThreshold: 45,
    targets,

    ideas(world, state, options, kinds) {
      const on = targets(state, world);
      // Each target must also be the ball struck first (a nomination cannot be
      // satisfied through another ball), except among the reds.
      let ideas;
      if (state.on === 'red' && !state.freeBall) ideas = geo().candidates(world, on, on, kinds, options);
      else ideas = on.flatMap((n) => geo().candidates(world, [n], [n], { ...kinds, combination: false, carom: false }, options));
      // Prefer the more valuable colour when chances are similar.
      return ideas.sort((a, b) => b.p * (6 + rules().value(b.target)) - a.p * (6 + rules().value(a.target)));
    },

    declare(state, world, idea) {
      return rules().declarationNeeded(state) ? { ball: idea.first } : {};
    },

    position,

    value(out, me, sigma) {
      const { outcome, state, world } = out;
      if (outcome.winner !== null) return outcome.winner === me ? 1000 : -1000;
      if (outcome.respottedBlack) return 0;
      if (outcome.foul) return -60 - outcome.penalty * 14 - (state.ballInHand ? 30 : 0);
      if (outcome.continued) {
        return 45 + outcome.points * 13 + 80 * position(world, state, sigma);
      }
      // Turn passes: judge what is left for the opponent.
      const on = rules().legalTargets(state, world);
      let value = 40 - 130 * geo().bestChance(world, on, sigma);
      if (rules().isSnookered(state, world)) value += 55;
      // Distance from the balls on and a cue ball near a cushion make life hard.
      const cue = world.cue;
      const table = world.table;
      let nearest = 4;
      for (const n of on) {
        const b = world.ball(n);
        nearest = Math.min(nearest, Math.hypot(b.x - cue.x, b.y - cue.y));
      }
      const rail = Math.min(cue.x, table.W - cue.x, cue.y, table.H - cue.y);
      value += nearest * 8 + Math.max(0, 0.15 - rail) * 80;
      if (state.on === 'red' && cue.x < table.headX) value += 14;
      return value;
    },

    *opening() {
      return null; // the break-off is a safety shot and is searched like one
    },

    chooseOption(world, state, sigma, result) {
      const mine = position(world, state, sigma);
      if (result && result.miss && mine < 0.45) return 'replace';
      if (!state.freeBall && mine < 0.2) return 'again';
      return 'play';
    }
  };

  CS.ai.games.snooker = game;
})(typeof window !== 'undefined' ? window : globalThis);
