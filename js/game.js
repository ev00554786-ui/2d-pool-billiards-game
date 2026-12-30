/* Match and turn flow for both games. Phases:
 *   idle      nothing started yet (menu over a fresh table)
 *   place     a player is positioning the cue ball
 *   aim       a player is aiming / charging
 *   stroke    the cue is driving into the ball
 *   roll      balls are moving
 *   ai        the computer is thinking, aiming or pulling back
 *   decision  a choice after a foul or illegal break
 *   over      a frame has finished
 */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const audio = CS.audio;

  const CUE_PULL = 0.28;         // metres of cue travel on screen at full power
  const STROKE_TIME = 0.1;
  const SETTLE_TIME = 0.35;
  const DEFAULT_PREVIEW_POWER = 0.45;
  // The weakest stroke the cue will take. Anything less is not a shot.
  const MIN_SHOT_POWER = (CS.MIN_SHOT_POWER = 0.015);

  const ease = (t) => t * t * (3 - 2 * t);
  const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  // Strokes after which walking away from a rated frame counts as losing it.
  const FORFEIT_AFTER = 4;

  class Game {
    constructor(settings) {
      this.settings = settings;
      this.ui = null;
      this.ladder = null;       // the player's rank (js/ranking.js); none in bare tests
      this.paused = true;
      this.time = 0;
      this.upright = false;
      this.fast = false;
      this.config = this.configFrom(settings);
      this.score = [0, 0];
      this.history = [];
      this.frame = 1;
      this.reset(0);
      this.phase = 'idle';
      this.started = false;
    }

    configFrom(s) {
      return {
        discipline: s.discipline, opponent: s.opponent, level: s.level,
        names: s.names.slice(), raceTo: s.raceTo, callPocket: s.callPocket
      };
    }

    get rules() {
      return CS.rules[this.config.discipline];
    }

    get snooker() {
      return this.config.discipline === 'snooker';
    }

    /* ---------- Setup ---------- */

    /* Fresh table. Also cancels anything in flight (AI plan, animations). */
    reset(breaker) {
      this.world = this.rules.createWorld();
      for (const b of this.world.balls) b.orient = CS.randomOrientation();
      this.state = this.rules.createState({ breaker, callPocket: this.config.callPocket });
      this.breaker = breaker;
      this.shots = 0;
      this.drops = [];
      this.shot = null;
      this.ai = null;
      this.stroke = null;
      this.intro = 0;
      this.aimAngle = 0;
      this.power = 0;
      this.spin = { side: 0, vert: 0 };
      this.calledPocket = null;
      this.choosingPocket = false;
      this.nomination = null;
      this.nominationLocked = false;
      this.hand = null;
      this.decision = null;
      this.checkpoint = null;
      this.aiPlan = null;       // the computer's decision, for the visualizer
      this.advice = null;       // a recommendation for the human player
      this.aimHeld = false;     // an applied recommendation ignores mouse hover
      this.assisted = false;    // Find Best Shot was used in this frame
      this.rankChange = null;   // what the finished frame did to the player's rank
      // The adaptive opponent keeps one strength for the whole frame.
      this.frameSkill = this.config.level === 'adaptive' && this.ladder
        ? this.ladder.get(this.config.discipline).skill : null;
    }

    startMatch(config = this.configFrom(this.settings)) {
      const forfeited = this.forfeit();
      this.config = config;
      this.score = [0, 0];
      this.history = [];
      this.frame = 1;
      this.newFrame(0);
      if (forfeited) this.ui.toast('The unfinished frame counted as a loss', 'warn');
    }

    newFrame(breaker) {
      this.reset(breaker);
      this.started = true;
      this.ui.hideOverlays();
      this.log(`Frame ${this.frame}: ${this.name(breaker)} ${this.verb(breaker, 'break', 'breaks')}`, 'head');
      this.ui.toast(this.isYou(breaker) ? 'Your break' : `${this.name(breaker)} breaks`);
      this.startTurn();
    }

    restartFrame() {
      const forfeited = this.forfeit();
      this.log(forfeited ? 'Frame restarted: the unfinished one counted as a loss' : 'Frame restarted', 'warn');
      this.newFrame(this.breaker);
      if (forfeited) this.ui.toast('The unfinished frame counted as a loss', 'warn');
    }

    /* ---------- Rank ---------- */

    /* Would leaving this frame now count against the player? */
    get forfeits() {
      return !!this.ladder && this.config.opponent === 'ai' && this.started && this.shots >= FORFEIT_AFTER;
    }

    forfeit() {
      if (!this.forfeits) return false;
      this.rate(false);
      this.started = false;
      return true;
    }

    /* Only frames against the computer are ranked. */
    rate(won) {
      if (!this.ladder || this.config.opponent !== 'ai') return null;
      const adaptive = this.config.level === 'adaptive';
      const skill = adaptive ? this.aiSkill : CS.ranking.levelSkill(this.config.level);
      return this.ladder.record(this.config.discipline, { won, skill, adaptive, assisted: this.assisted });
    }

    /* ---------- The computer's strength ---------- */

    get aiSkill() {
      return this.frameSkill ?? CS.ranking.START_SKILL;
    }

    /* The named level nearest to the strength being played. */
    get aiLevel() {
      return this.config.level === 'adaptive' ? CS.ranking.nearestLevel(this.aiSkill) : this.config.level;
    }

    planAI(record) {
      const tuning = this.config.level === 'adaptive' ? CS.ranking.tune(this.aiSkill) : undefined;
      return CS.ai.plan(this.world, this.state, this.aiLevel, { record, tuning });
    }

    nextFrame() {
      if (this.matchOver) return this.startMatch(this.config);
      this.frame++;
      // Winner breaks at pool; the break-off alternates at snooker.
      return this.newFrame(this.snooker ? 1 - this.breaker : this.winner);
    }

    get matchOver() {
      return Math.max(...this.score) >= this.config.raceTo;
    }

    /* ---------- Names ---------- */

    isAI(player) {
      return this.config.opponent === 'ai' && player === 1;
    }

    isYou(player) {
      return this.config.opponent === 'ai' && player === 0 && !this.config.names[0];
    }

    name(player) {
      if (this.isAI(player)) {
        return `AI ${this.config.level === 'adaptive' ? 'Adaptive' : CS.ai.LEVELS[this.config.level].label}`;
      }
      return this.config.names[player] || (this.isYou(player) ? 'You' : `Player ${player + 1}`);
    }

    verb(player, you, other) {
      return this.isYou(player) ? you : other;
    }

    log(text, tone = '') {
      this.history.push({ frame: this.frame, text, tone });
      if (this.history.length > 300) this.history.shift();
      if (this.ui) this.ui.history();
    }

    /* ---------- Turns and declarations ---------- */

    get humanTurn() {
      return this.phase === 'aim' || this.phase === 'place';
    }

    /* 'pocket', 'ball' or null. */
    declarationNeeded() {
      return this.rules.declarationNeeded(this.state, this.world);
    }

    needsCall() {
      return this.declarationNeeded() === 'pocket';
    }

    needsNomination() {
      return this.declarationNeeded() === 'ball';
    }

    /* Balls that can be nominated now: a colour, or anything for a free ball. */
    nominees() {
      if (!this.needsNomination()) return [];
      if (this.state.freeBall) return this.world.balls.filter((b) => b.active && b.n !== 0).map((b) => b.n);
      return this.rules.ballsOn(this.state, this.world);
    }

    get opening() {
      return this.shots === 0 || !!this.state.breakShot;
    }

    startTurn() {
      this.calledPocket = null;
      this.choosingPocket = false;
      this.nomination = null;
      this.nominationLocked = false;
      this.spin = { side: 0, vert: 0 };
      this.power = 0;
      this.hand = null;
      this.aiPlan = null;
      this.aimHeld = false;
      this.saveCheckpoint();
      this.aimAtBestGuess();

      if (this.isAI(this.state.turn)) {
        this.phase = 'ai';
        const record = this.settings.aiView !== 'normal';
        this.ai = {
          stage: 'think', clock: 0, move: null, record,
          gen: this.planAI(record)
        };
      } else if (this.state.ballInHand && !this.opening) {
        this.startPlacing(false);
      } else {
        this.phase = 'aim';
        this.suggestNomination();
      }
      this.ui.refresh();
    }

    /* Point the cue at the nearest legal ball that can actually be reached. */
    aimAtBestGuess() {
      const cue = this.world.cue;
      const R = this.world.table.R;
      const targets = this.rules.legalTargets(this.state, this.world)
        .map((n) => this.world.ball(n))
        .sort((a, b) => Math.hypot(a.x - cue.x, a.y - cue.y) - Math.hypot(b.x - cue.x, b.y - cue.y));
      for (const b of targets) {
        const d = Math.hypot(b.x - cue.x, b.y - cue.y);
        const straight = Math.atan2(b.y - cue.y, b.x - cue.x);
        const edge = Math.asin(Math.min(1, (2 * R) / d));
        for (const off of [0, 0.6, -0.6, 0.93, -0.93]) {
          const hit = this.world.castCue(straight + off * edge);
          if (hit.type === 'ball' && hit.ball === b) {
            this.aimAngle = straight + off * edge;
            return;
          }
        }
      }
      if (targets[0]) this.aimAngle = Math.atan2(targets[0].y - cue.y, targets[0].x - cue.x);
    }

    /* ---------- Human actions ---------- */

    /* Stop holding a recommended line. Its nomination goes back to following the aim. */
    releaseAim() {
      if (!this.aimHeld) return;
      this.aimHeld = false;
      this.nominationLocked = false;
    }

    aimAt(x, y) {
      const cue = this.world.cue;
      if (this.phase !== 'aim' || Math.hypot(x - cue.x, y - cue.y) < 0.004) return;
      this.aimAngle = Math.atan2(y - cue.y, x - cue.x);
      this.releaseAim();
      this.suggestNomination();
    }

    nudgeAim(radians) {
      if (this.phase !== 'aim') return;
      this.aimAngle += radians;
      this.releaseAim();
      this.suggestNomination();
    }

    setPower(p) {
      if (this.phase !== 'aim') return;
      this.power = Math.max(0, Math.min(1, p));
      this.ui.setPower(this.power);
    }

    setSpin(side, vert) {
      const max = CS.MAX_TIP_OFFSET;
      const len = Math.hypot(side, vert);
      const k = len > max ? max / len : 1;
      this.spin = { side: side * k, vert: vert * k };
      this.ui.setSpin(this.spin);
    }

    /* Is the next click on a pocket meant as the call? Once a pocket is called,
     * clicks near pockets are ordinary aiming until the player asks to change it. */
    get callingPocket() {
      return this.phase === 'aim' && this.needsCall() && (this.calledPocket === null || this.choosingPocket);
    }

    /* Returns true if the click was used to call a pocket. */
    tryCallPocket(x, y) {
      if (!this.callingPocket) return false;
      let best = null;
      for (const p of this.world.table.pockets) {
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < 0.14 && (!best || d < best.d)) best = { id: p.id, d };
      }
      if (!best) return false;
      this.callPocket(best.id);
      return true;
    }

    callPocket(id) {
      if (this.phase !== 'aim' || !this.needsCall()) return;
      // A different call is a different shot: stop holding a recommended line.
      if (id !== this.calledPocket) this.aimHeld = false;
      this.calledPocket = id;
      this.choosingPocket = false;
      audio.tick();
      this.ui.refresh();
    }

    changePocket() {
      if (this.phase !== 'aim' || !this.needsCall()) return;
      this.choosingPocket = true;
      this.ui.refresh();
    }

    nominate(n) {
      if (this.phase !== 'aim' || !this.nominees().includes(n)) return;
      if (n !== this.nomination) this.aimHeld = false;
      this.nomination = n;
      this.nominationLocked = true;
      audio.tick();
      this.ui.refresh();
    }

    /* Until the player picks one, the ball on the aim line is the nomination. */
    suggestNomination() {
      if (this.nominationLocked || !this.needsNomination() || !this.world.cue.active) return;
      const hit = this.world.castCue(this.aimAngle);
      const next = hit.type === 'ball' && this.nominees().includes(hit.ball.n) ? hit.ball.n : null;
      if (next !== this.nomination) {
        this.nomination = next;
        this.ui.refresh();
      }
    }

    cycleAimAssist() {
      const modes = CS.assist.MODES;
      this.settings.aimAssist = modes[(modes.indexOf(this.settings.aimAssist) + 1) % modes.length];
      CS.storage.save(this.settings);
      this.ui.refresh();
    }

    /* Release the cue. Returns false if the shot cannot be taken yet. */
    shoot(power = this.power) {
      if (this.phase !== 'aim' || this.paused) return false;
      if (power < MIN_SHOT_POWER) {
        this.setPower(0);
        return false;
      }
      if (this.needsCall() && this.calledPocket === null) {
        this.ui.toast('Call your pocket first: click the pocket for the 8-ball', 'warn');
        this.setPower(0);
        return false;
      }
      if (this.needsNomination() && this.nomination === null) {
        this.ui.toast(this.state.freeBall ? 'Nominate your free ball first' : 'Nominate a colour first', 'warn');
        this.setPower(0);
        return false;
      }
      this.beginStroke(Math.min(1, power));
      return true;
    }

    beginStroke(power) {
      this.phase = 'stroke';
      this.stroke = { t: 0, power };
      this.power = power;
      this.hand = null;
      this.ui.refresh();
    }

    concede() {
      if (!this.humanTurn) return;
      const winner = 1 - this.state.turn;
      this.finishFrame(winner, `${this.name(this.state.turn)} conceded the frame`);
    }

    /* ---------- Cue ball in hand ---------- */

    canPickUp(x, y, reach = 0) {
      const cue = this.world.cue;
      return this.phase === 'aim' && this.state.ballInHand && !this.isAI(this.state.turn) &&
        Math.hypot(x - cue.x, y - cue.y) < Math.max(this.world.table.R * 2, reach);
    }

    get zone() {
      return this.rules.placementZone(this.state);
    }

    startPlacing(dragging) {
      const cue = this.world.cue;
      this.phase = 'place';
      this.power = 0;
      this.hand = { x: cue.x, y: cue.y, valid: true, dragging, from: { x: cue.x, y: cue.y } };
      this.ui.refresh();
    }

    moveHand(x, y) {
      if (this.phase !== 'place') return;
      const t = this.world.table;
      const zone = this.zone;
      x = Math.max(t.R, Math.min(t.W - t.R, x));
      y = Math.max(t.R, Math.min(t.H - t.R, y));
      if (zone !== 'any') x = Math.min(t.headX, x);
      if (zone === 'd') {
        const dx = x - t.headX, dy = y - t.H / 2;
        const d = Math.hypot(dx, dy);
        if (d > t.dRadius) {
          x = t.headX + (dx / d) * t.dRadius;
          y = t.H / 2 + (dy / d) * t.dRadius;
        }
      }
      const cue = this.world.cue;
      cue.x = this.hand.x = x;
      cue.y = this.hand.y = y;
      this.hand.valid = this.world.canPlace(x, y, zone, 0);
    }

    dropHand() {
      if (this.phase !== 'place') return;
      if (!this.hand.valid) {
        this.ui.toast("The cue ball can't go there", 'warn');
        return;
      }
      this.hand = null;
      this.phase = 'aim';
      this.releaseAim();
      audio.tick();
      this.aimAtBestGuess();
      this.saveCheckpoint();
      this.suggestNomination();
      this.ui.refresh();
    }

    /* ---------- Frame update ---------- */

    update(dt) {
      this.time += dt;
      if (this.intro < 1) this.intro = Math.min(1, this.intro + dt / 0.8);
      if (this.paused) return;
      this.updateAdvice();

      for (const d of this.drops) d.t += dt;
      this.drops = this.drops.filter((d) => d.t < d.duration);

      if (this.phase === 'ai') this.updateAI(dt);
      else if (this.phase === 'stroke') this.updateStroke(dt);
      else if (this.phase === 'roll') this.updateRoll(dt);
    }

    updateAI(dt) {
      const ai = this.ai;
      ai.clock += dt * (this.fast ? 4 : 1);
      if (ai.stage === 'think') {
        if (!ai.move) {
          const until = performance.now() + (this.fast ? 30 : 13); // keep the frame responsive
          do {
            const step = ai.gen.next();
            if (step.done) { ai.move = step.value; break; }
          } while (performance.now() < until);
        }
        if (!ai.move || ai.clock < 0.6) return;
        const move = ai.move;
        if (move.cuePos) {
          this.world.place(0, move.cuePos);
          audio.tick();
          this.aimAtBestGuess();
        }
        this.calledPocket = move.declaration.pocket ?? null;
        this.nomination = move.declaration.ball ?? null;
        this.nominationLocked = true;
        this.spin = { side: move.side, vert: move.vert };
        this.ui.setSpin(this.spin);
        ai.from = this.aimAngle;
        ai.turn = Math.atan2(Math.sin(move.angle - ai.from), Math.cos(move.angle - ai.from));
        ai.power = CS.speedToPower(this.world.table, move.speed);
        ai.stage = 'aim';
        ai.clock = 0;
        this.showPlan(move);
        // Tutorial mode: line up, then wait for the player to confirm.
        if (this.viewMode === 'tutorial') {
          ai.stage = 'confirm';
          this.aimAngle = move.angle;
        }
        if (move.kind === 'safety') this.ui.toast(`${this.name(this.state.turn)} is playing safe`);
        this.ui.refresh();
      } else if (ai.stage === 'confirm') {
        // Nothing moves until confirmShot().
      } else if (ai.stage === 'aim') {
        const t = Math.min(1, ai.clock / 0.75);
        this.aimAngle = ai.from + ai.turn * ease(t);
        // With the visualizer on, leave a moment to read the plan.
        const hold = this.viewMode === 'visual' && this.aiPlan ? 2.6 : 0.95;
        if (ai.clock > hold) { ai.stage = 'pull'; ai.clock = 0; }
      } else {
        const t = Math.min(1, ai.clock / 0.55);
        this.power = ai.power * ease(t);
        this.ui.setPower(this.power);
        if (ai.clock > 0.75) {
          this.aimAngle = ai.move.angle;
          const power = ai.power;
          this.ai = null;
          this.beginStroke(power);
        }
      }
    }

    updateStroke(dt) {
      const s = this.stroke;
      s.t += dt;
      if (s.t < STROKE_TIME) return;
      const declaration = {};
      if (this.calledPocket !== null) declaration.pocket = this.calledPocket;
      if (this.nomination !== null) declaration.ball = this.nomination;
      this.shot = this.rules.createShot(this.state, this.world, declaration);
      this.world.strike(this.aimAngle, CS.powerToSpeed(this.world.table, s.power), this.spin.side, this.spin.vert);
      audio.cue(s.power);
      this.stroke = null;
      this.phase = 'roll';
      this.shots++;
      this.accumulator = 0;
      this.settle = 0;
      this.rollTime = 0;
      this.power = 0;
      this.ui.setPower(0);
      this.ui.refresh();
    }

    updateRoll(dt) {
      const world = this.world;
      const speedUp = this.fast ? 4 : 1;
      this.accumulator += dt * speedUp;
      this.rollTime += dt * speedUp;
      let changed = false;
      while (this.accumulator > 0 && world.isMoving()) {
        this.accumulator -= world.step();
        for (const ev of world.events) {
          this.rules.record(this.shot, ev);
          if (ev.type === 'ball') audio.ballHit(ev.speed);
          else if (ev.type === 'cushion') audio.cushion(ev.speed);
          else {
            audio.pocket();
            this.drops.push({ ball: world.ball(ev.n), pocket: ev.pocket, x: ev.x, y: ev.y, t: 0, duration: 0.3 });
            changed = true;
          }
        }
        world.events.length = 0;
      }
      if (changed) this.ui.refresh();
      if (this.rollTime > CS.MAX_ROLL_TIME) world.stopAll();
      if (world.isMoving()) return;
      this.accumulator = 0;
      this.settle += dt * speedUp;
      if (this.settle >= SETTLE_TIME) this.resolve();
    }

    /* ---------- Judging a finished shot ---------- */

    resolve() {
      const { state, world, shot } = this;
      this.shot = null;
      const res = this.rules.evaluate(state, world, shot);
      this.aiPlan = null;
      this.drops = this.drops.filter((d) => !world.ball(d.ball.n).active);
      if (!world.cue.active) {
        const t = world.table;
        world.place(0, world.findPlace(t.headX - 0.05, t.H / 2, this.zone, 0));
        this.drops = this.drops.filter((d) => d.ball.n !== 0);
      }
      this.logShot(res, shot);
      if (res.wrongPocket) {
        const name = (id) => CS.pocketName(id, this.upright);
        res.reason = `The 8-ball dropped in the ${name(res.wrongPocket.entered)} pocket, ` +
          `but the ${name(res.wrongPocket.called)} pocket was called`;
      }
      if (res.winner !== null) return this.finishFrame(res.winner, res.reason);

      this.announce(res);
      if (res.options) {
        const chooser = state.turn;
        if (this.isAI(chooser)) {
          const option = CS.ai.chooseOption(world, state, this.aiLevel, res);
          return this.applyOption(option, res);
        }
        this.decision = res;
        this.phase = 'decision';
        this.saveCheckpoint(); // the judged table and the choice still to be made
        this.ui.refresh();
        this.ui.showDecision(chooser, res);
        return undefined;
      }
      return this.startTurn();
    }

    logShot(res, shot) {
      const who = this.name(res.shooter);
      const balls = shot.pocketed.filter((p) => p.n !== 0);
      const names = this.snooker
        ? balls.map((p) => this.rules.NAMES[p.n])
        : balls.map((p) => String(p.n));
      const potted = names.length ? `potted ${names.join(', ')}` : '';
      const called = shot.calledPocket !== null && shot.calledPocket !== undefined
        ? ` (called ${CS.pocketName(shot.calledPocket, this.upright)})` : '';
      if (res.foul) {
        const penalty = this.snooker ? `, ${res.penalty} to ${this.name(1 - res.shooter)}` : '';
        this.log(`${who}: foul. ${res.foul}${penalty}`, 'bad');
      } else if (this.snooker && res.points) {
        this.log(`${who} ${potted} +${res.points} (break ${this.state.breakScore})`, 'good');
      } else if (balls.length) {
        const where = balls.length === 1 ? ` in the ${CS.pocketName(balls[0].pocket, this.upright)}` : '';
        this.log(`${who} ${potted}${where}${called}`, res.continued ? 'good' : '');
      } else {
        this.log(`${who}: no pot${called}`);
      }
    }

    announce(res) {
      const { state } = this;
      const next = state.turn;
      const has = this.verb(next, 'have', 'has');
      const inHand = state.ballInHand
        ? ` ${this.name(next)} ${has} ball in hand${this.zone === 'd' ? ' in the D' : this.zone === 'kitchen' ? ' behind the line' : ''}.`
        : '';
      const spotted = !this.snooker && res.spotted.length ? 'The 8-ball was spotted. ' : '';

      if (res.foul) {
        audio.foul();
        const extra = this.snooker
          ? ` ${res.penalty} points to ${this.name(1 - res.shooter)}.${res.freeBallAwarded ? ' Free ball.' : ''}`
          : '';
        this.ui.toast(`${spotted}Foul! ${res.foul}.${extra}${inHand}`, 'bad');
      } else if (res.respottedBlack) {
        this.ui.toast('Scores level: the black is respotted', 'warn');
      } else if (res.illegalBreak) {
        this.ui.toast('Illegal break: fewer than four balls reached a rail', 'warn');
      } else if (res.assigned) {
        this.ui.toast(`${spotted}${this.name(res.shooter)} ${this.verb(res.shooter, 'are', 'is')} ${res.assigned.toUpperCase()}`, 'good');
      } else if (spotted) {
        this.ui.toast(spotted, 'warn');
      } else if (!res.continued) {
        this.ui.toast(this.isYou(next) ? 'Your turn' : `${this.name(next)} to play`);
      } else if (this.snooker && this.state.breakScore >= 20) {
        this.ui.toast(`Break ${this.state.breakScore}`, 'good');
      }
    }

    applyOption(option, res) {
      const chooser = this.state.turn;
      const chosen = res.options.find((o) => o.id === option) || res.options[0];
      const outcome = this.rules.choose(this.state, this.world, chosen.id, res);
      this.log(`${this.name(chooser)}: ${chosen.label.toLowerCase()}`);
      this.decision = null;
      this.ui.hideOverlays();
      if (this.isAI(chooser) && chosen.id !== 'accept' && chosen.id !== 'play') {
        this.ui.toast(`${this.name(chooser)}: ${chosen.label.toLowerCase()}`, 'warn');
      }
      if (outcome === 'rack') {
        const next = this.state.turn;
        this.newFrame(next);
      } else {
        this.startTurn();
      }
    }

    decide(option) {
      if (this.phase === 'decision') this.applyOption(option, this.decision);
    }

    finishFrame(winner, reason) {
      this.phase = 'over';
      this.winner = winner;
      this.state.winner = winner;
      this.score[winner]++;
      this.rankChange = this.rate(winner === 0);
      this.started = false;
      this.ai = null;
      this.aiPlan = null;
      this.advice = null;
      audio.win();
      this.log(`${capital(this.name(winner))} ${this.verb(winner, 'win', 'wins')} the frame. ${reason}`, 'head');
      this.ui.refresh();
      this.ui.showResult(winner, reason);
    }

    /* ---------- View and persistence ---------- */

    view() {
      let aim = null;
      let guide = null;
      const showCue = this.phase === 'aim' || this.phase === 'stroke' || (this.phase === 'ai' && this.ai.stage !== 'think');
      const playing = this.phase !== 'idle' && this.phase !== 'over';
      if (showCue) {
        let pull = this.power * CUE_PULL;
        if (this.stroke) pull *= 1 - Math.pow(this.stroke.t / STROKE_TIME, 2);
        aim = { angle: this.aimAngle, pull, side: this.spin.side };
        // The visualizer draws its own lines in place of the aiming guide.
        const covered = (this.phase === 'ai' && this.aiPlan && this.viewMode !== 'normal') || this.adviceConfigured();
        if (this.phase !== 'stroke' && !covered) {
          // The long previews are a player's aid; the computer shows a plain line.
          let mode = this.settings.aimAssist;
          if (this.phase === 'ai' && mode !== 'off') mode = 'standard';
          guide = CS.assist.guide(this.world, {
            angle: this.aimAngle,
            power: this.power >= MIN_SHOT_POWER ? this.power : DEFAULT_PREVIEW_POWER,
            side: this.spin.side,
            vert: this.spin.vert
          }, mode, this.rules.legalTargets(this.state, this.world));
        }
      }
      const calling = playing && this.needsCall();
      const inHand = this.phase === 'place' || (this.phase === 'aim' && this.state.ballInHand);
      return {
        world: this.world,
        time: this.time,
        intro: this.intro,
        drops: this.drops,
        aim,
        guide,
        overlay: this.insightLayer(),
        hand: this.phase === 'place' ? this.hand : null,
        zone: inHand && this.zone !== 'any' ? this.zone : null,
        pocketCall: calling || (playing && this.calledPocket !== null)
          ? { chosen: this.calledPocket, choosing: this.callingPocket }
          : null,
        nominated: playing ? this.nomination : null,
        targets: this.phase === 'aim' && this.settings.showTargets && !this.opening && !this.state.freeBall &&
          !(this.snooker && this.state.on === 'red')
          ? this.rules.legalTargets(this.state, this.world) : null
      };
    }

    saveCheckpoint() {
      this.checkpoint = {
        state: this.rules.cloneState(this.state),
        shots: this.shots,
        balls: this.world.balls.map((b) => ({
          n: b.n, x: b.x, y: b.y, active: b.active, orient: b.orient && b.orient.slice()
        })),
        ...(this.decision && { decision: this.decision })
      };
    }

    serialize() {
      return {
        version: 2,
        config: this.config,
        score: this.score,
        history: this.history,
        frame: this.frame,
        breaker: this.breaker,
        rank: { skill: this.frameSkill, assisted: this.assisted },
        game: this.started ? this.checkpoint : null
      };
    }

    restore(data) {
      if (!data || data.version !== 2 || !data.game) return false;
      this.config = data.config;
      this.reset(data.breaker);
      this.score = data.score.slice();
      this.history = data.history.slice();
      this.frame = data.frame;
      if (data.rank) {
        this.frameSkill = data.rank.skill;
        this.assisted = data.rank.assisted;
      }
      this.shots = data.game.shots;
      this.state = this.rules.cloneState(data.game.state);
      this.world.balls = data.game.balls.map((b) => Object.assign(CS.createBall(b.n, b.x, b.y), b));
      this.started = true;
      if (data.game.decision) {
        this.decision = data.game.decision;
        this.phase = 'decision';
        this.saveCheckpoint();
        this.ui.refresh();
        this.ui.showDecision(this.state.turn, this.decision);
      } else this.startTurn();
      return true;
    }
  }

  CS.Game = Game;
})(typeof window !== 'undefined' ? window : globalThis);
