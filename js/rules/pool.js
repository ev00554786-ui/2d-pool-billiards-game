/* American 8-ball (WPA): setup, legal shots, fouls, win detection.
 * Pure logic over a small state object; no DOM. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  CS.rules = CS.rules || {};

  const table = () => CS.tables.pool;
  const groupOf = (n) => (n >= 1 && n <= 7 ? 'solids' : n >= 9 && n <= 15 ? 'stripes' : null);
  const otherGroup = (g) => (g === 'solids' ? 'stripes' : 'solids');
  // Pocket ids are 0..5, so 0 is a real call.
  const isPocket = (id) => table().pockets.some((p) => p.id === id);

  /* Standard rack: 8 in the middle, one solid and one stripe in the back corners. */
  function createWorld(random = Math.random) {
    const t = table();
    const shuffle = (list) => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    };
    const solids = shuffle([1, 2, 3, 4, 5, 6, 7]);
    const stripes = shuffle([9, 10, 11, 12, 13, 14, 15]);
    const corners = shuffle([solids.pop(), stripes.pop()]);
    const rest = shuffle([...solids, ...stripes]);
    const slots = new Array(15);
    slots[4] = 8;
    slots[10] = corners[0];
    slots[14] = corners[1];
    for (let i = 0; i < 15; i++) if (slots[i] === undefined) slots[i] = rest.pop();

    const balls = [CS.createBall(0, t.headX, t.H / 2)];
    const gap = 2 * t.R + 0.00006;
    const jitter = () => (random() - 0.5) * 0.00004;
    let k = 0;
    for (let row = 0; row < 5; row++) {
      for (let i = 0; i <= row; i++) {
        balls.push(CS.createBall(
          slots[k++],
          t.footX + row * gap * 0.866026 + jitter(),
          t.H / 2 + (i - row / 2) * gap + jitter()
        ));
      }
    }
    return new CS.World(t, balls);
  }

  function createState({ breaker = 0, callPocket = true } = {}) {
    return {
      game: 'pool',
      turn: breaker,
      groups: [null, null],
      breakShot: true,
      ballInHand: true,
      kitchen: true,      // ball in hand restricted to behind the head string
      callPocket,         // must the 8-ball pocket be called?
      winner: null
    };
  }

  const cloneState = (s) => ({ ...s, groups: s.groups.slice() });

  /* Object balls of a group still on the table. */
  const remaining = (world, group) =>
    world.balls.filter((b) => b.active && groupOf(b.n) === group).map((b) => b.n);

  function isOnEight(state, world, player = state.turn) {
    const g = state.groups[player];
    return !!g && remaining(world, g).length === 0;
  }

  /* Balls the player may legally contact first. */
  function legalTargets(state, world, player = state.turn) {
    const onTable = world.balls.filter((b) => b.active && b.n !== 0).map((b) => b.n);
    if (state.breakShot) return onTable;
    const g = state.groups[player];
    if (!g) return onTable.filter((n) => n !== 8);
    const mine = remaining(world, g);
    return mine.length ? mine : [8];
  }

  /* What must be declared before the next shot. */
  function declarationNeeded(state, world) {
    return state.callPocket && !state.breakShot && isOnEight(state, world) ? 'pocket' : null;
  }

  const placementZone = (state) => (state.kitchen ? 'kitchen' : 'any');

  /* Call before the cue strikes; feed it every physics event afterwards. */
  function createShot(state, world, declaration = {}) {
    return {
      wasOnEight: isOnEight(state, world),
      calledPocket: declaration.pocket ?? null,
      kitchen: state.ballInHand && state.kitchen && !state.breakShot,
      cueLeftKitchen: false,
      firstHit: null,
      firstHitInKitchen: false,
      pocketed: [],
      railAfterContact: false,
      railBalls: new Set()
    };
  }

  function record(shot, ev) {
    const headX = table().headX;
    if (ev.type === 'ball') {
      if (shot.firstHit === null && (ev.a === 0 || ev.b === 0)) {
        shot.firstHit = ev.a === 0 ? ev.b : ev.a;
        const object = ev.a === 0 ? ev.bx : ev.ax;
        const cue = ev.a === 0 ? ev.ax : ev.bx;
        shot.firstHitInKitchen = !shot.cueLeftKitchen && object <= headX && cue <= headX;
      }
    } else if (ev.type === 'cushion') {
      if (ev.n !== 0) shot.railBalls.add(ev.n);
      else if (ev.x > headX) shot.cueLeftKitchen = true;
      if (shot.firstHit !== null) shot.railAfterContact = true;
    } else if (ev.type === 'pocket') {
      shot.pocketed.push({ n: ev.n, pocket: ev.pocket });
    }
  }

  /* Decide the result of a finished shot; updates `state` and `world` in place. */
  function evaluate(state, world, shot) {
    const shooter = state.turn;
    const opponent = 1 - shooter;
    const scratch = shot.pocketed.some((p) => p.n === 0);
    const objects = shot.pocketed.filter((p) => p.n !== 0);
    const eight = objects.find((p) => p.n === 8);
    const result = {
      shooter,
      foul: null,
      winner: null,
      reason: null,
      continued: false,
      assigned: null,
      spotted: [],
      illegalBreak: false,
      wrongPocket: null,
      options: null,
      pocketed: shot.pocketed
    };

    const pass = () => { state.turn = opponent; };
    state.ballInHand = false;
    state.kitchen = false;

    if (state.breakShot) {
      state.breakShot = false;
      if (scratch) result.foul = 'Scratch on the break';
      else if (shot.firstHit === null) result.foul = 'The break missed the rack';
      if (eight) {
        world.spot8();
        result.spotted.push(8);
      }

      if (result.foul) {
        pass();
        state.ballInHand = true;
        state.kitchen = true;
      } else if (objects.length === 0 && shot.railBalls.size < 4) {
        result.illegalBreak = true;
        pass();
        result.options = [
          { id: 'accept', label: 'Play the table as it lies' },
          { id: 'rerack', label: 'Re-rack and break' },
          { id: 'rebreak', label: 'Make them break again' }
        ];
      } else if (objects.length > 0) {
        result.continued = true;
      } else {
        pass();
      }
      return result;
    }

    let group = state.groups[shooter];
    const first = shot.firstHit;

    if (scratch) result.foul = 'Scratch: the cue ball was pocketed';
    else if (first === null) result.foul = 'No ball was hit';
    else if (shot.kitchen && shot.firstHitInKitchen) result.foul = 'From behind the line, a ball beyond it must be played';
    else if (shot.wasOnEight && first !== 8) result.foul = 'You must hit the 8-ball first';
    else if (!shot.wasOnEight && !group && first === 8) result.foul = 'The 8-ball cannot be hit first on an open table';
    else if (!shot.wasOnEight && group && groupOf(first) !== group) {
      result.foul = first === 8 ? 'The 8-ball was hit before your group was cleared' : "The opponent's ball was hit first";
    } else if (objects.length === 0 && !shot.railAfterContact) {
      result.foul = 'No ball reached a rail after contact';
    }

    if (eight) {
      let lost = null;
      if (!shot.wasOnEight) lost = 'The 8-ball was pocketed too early';
      else if (result.foul) lost = scratch ? 'Scratched while pocketing the 8-ball' : 'Fouled while pocketing the 8-ball';
      else if (state.callPocket && !isPocket(shot.calledPocket)) lost = 'The 8-ball was pocketed without calling a pocket';
      else if (state.callPocket && eight.pocket !== shot.calledPocket) {
        lost = 'The 8-ball went into the wrong pocket';
        result.wrongPocket = { called: shot.calledPocket, entered: eight.pocket };
      }
      result.winner = lost ? opponent : shooter;
      result.reason = lost || 'The 8-ball was pocketed legally';
      state.winner = result.winner;
      return result;
    }

    if (!group && !result.foul && objects.length) {
      group = groupOf(objects[0].n);
      state.groups[shooter] = group;
      state.groups[opponent] = otherGroup(group);
      result.assigned = group;
    }

    if (result.foul) {
      pass();
      state.ballInHand = true;
    } else if (group && objects.some((p) => groupOf(p.n) === group)) {
      result.continued = true;
    } else {
      pass();
    }
    return result;
  }

  /* Apply the incoming player's choice after an illegal break.
   * Returns 'rack' when a new rack is needed (state.turn says who breaks). */
  function choose(state, world, option) {
    if (option === 'rerack') return 'rack';
    if (option === 'rebreak') {
      state.turn = 1 - state.turn;
      return 'rack';
    }
    return 'play';
  }

  CS.World.prototype.spot8 = function () {
    const t = this.table;
    let pos = null;
    for (let x = t.footX; x < t.W - t.R && !pos; x += t.R / 6) {
      if (this.canPlace(x, t.H / 2, 'any', 8)) pos = { x, y: t.H / 2 };
    }
    this.place(8, pos || this.findPlace(t.footX, t.H / 2, 'any', 8));
  };

  CS.rules.pool = {
    createWorld, createState, cloneState, legalTargets, declarationNeeded, placementZone,
    createShot, record, evaluate, choose, remaining, isOnEight, groupOf
  };
})(typeof window !== 'undefined' ? window : globalThis);
