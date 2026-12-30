/* The shot visualizer's side of the game: viewing modes, the computer's plan,
 * recommendations for human players and the overlay that draws them. It only
 * observes the search; the computer plays the same way whether it is on or not. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const G = CS.Game.prototype;
  const A = () => CS.analysis;

  const VIEW_MODES = ['normal', 'visual', 'tutorial'];
  const ADVICE_LEVEL = 'champion';     // recommendations use the strongest search

  const shotOf = (s) => ({
    angle: s.angle, speed: s.speed, side: s.side || 0, vert: s.vert || 0,
    declaration: { ...(s.declaration || {}) }, cuePos: s.cuePos ? { x: s.cuePos.x, y: s.cuePos.y } : null
  });

  /* A decision made at this table position: what will be played, what the search
   * had in mind, and why. Predictions are computed once and cached. */
  function makePlan(world, state, analysis, stroke) {
    const snapshot = { world: world.clone(), state: CS.rules[state.game].cloneState(state) };
    const shot = shotOf(stroke);
    const predicted = A().predict(snapshot.world, snapshot.state, shot);
    let intended = null;
    if (stroke !== analysis.selected) {
      const ideal = A().predict(snapshot.world, snapshot.state, shotOf(analysis.selected));
      if (differs(ideal, predicted, world.table.R)) intended = ideal;
    }
    return {
      analysis, shot, predicted, intended, snapshot,
      reasons: A().explain(analysis),
      alternatives: A().alternatives(analysis)
    };
  }

  /* Would a player see a difference between these two predictions? */
  function differs(a, b, R) {
    const sunk = (p) => p.pocketed.map((d) => `${d.n}:${d.pocket}`).sort().join();
    if (sunk(a) !== sunk(b)) return true;
    const balls = new Set([...Object.keys(a.rest), ...Object.keys(b.rest)]);
    for (const n of balls) {
      const p = a.rest[n], q = b.rest[n];
      if (!p || !q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 3 * R) return true;
    }
    return false;
  }

  /* A move chosen while nothing was recorded: its path can still be shown, its reasons cannot. */
  function unrecorded(level, move) {
    const selected = { ...move, first: move.target };
    return { level, why: 'unrecorded', candidates: [selected], selected };
  }

  /* Predicted paths for an alternative, computed the first time it is drawn. */
  function pathsFor(plan, candidate) {
    if (!candidate.predicted) {
      candidate.predicted = A().predict(plan.snapshot.world, plan.snapshot.state, shotOf(candidate));
    }
    return candidate.predicted;
  }

  /* ---------- Overlay ---------- */

  const CUE = '#ffffff', CUE_REBOUND = '#5fd8ff', OBJECT = '#ffd166', OBJECT_REBOUND = '#ff8a5b',
    OTHER = 'rgba(255,255,255,0.3)', TARGET = '#5ef08a';
  const KIND_RGB = {
    direct: '94,240,138', bank: '196,150,255', kick: '110,170,255', combination: '255,170,60',
    carom: '255,120,200', kiss: '255,120,200', safety: '185,195,205', break: '185,195,205'
  };
  const kindColor = (kind, alpha = 1) => `rgba(${KIND_RGB[kind] || KIND_RGB.safety},${alpha})`;

  /* The ball the shot is about: the one potted, else the one struck first. */
  const subject = (entry, predicted) =>
    (entry.kind === 'safety' || entry.kind === 'break' || entry.target === undefined
      ? predicted.contact && predicted.contact.n
      : entry.target);

  function addPath(lines, path, before, after, width, dash, reboundDash) {
    const turn = path.bounces.length ? path.bounces[0] : path.points.length - 1;
    lines.push({ points: path.points.slice(0, turn + 1), color: before, width, dash });
    if (path.bounces.length) lines.push({ points: path.points.slice(turn), color: after, width, dash: reboundDash });
  }

  function alternativeLayer(plan, candidate, lines) {
    const predicted = pathsFor(plan, candidate);
    const color = kindColor(candidate.kind, 0.34);
    const ball = subject(candidate, predicted);
    for (const path of predicted.paths) {
      if (path.n === 0 && predicted.contact) {
        const c = predicted.contact.cue;
        // Only the way to the first contact, to keep the picture readable.
        const end = path.points.findIndex((p) => p[0] === c[0] && p[1] === c[1]);
        lines.push({ points: path.points.slice(0, end + 1), color, width: 1.4, dash: [4, 6] });
      } else if (path.n === ball || path.n === candidate.first) {
        lines.push({ points: path.points, color, width: 2 });
      }
    }
  }

  function planLayer(plan, table, showCandidates) {
    const lines = [], marks = [];
    if (showCandidates) for (const c of plan.alternatives) alternativeLayer(plan, c, lines);

    const { predicted, analysis, shot, intended } = plan;
    const entry = analysis.selected;
    const ball = subject(entry, predicted);

    if (intended) {
      const path = intended.paths.find((p) => p.n === ball);
      if (path) lines.push({ points: path.points, color: 'rgba(255,209,102,0.55)', width: 1.4, dash: [2, 5] });
    }
    for (const path of predicted.paths) {
      if (path.n === 0) addPath(lines, path, CUE, CUE_REBOUND, 2.4, [9, 6], [3, 4]);
      else if (path.n === ball || path.n === entry.first) addPath(lines, path, OBJECT, OBJECT_REBOUND, 2.6);
      else if (path.points.length > 2) lines.push({ points: path.points, color: OTHER, width: 1.1 });
    }
    for (const c of predicted.cushions) {
      if (c.n !== 0 && c.n !== ball && c.n !== entry.first) continue;
      marks.push({ type: 'diamond', x: c.x, y: c.y, color: c.n === 0 ? CUE_REBOUND : OBJECT_REBOUND });
    }
    if (predicted.contact) {
      const { cue, at } = predicted.contact;
      marks.push({ x: cue[0], y: cue[1], color: CUE });
      marks.push({ type: 'dot', x: at[0], y: at[1], color: '#ff5d6c' });
    }
    const pocket = entry.pocket !== undefined ? entry.pocket : shot.declaration.pocket;
    if (entry.kind !== 'safety' && pocket !== undefined) {
      marks.push({ type: 'target', x: table.pockets[pocket].x, y: table.pockets[pocket].y, r: table.pockets[pocket].r, color: TARGET });
    }
    const cueRest = predicted.rest[0];
    if (cueRest) marks.push({ type: 'rest', x: cueRest[0], y: cueRest[1], color: CUE_REBOUND });
    for (const d of predicted.pocketed) if (d.n === 0) marks.push({ x: d.x, y: d.y, color: '#ff6b6b', cross: true });
    if (ball && predicted.rest[ball]) {
      marks.push({ type: 'rest', x: predicted.rest[ball][0], y: predicted.rest[ball][1], color: OBJECT });
    }
    if (shot.cuePos) marks.push({ type: 'target', x: shot.cuePos.x, y: shot.cuePos.y, r: table.R, color: CUE_REBOUND });
    return { lines, marks };
  }

  /* ---------- Modes ---------- */

  Object.defineProperty(G, 'viewMode', { get() { return this.settings.aiView; } });

  G.setViewMode = function (mode) {
    if (!VIEW_MODES.includes(mode) || mode === this.viewMode) return;
    this.settings.aiView = mode;
    CS.storage.save(this.settings);
    this.followViewMode();
    if (this.ui) this.ui.refresh();
  };

  /* Bring the computer's turn into line with a mode chosen part way through it. */
  G.followViewMode = function () {
    const mode = this.viewMode;
    const ai = this.ai;
    if (this.phase === 'ai' && ai) {
      if (ai.stage === 'think') {
        // Still searching: start again, recording. A move already found is handled when it is played.
        if (mode !== 'normal' && !ai.move && !ai.record) {
          ai.record = true;
          ai.gen = this.planAI(true);
        }
        return;
      }
      // Chosen but not struck: draw the same move, then wait for the player or carry on.
      if (mode !== 'normal' && !this.aiPlan) this.showPlan(ai.move);
      if (mode === 'tutorial') {
        if (!ai.confirmed) this.holdShot();
      } else if (ai.stage === 'confirm') this.releaseShot();
    } else if (mode === 'tutorial' && (this.phase === 'stroke' || this.phase === 'roll') && this.isAI(this.state.turn) && this.ui) {
      this.ui.toast("Tutorial mode starts with the computer's next shot");
    }
  };

  /* Line the computer's cue up on its chosen shot and wait for the player. */
  G.holdShot = function () {
    Object.assign(this.ai, { stage: 'confirm', clock: 0 });
    this.aimAngle = this.ai.move.angle;
    this.power = 0;
    if (this.ui) this.ui.setPower(0);
  };

  G.releaseShot = function () {
    Object.assign(this.ai, { stage: 'aim', clock: 0, from: this.aimAngle, turn: 0 });
  };

  G.cycleViewMode = function () {
    this.setViewMode(VIEW_MODES[(VIEW_MODES.indexOf(this.viewMode) + 1) % VIEW_MODES.length]);
  };

  G.setShowCandidates = function (show) {
    this.settings.showCandidates = !!show;
    CS.storage.save(this.settings);
    if (this.ui) this.ui.refresh();
  };

  /* The computer has decided. Called before it moves the cue. */
  G.showPlan = function (move) {
    const analysis = move.analysis || (this.viewMode !== 'normal' ? unrecorded(this.aiLevel, move) : null);
    this.aiPlan = analysis ? makePlan(this.world, this.state, analysis, move) : null;
  };

  /* Tutorial mode: the computer waits for this. */
  G.confirmShot = function () {
    const ai = this.ai;
    if (this.phase !== 'ai' || !ai || ai.stage !== 'confirm' || this.paused) return false;
    this.releaseShot();
    ai.confirmed = true;
    this.ui.refresh();
    return true;
  };

  /* ---------- Recommendations for a human player ---------- */

  G.canAdvise = function () {
    return (this.phase === 'aim' || this.phase === 'place') && !this.isAI(this.state.turn);
  };

  /* Put down a cue ball that is being carried, before reading the table. */
  G.settleHand = function () {
    if (this.phase !== 'place') return;
    if (!this.hand.valid) this.world.place(0, this.hand.from);
    this.hand = null;
    this.phase = 'aim';
    this.saveCheckpoint();
  };

  G.findBestShot = function () {
    if (!this.canAdvise() || this.paused) return false;
    this.assisted = true; // a win with the computer's help does not raise the rank
    // Still searching, or the answer for this table is already here.
    const current = this.advice;
    if (current && current.status !== 'stale' && A().stateKey(this) === current.key) return true;
    this.settleHand();
    const world = this.world.clone();
    const state = this.rules.cloneState(this.state);
    this.advice = {
      status: 'searching', key: A().stateKey(this), level: ADVICE_LEVEL,
      gen: CS.ai.plan(world, state, ADVICE_LEVEL, { record: true })
    };
    this.ui.refresh();
    return true;
  };

  /* Run the search a slice at a time, and drop advice the table has outgrown. */
  G.updateAdvice = function () {
    const advice = this.advice;
    if (!advice || advice.status === 'stale') return;
    if (A().stateKey(this) !== advice.key) {
      this.advice = this.canAdvise() ? { status: 'stale' } : null;
      this.releaseAim();
      this.ui.refresh();
      return;
    }
    if (advice.status !== 'searching') return;
    const until = performance.now() + 13;
    do {
      const step = advice.gen.next();
      if (!step.done) continue;
      const analysis = step.value.analysis;
      // The intended shot, without the computer's execution error.
      advice.plan = makePlan(this.world, this.state, analysis, analysis.selected);
      advice.status = 'ready';
      advice.gen = null;
      this.ui.refresh();
      return;
    } while (performance.now() < until);
  };

  /* Set up the recommended shot. The player still has to take it. */
  G.applyAdvice = function () {
    const advice = this.advice;
    if (!advice || advice.status !== 'ready' || !this.canAdvise() || this.paused) return false;
    if (A().stateKey(this) !== advice.key) return false;
    this.settleHand();
    const shot = advice.plan.shot;
    advice.applied = null;
    if (shot.cuePos) {
      this.world.place(0, shot.cuePos);
      this.saveCheckpoint();
      advice.key = A().stateKey(this);
    }
    if (shot.declaration.pocket !== undefined) {
      this.calledPocket = shot.declaration.pocket;
      this.choosingPocket = false;
    }
    if (shot.declaration.ball !== undefined) {
      this.nomination = shot.declaration.ball;
      this.nominationLocked = true;
    }
    this.aimAngle = shot.angle;
    this.setPower(Math.max(CS.MIN_SHOT_POWER, CS.speedToPower(this.world.table, shot.speed)));
    this.setSpin(shot.side, shot.vert);
    this.aimHeld = true;
    advice.applied = this.shotSetup();
    this.ui.refresh();
    return true;
  };

  /* Everything about the next stroke that a recommendation sets. */
  G.shotSetup = function () {
    return [this.aimAngle, this.power, this.spin.side, this.spin.vert, this.calledPocket, this.nomination].join();
  };

  /* Is the applied recommendation still exactly what would be played? Any change
   * by the player detaches it; a changed table discards it (updateAdvice). */
  G.adviceConfigured = function () {
    const advice = this.advice;
    return !!advice && advice.status === 'ready' && this.phase === 'aim' && this.aimHeld &&
      advice.applied === this.shotSetup();
  };

  G.clearAdvice = function () {
    this.advice = null;
    this.releaseAim();
    if (this.ui) this.ui.refresh();
  };

  /* What to draw over the table right now, or null. */
  G.insightLayer = function () {
    if (this.phase === 'idle' || this.phase === 'over') return null;
    const table = this.world.table;
    const show = this.settings.showCandidates;
    if (this.aiPlan && this.viewMode !== 'normal') {
      // Alternatives are for deciding, so they clear once the balls are struck.
      return planLayer(this.aiPlan, table, show && this.phase === 'ai');
    }
    const advice = this.advice;
    if (advice && advice.status === 'ready' && this.canAdvise() && (!advice.applied || this.adviceConfigured())) {
      return planLayer(advice.plan, table, show);
    }
    return null;
  };

  CS.insight = { VIEW_MODES, ADVICE_LEVEL, makePlan, planLayer, kindColor, subject };
})(typeof window !== 'undefined' ? window : globalThis);
