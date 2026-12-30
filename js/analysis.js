/* Turns the computer's search data into things a player can look at: predicted
 * paths (from the same physics the game plays on) and plain-language reasons
 * taken from the branch the search actually went down. No DOM here. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});

  const SAMPLE = 0.012;   // metres between stored path points

  /* Play `shot` on a copy of the table and note where everything goes.
   * The speed takes the same trip through the power scale as a real stroke. */
  function predict(world, state, shot) {
    const rules = CS.rules[state.game];
    const copy = world.clone();
    const table = copy.table;
    if (shot.cuePos) copy.place(0, shot.cuePos);
    const after = rules.cloneState(state);
    const rec = rules.createShot(after, copy, shot.declaration || {});
    const speed = CS.powerToSpeed(table, CS.speedToPower(table, shot.speed));
    copy.strike(shot.angle, speed, shot.side || 0, shot.vert || 0);

    const paths = new Map();
    const track = (b) => {
      let p = paths.get(b.n);
      if (!p) paths.set(b.n, (p = { n: b.n, points: [[b.x, b.y]], bounces: [] }));
      return p;
    };
    const last = new Map(copy.balls.map((b) => [b.n, [b.x, b.y]]));
    track(copy.cue);
    const cushions = [];
    const pocketed = [];
    let contact = null;

    for (let t = 0; t < 30 && copy.isMoving(); ) {
      t += copy.step();
      for (const ev of copy.events) {
        rules.record(rec, ev);
        if (ev.type === 'cushion') {
          const path = track(copy.ball(ev.n));
          path.points.push([ev.x, ev.y]);
          path.bounces.push(path.points.length - 1);
          cushions.push({ n: ev.n, x: ev.x, y: ev.y, jaw: !!ev.jaw });
        } else if (ev.type === 'pocket') {
          track(copy.ball(ev.n)).points.push([ev.x, ev.y]);
          pocketed.push({ n: ev.n, pocket: ev.pocket, x: ev.x, y: ev.y });
        } else if (ev.a === 0 || ev.b === 0) {
          if (!contact) {
            const other = ev.a === 0 ? ev.b : ev.a;
            const cue = ev.a === 0 ? [ev.ax, ev.ay] : [ev.bx, ev.by];
            const ball = ev.a === 0 ? [ev.bx, ev.by] : [ev.ax, ev.ay];
            contact = { n: other, cue, ball, at: [(cue[0] + ball[0]) / 2, (cue[1] + ball[1]) / 2] };
            track(copy.ball(0)).points.push(cue);
            track(copy.ball(other)).points.push(ball);
          }
        }
      }
      copy.events.length = 0;
      for (const b of copy.balls) {
        if (!b.active) continue;
        const was = last.get(b.n);
        if (Math.hypot(b.x - was[0], b.y - was[1]) >= SAMPLE) {
          track(b).points.push([b.x, b.y]);
          last.set(b.n, [b.x, b.y]);
        }
      }
    }

    const rest = {};
    for (const n of paths.keys()) {
      const b = copy.ball(n);
      if (!b.active) continue;
      rest[n] = [b.x, b.y];
      paths.get(n).points.push(rest[n]);
    }
    copy.stopAll();
    const outcome = rules.evaluate(after, copy, rec);
    return {
      paths: [...paths.values()], cushions, pocketed, contact, rest,
      outcome: { foul: outcome.foul || null, winner: outcome.winner, continued: !!outcome.continued }
    };
  }

  /* Everything about the table that a recommendation depends on. */
  function stateKey(game) {
    const s = game.state;
    return JSON.stringify([
      game.config.discipline, game.frame, game.shots, s.turn, s.ballInHand, s.on, s.freeBall, s.breakShot,
      game.world.balls.map((b) => (b.active ? [b.n, Math.round(b.x * 1e4), Math.round(b.y * 1e4)] : b.n))
    ]);
  }

  const KINDS = {
    direct: 'Direct pot', bank: 'Bank shot', kick: 'Kick shot', combination: 'Combination',
    carom: 'Cannon off a ball', kiss: 'Kiss shot', safety: 'Safety shot', break: 'Break shot'
  };

  const round = (v) => Math.round(v);

  /* The search's own measure for a candidate, or null if it computed none. */
  function scoreOf(c) {
    if (c.expected !== undefined) return { value: c.expected, label: 'Expected value after error replays' };
    if (c.score !== undefined) return { value: c.score, label: 'Score (position value × pot ease)' };
    if (c.value !== undefined) {
      return { value: c.value, label: c.kind === 'break' ? 'Break trial value' : c.samples ? 'Safety value (averaged over replays)' : 'Safety value' };
    }
    return null;
  }

  /* One sentence per fact that drove the choice. */
  function explain(analysis) {
    const chosen = analysis.selected;
    const all = analysis.candidates;
    const reasons = [];
    if (analysis.why === 'unrecorded') {
      return ['This shot was chosen while the visualizer was off, so its reasons were not recorded.'];
    }
    const score = scoreOf(chosen);
    // Pots that kept the turn, other than the chosen line of play.
    const sameIdea = (c) => c.kind === chosen.kind && c.target === chosen.target && c.pocket === chosen.pocket;
    const others = all.filter((c) => c.kind !== 'safety' && c.kind !== 'break' && c.keeps && !sameIdea(c));
    const bestPot = all.filter((c) => c.kind !== 'safety' && scoreOf(c))
      .sort((a, b) => scoreOf(b).value - scoreOf(a).value)[0];

    switch (analysis.why) {
      case 'break':
        reasons.push(score ? 'Opening break: the best of the break trials.' : 'Opening break: a hard shot into the rack, not scored at this level.');
        if (score) reasons.push('Trials are ranked on keeping the turn, avoiding fouls and leaving the cue ball central.');
        break;
      case 'no-pot':
        reasons.push('Defensive safety: no potting shot was found that keeps the turn.');
        break;
      case 'safety-better':
        reasons.push(`Defensive safety: the best pot found was worth ${round(scoreOf(bestPot).value)}, under this level's mark of ${round(analysis.threshold)} for attempting it, and this safety rates higher.`);
        break;
      case 'pot-unreliable':
        reasons.push('Defensive safety: the best pot failed too often in the error replays.');
        break;
      case 'stuck':
        reasons.push('No legal shot was found in the search, so the computer plays towards a ball it is allowed to hit.');
        break;
      case 'expected':
        reasons.push(others.length
          ? 'Best potting opportunity: the highest expected value once replayed with this level\'s execution error.'
          : 'The only potting line found that keeps the turn.');
        break;
      case 'score':
        reasons.push(others.length
          ? 'Best potting opportunity: the highest score of the pots that keep the turn.'
          : 'The only potting line found that keeps the turn.');
        break;
      case 'pot-over-safety':
        reasons.push('The pot was below the usual mark, but no safety found was better, so it is still played.');
        break;
      default:
        break;
    }

    if (chosen.foul) reasons.push(`Warning: as planned, this is a foul (${chosen.foul}).`);
    else if (chosen.kind === 'safety' && analysis.why !== 'stuck') reasons.push('Legal as planned: no foul.');
    if (chosen.reliability !== undefined && chosen.kind !== 'safety') {
      reasons.push(`Kept the turn in ${round(chosen.reliability * chosen.samples)} of ${chosen.samples} replays with execution error.`);
    }
    if (chosen.lookAhead > 0) reasons.push('Looked ahead: a follow-on pot is available from where the cue ball finishes.');
    // An easier pot passed over because it leaves a worse position.
    const easier = others.filter((c) => c.ease > chosen.ease && c.value < chosen.value)[0];
    if (easier && chosen.kind !== 'safety') reasons.push('Better position for the next shot than an easier pot that was also available.');
    if (chosen.cushions > 0) reasons.push(`Successful ${chosen.cushions}-cushion ${chosen.kind === 'kick' ? 'kick' : 'bank'} route.`);
    return reasons;
  }

  /* The best version of each different idea, chosen first, strongest next.
   * Shots the rules rejected are kept only if nothing else from that idea worked. */
  function alternatives(analysis, limit = 8) {
    const chosen = analysis.selected;
    const keyOf = (c) => (c.kind === 'safety' || c.kind === 'break'
      ? `${c.kind}:${c.target}` : `${c.kind}:${c.target}:${c.pocket}:${c.cushions}`);
    const rank = (c) => {
      const s = scoreOf(c);
      return (c.expected !== undefined ? 3e6 : c.keeps ? 2e6 : c.kind === 'safety' && !c.foul ? 1e6 : 0) + (s ? s.value : -5000);
    };
    const best = new Map();
    for (const c of analysis.candidates) {
      const key = keyOf(c);
      if (c !== chosen && (!best.has(key) || rank(c) > rank(best.get(key)))) best.set(key, c);
    }
    best.delete(keyOf(chosen));
    const pots = [], safeties = [];
    for (const c of [...best.values()].sort((a, b) => rank(b) - rank(a))) {
      (c.kind === 'safety' ? safeties : pots).push(c);
    }
    // Keep room for both sorts when both were searched.
    const keep = Math.min(safeties.length, Math.max(3, limit - pots.length));
    return [...pots.slice(0, limit - keep), ...safeties.slice(0, keep)];
  }

  CS.analysis = { predict, stateKey, explain, alternatives, scoreOf, KINDS };
})(typeof window !== 'undefined' ? window : globalThis);
