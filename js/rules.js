/* American 8-ball rules. Pure functions over a small state object. */
(function (root) {
  'use strict';
  const Pool = (root.Pool = root.Pool || {});
  const { groupOf } = Pool;

  const otherGroup = (g) => (g === 'solids' ? 'stripes' : 'solids');

  function createState(breaker = 0, callPocket = true) {
    return {
      turn: breaker,
      groups: [null, null],
      breakShot: true,
      ballInHand: true,
      kitchen: true,      // ball in hand restricted to behind the head string
      callPocket,         // must the 8-ball pocket be called?
      winner: null
    };
  }

  /* Object balls of a group still on the table. */
  function remaining(world, group) {
    return world.balls.filter((b) => b.active && groupOf(b.n) === group).map((b) => b.n);
  }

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

  /* Call before the cue strikes; feed it every physics event afterwards. */
  function createShot(state, world, calledPocket = null) {
    return {
      wasOnEight: isOnEight(state, world),
      calledPocket,
      kitchen: state.kitchen && !state.breakShot,
      firstHitInKitchen: false,
      firstHit: null,
      pocketed: [],
      railAfterContact: false,
      railBalls: new Set()
    };
  }

  function record(shot, ev) {
    if (ev.type === 'ball') {
      if (shot.firstHit === null && (ev.a === 0 || ev.b === 0)) {
        shot.firstHit = ev.a === 0 ? ev.b : ev.a;
        // Ball in hand behind the line: the cue ball must leave the kitchen first.
        const object = ev.a === 0 ? ev.bx : ev.ax;
        const cue = ev.a === 0 ? ev.ax : ev.bx;
        shot.firstHitInKitchen = object <= Pool.config.HEAD_X && cue <= Pool.config.HEAD_X;
      }
    } else if (ev.type === 'cushion') {
      if (ev.n !== 0) shot.railBalls.add(ev.n);
      if (shot.firstHit !== null) shot.railAfterContact = true;
    } else if (ev.type === 'pocket') {
      shot.pocketed.push({ n: ev.n, pocket: ev.pocket });
    }
  }

  /* Decide the result of a finished shot and update `state` in place. */
  function evaluate(state, shot) {
    const shooter = state.turn;
    const opponent = 1 - shooter;
    const scratch = shot.pocketed.some((p) => p.n === 0);
    const objects = shot.pocketed.filter((p) => p.n !== 0);
    const eight = objects.find((p) => p.n === 8);
    const result = {
      shooter,
      foul: null,
      winner: null,
      winReason: null,
      continued: false,
      assigned: null,
      spotEight: false,
      illegalBreak: false,
      pocketed: shot.pocketed
    };

    const pass = () => { state.turn = opponent; };
    state.ballInHand = false;
    state.kitchen = false;

    if (state.breakShot) {
      state.breakShot = false;
      if (scratch) result.foul = 'Scratch on the break';
      else if (shot.firstHit === null) result.foul = 'The break missed the rack';
      if (eight) result.spotEight = true;

      if (result.foul) {
        pass();
        state.ballInHand = true;
        state.kitchen = true;
      } else if (objects.length === 0 && shot.railBalls.size < 4) {
        result.illegalBreak = true;
        pass();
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
      result.foul = first === 8 ? 'Hit the 8-ball before your group was cleared' : "Hit the opponent's ball first";
    } else if (objects.length === 0 && !shot.railAfterContact) {
      result.foul = 'No ball reached a rail after contact';
    }

    if (eight) {
      let lost = null;
      if (!shot.wasOnEight) lost = 'The 8-ball was pocketed too early';
      else if (result.foul) lost = scratch ? 'Scratched while shooting the 8-ball' : 'Fouled while pocketing the 8-ball';
      else if (state.callPocket && shot.calledPocket !== null && eight.pocket !== shot.calledPocket) {
        lost = 'The 8-ball went into the wrong pocket';
        result.wrongPocket = { called: shot.calledPocket, entered: eight.pocket };
      }
      result.winner = lost ? opponent : shooter;
      result.winReason = lost || 'The 8-ball was pocketed legally';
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

  Pool.rules = { createState, createShot, record, evaluate, legalTargets, remaining, isOnEight };
})(typeof window !== 'undefined' ? window : globalThis);
