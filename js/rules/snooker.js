/* Snooker (WPBSA): setup, ball on, scoring, fouls, free ball, miss, respotting
 * and frame end. Balls: 0 cue, 1-15 reds, 16 yellow ... 21 black. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  CS.rules = CS.rules || {};

  const table = () => CS.tables.snooker;
  const YELLOW = 16, GREEN = 17, BROWN = 18, BLUE = 19, PINK = 20, BLACK = 21;
  const COLOURS = [YELLOW, GREEN, BROWN, BLUE, PINK, BLACK];
  const NAMES = ['cue ball', ...Array(15).fill('red'), 'yellow', 'green', 'brown', 'blue', 'pink', 'black'];

  const isRed = (n) => n >= 1 && n <= 15;
  const value = (n) => (isRed(n) ? 1 : n >= YELLOW ? n - 14 : 0);

  function spots() {
    const t = table();
    return {
      [YELLOW]: { x: t.headX, y: t.H / 2 + t.dRadius },
      [GREEN]: { x: t.headX, y: t.H / 2 - t.dRadius },
      [BROWN]: { x: t.headX, y: t.H / 2 },
      [BLUE]: { x: t.W / 2, y: t.H / 2 },
      [PINK]: { x: t.W * 0.75, y: t.H / 2 },
      [BLACK]: { x: t.W - 0.324, y: t.H / 2 }
    };
  }

  function createWorld(random = Math.random) {
    const t = table();
    const s = spots();
    const balls = [CS.createBall(0, t.headX - 0.1, t.H / 2 + t.dRadius * 0.6)];
    const gap = 2 * t.R + 0.00006;
    const jitter = () => (random() - 0.5) * 0.00004;
    const apex = s[PINK].x + 2 * t.R + 0.001;
    let n = 1;
    for (let row = 0; row < 5; row++) {
      for (let i = 0; i <= row; i++) {
        balls.push(CS.createBall(
          n++,
          apex + row * gap * 0.866026 + jitter(),
          t.H / 2 + (i - row / 2) * gap + jitter()
        ));
      }
    }
    for (const c of COLOURS) balls.push(CS.createBall(c, s[c].x, s[c].y));
    return new CS.World(t, balls);
  }

  function createState({ breaker = 0 } = {}) {
    return {
      game: 'snooker',
      turn: breaker,
      scores: [0, 0],
      on: 'red',            // 'red', 'colour' (after a red) or 'sequence'
      breakScore: 0,
      highBreak: [0, 0],
      ballInHand: true,
      freeBall: false,
      respottedBlack: false,
      winner: null
    };
  }

  const cloneState = (s) => ({ ...s, scores: s.scores.slice(), highBreak: s.highBreak.slice() });

  const redsLeft = (world) => world.balls.filter((b) => b.active && isRed(b.n)).length;
  const lowestColour = (world) => COLOURS.find((c) => world.ball(c).active) ?? null;

  /* The ball(s) "on", ignoring any free ball. */
  function ballsOn(state, world) {
    if (state.on === 'red' && redsLeft(world)) {
      return world.balls.filter((b) => b.active && isRed(b.n)).map((b) => b.n);
    }
    if (state.on === 'colour') return COLOURS.filter((c) => world.ball(c).active);
    const low = lowestColour(world);
    return low === null ? [] : [low];
  }

  /* Balls that may be played first. */
  function legalTargets(state, world) {
    if (state.freeBall) return world.balls.filter((b) => b.active && b.n !== 0).map((b) => b.n);
    return ballsOn(state, world);
  }

  const declarationNeeded = (state) => (state.freeBall || state.on === 'colour' ? 'ball' : null);
  const placementZone = () => 'd';

  function onValue(state, world, nomination) {
    if (state.on === 'red' && redsLeft(world)) return 1;
    if (state.on === 'colour') return nomination ? value(nomination) : 0;
    return value(lowestColour(world) ?? BLACK);
  }

  function pointsRemaining(state, world) {
    const reds = redsLeft(world);
    if (state.on === 'colour') return reds * 8 + 7 + 27;
    if (reds) return reds * 8 + 27;
    return COLOURS.filter((c) => world.ball(c).active).reduce((sum, c) => sum + value(c), 0);
  }

  /* Snookered: no ball on can be hit on both of its extreme edges. */
  function isSnookered(state, world) {
    const cue = world.cue;
    const R = world.table.R;
    const on = ballsOn(state, world);
    const clear = (angle, dist) => world.balls.every((b) => {
      if (!b.active || b.n === 0 || on.includes(b.n)) return true;
      const dx = Math.cos(angle), dy = Math.sin(angle);
      let along = (b.x - cue.x) * dx + (b.y - cue.y) * dy;
      along = Math.max(0, Math.min(dist, along));
      return Math.hypot(cue.x + dx * along - b.x, cue.y + dy * along - b.y) >= 2 * R - 0.0004;
    });
    return !on.some((n) => {
      const ball = world.ball(n);
      const d = Math.hypot(ball.x - cue.x, ball.y - cue.y);
      const base = Math.atan2(ball.y - cue.y, ball.x - cue.x);
      const edge = Math.asin(Math.min(1, (2 * R) / d)) * 0.995;
      const reach = Math.sqrt(Math.max(0, d * d - 4 * R * R));
      return clear(base - edge, reach) && clear(base + edge, reach);
    });
  }

  function createShot(state, world, declaration = {}) {
    const nomination = declarationNeeded(state) ? declaration.ball ?? null : null;
    return {
      nomination,
      on: state.on,
      inHand: state.ballInHand,
      firstHit: null,
      pocketed: [],
      couldSee: !isSnookered(state, world),
      before: world.balls.map((b) => ({ n: b.n, x: b.x, y: b.y, active: b.active }))
    };
  }

  function record(shot, ev) {
    if (ev.type === 'ball') {
      if (shot.firstHit === null && (ev.a === 0 || ev.b === 0)) shot.firstHit = ev.a === 0 ? ev.b : ev.a;
    } else if (ev.type === 'pocket') {
      shot.pocketed.push({ n: ev.n, pocket: ev.pocket });
    }
  }

  /* Return a colour to its spot, or the best free place (WPBSA Section 3, Rule 7). */
  function respot(world, colour) {
    const s = spots();
    const free = (p) => world.canPlace(p.x, p.y, 'any', colour);
    let pos = free(s[colour]) ? s[colour] : null;
    if (!pos) pos = [BLACK, PINK, BLUE, BROWN, GREEN, YELLOW].map((c) => s[c]).find(free) || null;
    const t = world.table;
    // All spots taken: as near its own spot as possible, towards the top cushion.
    for (let x = s[colour].x; !pos && x < t.W - t.R; x += 0.002) {
      if (free({ x, y: s[colour].y })) pos = { x, y: s[colour].y };
    }
    world.place(colour, pos || world.findPlace(s[colour].x, s[colour].y, 'any', colour));
  }

  /* Decide the result of a finished stroke; updates `state` and `world` in place. */
  function evaluate(state, world, shot) {
    const shooter = state.turn;
    const opponent = 1 - shooter;
    const { nomination, firstHit } = shot;
    const free = state.freeBall;
    const cuePotted = shot.pocketed.some((p) => p.n === 0);
    const objects = shot.pocketed.filter((p) => p.n !== 0).map((p) => p.n);

    // Work out what was on before the stroke, from the balls then on the table.
    const redsBefore = shot.before.filter((b) => b.active && isRed(b.n)).length;
    const phase = state.on === 'red' && !redsBefore ? 'sequence' : state.on;
    const sequenceBall = COLOURS.find((c) => shot.before.find((b) => b.n === c).active) ?? null;
    const on = phase === 'red' ? shot.before.filter((b) => b.active && isRed(b.n)).map((b) => b.n)
      : phase === 'colour' ? (free ? [] : [nomination])
        : [sequenceBall];
    const worth = phase === 'red' ? 1 : phase === 'colour' ? value(nomination) || 7 : value(sequenceBall);

    const result = {
      shooter, foul: null, penalty: 0, points: 0, winner: null, reason: null, continued: false,
      respotted: [], options: null, miss: false, before: shot.before, onBefore: shot.on, inHandBefore: shot.inHand, pocketed: shot.pocketed,
      freeBallAwarded: false, respottedBlack: false
    };

    const mustHit = free ? [nomination] : on;
    const mayPot = free ? [nomination, ...on] : on;
    const involved = [];
    if (firstHit === null) result.foul = 'The cue ball missed every ball';
    else if (!mustHit.includes(firstHit)) {
      result.foul = nomination === null && phase === 'colour'
        ? 'No colour was nominated'
        : `The ${NAMES[firstHit]} was hit first`;
      involved.push(firstHit);
    }
    const wrong = objects.filter((n) => !mayPot.includes(n));
    if (wrong.length) {
      result.foul = result.foul || `The ${NAMES[wrong[0]]} was potted`;
      involved.push(...wrong);
    }
    if (cuePotted) result.foul = result.foul || 'The cue ball was potted';

    state.freeBall = false;
    state.ballInHand = false;

    const colourPotted = objects.filter((n) => !isRed(n));
    const putBack = (list) => {
      for (const c of list) {
        respot(world, c);
        result.respotted.push(c);
      }
    };

    if (result.foul) {
      result.penalty = Math.max(4, worth, ...involved.map(value));
      state.scores[opponent] += result.penalty;
      state.breakScore = 0;
      putBack(colourPotted);
      if (cuePotted) {
        world.place(0, world.findPlace(table().headX - 0.1, table().H / 2 + 0.15, 'd', 0));
        state.ballInHand = true;
      }
      state.turn = opponent;
      state.on = redsLeft(world) ? 'red' : 'sequence';
    } else {
      let points = 0;
      if (phase === 'red') {
        points = objects.filter((n) => isRed(n) || (free && n === nomination)).length;
      } else if (objects.includes(on[0]) || (free && objects.includes(nomination))) {
        points = worth;
      }
      result.points = points;

      if (points) {
        result.continued = true;
        state.scores[shooter] += points;
        state.breakScore += points;
        state.highBreak[shooter] = Math.max(state.highBreak[shooter], state.breakScore);
        if (phase === 'red') {
          if (free) putBack(colourPotted);
          state.on = 'colour';
        } else if (phase === 'colour') {
          putBack(colourPotted);
          state.on = redsLeft(world) ? 'red' : 'sequence';
        } else {
          // A potted free ball goes back; the ball on stays down.
          if (free && nomination !== on[0]) putBack(colourPotted.filter((c) => c === nomination));
          state.on = 'sequence';
        }
      } else {
        state.breakScore = 0;
        state.turn = opponent;
        state.on = redsLeft(world) ? 'red' : 'sequence';
      }
    }

    // Frame end: once only the black is left, the first pot or foul settles it.
    const onlyBlack = phase === 'sequence' && sequenceBall === BLACK && !free;
    const cleared = lowestColour(world) === null;
    if (cleared || (onlyBlack && (result.foul || result.points))) {
      if (state.scores[0] === state.scores[1]) {
        world.place(BLACK, spots()[BLACK]);
        world.place(0, world.findPlace(table().headX - 0.1, table().H / 2, 'd', 0));
        state.on = 'sequence';
        state.ballInHand = true;
        state.respottedBlack = true;
        state.turn = Math.random() < 0.5 ? 0 : 1; // toss for the first stroke
        state.breakScore = 0;
        result.respottedBlack = true;
        result.continued = false;
      } else {
        result.winner = state.winner = state.scores[0] > state.scores[1] ? 0 : 1;
        result.reason = `Frame ${state.scores[0]}-${state.scores[1]}`;
      }
      return result;
    }

    if (result.foul) {
      // Free ball when the foul leaves the incoming player snookered.
      if (!state.ballInHand && isSnookered(state, world)) {
        state.freeBall = result.freeBallAwarded = true;
      }
      result.options = [
        { id: 'play', label: 'Play from here' },
        { id: 'again', label: 'Make them play again' }
      ];
      const lead = Math.abs(state.scores[0] - state.scores[1]);
      const failedToHit = firstHit === null || !mustHit.includes(firstHit);
      if (failedToHit && shot.couldSee && !free && !cuePotted && lead <= pointsRemaining(state, world)) {
        result.miss = true;
        result.options.push({ id: 'replace', label: 'Miss: put the balls back' });
      }
    }
    return result;
  }

  /* The non-offender's choice after a foul. */
  function choose(state, world, option, result) {
    if (option === 'again' || option === 'replace') {
      state.turn = 1 - state.turn;
      state.freeBall = false;
      if (option === 'replace' && result) {
        for (const p of result.before) {
          const b = world.ball(p.n);
          Object.assign(b, { x: p.x, y: p.y, active: p.active, dirty: true });
        }
        // The offender is on whatever they were on before the missed stroke.
        state.on = result.onBefore;
        state.ballInHand = !!result.inHandBefore;
      }
    }
    return 'play';
  }

  CS.rules.snooker = {
    createWorld, createState, cloneState, legalTargets, declarationNeeded, placementZone,
    createShot, record, evaluate, choose, ballsOn, onValue, pointsRemaining, redsLeft,
    lowestColour, isSnookered, respot, spots, value, isRed, NAMES, COLOURS
  };
})(typeof window !== 'undefined' ? window : globalThis);
