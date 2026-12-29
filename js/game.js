/* Game flow. Phases:
 *   idle      nothing started yet (menu over a fresh rack)
 *   place     a player is positioning the cue ball
 *   aim       a player is aiming / charging
 *   stroke    the cue is driving into the ball
 *   roll      balls are moving
 *   ai        the computer is thinking, aiming or pulling back
 *   decision  choice after an illegal break
 *   over      somebody won the rack
 */
(function (root) {
  'use strict';
  const Pool = (root.Pool = root.Pool || {});
  const C = Pool.config;
  const { W, H, R } = C;
  const rules = Pool.rules;
  const audio = Pool.audio;

  const CUE_PULL = 110;          // cue travel on screen at full power
  const STROKE_TIME = 0.1;
  const SETTLE_TIME = 0.35;

  const ease = (t) => t * t * (3 - 2 * t);

  class Game {
    constructor() {
      this.settings = { mode: 'ai', difficulty: 'medium', callPocket: true };
      this.score = [0, 0];
      this.ui = null;
      this.paused = true;
      this.time = 0;
      this.nextBreaker = 0;
      this.reset(0);
      this.phase = 'idle';
      this.started = false;
    }

    /* ---------- Setup ---------- */

    /* Fresh rack. Also cancels anything in flight (AI plan, animations). */
    reset(breaker) {
      this.world = Pool.createRack();
      for (const b of this.world.balls) b.orient = Pool.randomOrientation();
      this.state = rules.createState(breaker, this.settings.callPocket);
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
      this.upright = this.upright || false;
      this.hand = null;
      this.checkpoint = null;
    }

    newGame(breaker = this.nextBreaker) {
      this.reset(breaker);
      this.started = true;
      this.ui.hideOverlays();
      this.ui.toast(this.name(breaker) === 'You' ? 'Your break' : `${this.name(breaker)} breaks`);
      this.startTurn();
    }

    resetMatch() {
      this.score = [0, 0];
      this.nextBreaker = 0;
    }

    isAI(player) {
      return this.settings.mode === 'ai' && player === 1;
    }

    name(player) {
      if (this.settings.mode === 'ai') return player === 0 ? 'You' : 'Computer';
      return `Player ${player + 1}`;
    }

    get humanTurn() {
      return this.phase === 'aim' || this.phase === 'place';
    }

    needsCall() {
      return this.state.callPocket && !this.state.breakShot && rules.isOnEight(this.state, this.world);
    }

    startTurn() {
      this.calledPocket = null;
      this.choosingPocket = false;
      this.spin = { side: 0, vert: 0 };
      this.power = 0;
      this.hand = null;
      this.saveCheckpoint();
      this.aimAtBestGuess();

      if (this.isAI(this.state.turn)) {
        this.phase = 'ai';
        this.ai = {
          stage: 'think',
          clock: 0,
          gen: Pool.ai.plan(this.world, this.state, this.settings.difficulty),
          move: null
        };
      } else if (this.state.ballInHand && !this.state.breakShot) {
        this.startPlacing(false);
      } else {
        this.phase = 'aim';
      }
      this.ui.refresh();
    }

    aimAtBestGuess() {
      const cue = this.world.cue;
      const targets = rules.legalTargets(this.state, this.world);
      let best = null;
      for (const n of targets) {
        const b = this.world.ball(n);
        const d = Math.hypot(b.x - cue.x, b.y - cue.y);
        if (!best || d < best.d) best = { b, d };
      }
      if (best) this.aimAngle = Math.atan2(best.b.y - cue.y, best.b.x - cue.x);
    }

    /* ---------- Human actions ---------- */

    aimAt(x, y) {
      const cue = this.world.cue;
      if (this.phase !== 'aim' || Math.hypot(x - cue.x, y - cue.y) < 2) return;
      this.aimAngle = Math.atan2(y - cue.y, x - cue.x);
    }

    nudgeAim(radians) {
      if (this.phase === 'aim') this.aimAngle += radians;
    }

    setPower(p) {
      if (this.phase !== 'aim') return;
      this.power = Math.max(0, Math.min(1, p));
      this.ui.setPower(this.power);
    }

    setSpin(side, vert) {
      const max = C.MAX_SPIN_OFFSET;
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
      const i = Pool.table.POCKETS.findIndex((p) => Math.hypot(x - p.x, y - p.y) < 52);
      if (i < 0) return false;
      this.callPocket(i);
      return true;
    }

    callPocket(id) {
      if (this.phase !== 'aim' || !this.needsCall()) return;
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

    /* Release the cue. Returns false if the shot cannot be taken yet. */
    shoot(power = this.power) {
      if (this.phase !== 'aim' || this.paused) return false;
      if (power < 0.015) {
        this.setPower(0);
        return false;
      }
      if (this.needsCall() && this.calledPocket === null) {
        this.ui.toast('Call your pocket first: click the pocket for the 8-ball', 'warn');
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

    canPickUp(x, y) {
      const cue = this.world.cue;
      return this.phase === 'aim' && this.state.ballInHand && !this.isAI(this.state.turn) &&
        Math.hypot(x - cue.x, y - cue.y) < R * 2;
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
      const maxX = this.state.kitchen ? C.HEAD_X : W - R;
      const cue = this.world.cue;
      cue.x = this.hand.x = Math.max(R, Math.min(maxX, x));
      cue.y = this.hand.y = Math.max(R, Math.min(H - R, y));
      this.hand.valid = this.world.canPlace(cue.x, cue.y, this.state.kitchen);
    }

    dropHand() {
      if (this.phase !== 'place') return;
      if (!this.hand.valid) {
        this.ui.toast("The cue ball can't go there", 'warn');
        return;
      }
      this.hand = null;
      this.phase = 'aim';
      audio.tick();
      this.aimAtBestGuess();
      this.saveCheckpoint();
      this.ui.refresh();
    }

    decide(rerack) {
      if (this.phase !== 'decision') return;
      this.ui.hideOverlays();
      if (rerack) this.newGame(this.state.turn);
      else this.startTurn();
    }

    /* ---------- Frame update ---------- */

    update(dt) {
      this.time += dt;
      if (this.intro < 1) this.intro = Math.min(1, this.intro + dt / 0.8);
      if (this.paused) return;

      for (const d of this.drops) d.t += dt;
      this.drops = this.drops.filter((d) => d.t < d.duration);

      if (this.phase === 'ai') this.updateAI(dt);
      else if (this.phase === 'stroke') this.updateStroke(dt);
      else if (this.phase === 'roll') this.updateRoll(dt);
    }

    updateAI(dt) {
      const ai = this.ai;
      ai.clock += dt;
      if (ai.stage === 'think') {
        if (!ai.move) {
          const until = performance.now() + 11; // keep the frame responsive
          do {
            const step = ai.gen.next();
            if (step.done) { ai.move = step.value; break; }
          } while (performance.now() < until);
        }
        if (!ai.move || ai.clock < 0.6) return;
        const move = ai.move;
        if (move.cuePos) {
          Object.assign(this.world.cue, move.cuePos, { active: true, dirty: true });
          audio.tick();
          this.aimAtBestGuess();
        }
        this.calledPocket = move.calledPocket;
        this.spin = { side: move.side, vert: move.vert };
        this.ui.setSpin(this.spin);
        ai.from = this.aimAngle;
        ai.turn = Math.atan2(Math.sin(move.angle - ai.from), Math.cos(move.angle - ai.from));
        ai.stage = 'aim';
        ai.clock = 0;
        this.ui.refresh();
      } else if (ai.stage === 'aim') {
        const t = Math.min(1, ai.clock / 0.75);
        this.aimAngle = ai.from + ai.turn * ease(t);
        if (ai.clock > 0.95) { ai.stage = 'pull'; ai.clock = 0; }
      } else {
        const t = Math.min(1, ai.clock / 0.55);
        this.power = ai.move.power * ease(t);
        this.ui.setPower(this.power);
        if (ai.clock > 0.75) {
          this.aimAngle = ai.move.angle;
          this.ai = null;
          this.beginStroke(this.power);
        }
      }
    }

    updateStroke(dt) {
      const s = this.stroke;
      s.t += dt;
      if (s.t < STROKE_TIME) return;
      this.shot = rules.createShot(this.state, this.world, this.calledPocket);
      this.world.strike(this.aimAngle, Pool.powerToSpeed(s.power), this.spin.side, this.spin.vert);
      audio.cue(s.power);
      this.stroke = null;
      this.phase = 'roll';
      this.accumulator = 0;
      this.settle = 0;
      this.rollTime = 0;
      this.power = 0;
      this.ui.setPower(0);
      this.ui.refresh();
    }

    updateRoll(dt) {
      const world = this.world;
      this.accumulator += dt;
      this.rollTime += dt;
      let changed = false;
      while (this.accumulator > 0 && world.isMoving()) {
        this.accumulator -= world.step();
        for (const ev of world.events) {
          rules.record(this.shot, ev);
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
      if (this.rollTime > 45) world.stopAll();
      if (world.isMoving()) return;
      this.accumulator = 0;
      this.settle += dt;
      if (this.settle >= SETTLE_TIME) this.resolve();
    }

    resolve() {
      const state = this.state;
      const world = this.world;
      const res = rules.evaluate(state, this.shot);
      const shooter = res.shooter;
      if (res.wrongPocket) {
        const name = (id) => Pool.pocketName(id, this.upright);
        res.winReason = `The 8-ball dropped in the ${name(res.wrongPocket.entered)} pocket, ` +
          `but the ${name(res.wrongPocket.called)} pocket was called`;
      }
      this.shot = null;

      if (res.spotEight) {
        world.spot(8);
        this.drops = this.drops.filter((d) => d.ball.n !== 8);
      }
      if (!world.cue.active) this.returnCueBall();

      if (res.winner !== null) {
        this.phase = 'over';
        this.score[res.winner]++;
        this.nextBreaker = res.winner;
        this.started = false;
        audio.win();
        this.ui.refresh();
        this.ui.showResult(res.winner, res.winReason);
        return;
      }

      const next = state.turn;
      const inHand = state.ballInHand
        ? ` ${this.name(next)} ${this.name(next) === 'You' ? 'have' : 'has'} ball in hand${state.kitchen ? ' behind the line' : ''}.`
        : '';
      const spotted = res.spotEight ? 'The 8-ball was spotted. ' : '';

      if (res.foul) {
        audio.foul();
        this.ui.toast(`${spotted}Foul! ${res.foul}.${inHand}`, 'bad');
      } else if (res.illegalBreak) {
        this.ui.toast('Illegal break: fewer than four balls reached a rail', 'warn');
      } else if (res.assigned) {
        const who = this.name(shooter);
        this.ui.toast(`${spotted}${who} ${who === 'You' ? 'are' : 'is'} ${res.assigned.toUpperCase()}`, 'good');
      } else if (spotted) {
        this.ui.toast(spotted, 'warn');
      } else if (!res.continued) {
        this.ui.toast(next === 0 && this.settings.mode === 'ai' ? 'Your turn' : `${this.name(next)}'s turn`);
      }

      if (res.illegalBreak && !this.isAI(next)) {
        this.phase = 'decision';
        this.ui.refresh();
        this.ui.showDecision(next);
        return;
      }
      this.startTurn();
    }

    returnCueBall() {
      const cue = this.world.cue;
      const spot = { x: C.HEAD_X - 20, y: H / 2 };
      let i = 0;
      while (!this.world.canPlace(spot.x, spot.y, this.state.kitchen) && i++ < 2000) {
        // Spiral outwards until there is room.
        const a = i * 0.45, d = i * 0.35;
        spot.x = C.HEAD_X - 20 + Math.cos(a) * d;
        spot.y = H / 2 + Math.sin(a) * d;
      }
      Object.assign(cue, spot, { active: true, dirty: true });
      this.drops = this.drops.filter((d) => d.ball.n !== 0);
    }

    /* ---------- View and persistence ---------- */

    view() {
      let aim = null;
      if (this.phase === 'aim' || this.phase === 'stroke' || (this.phase === 'ai' && this.ai.stage !== 'think')) {
        let pull = this.power * CUE_PULL;
        if (this.stroke) pull *= 1 - Math.pow(this.stroke.t / STROKE_TIME, 2);
        aim = {
          angle: this.aimAngle,
          pull,
          side: this.spin.side,
          legal: rules.legalTargets(this.state, this.world)
        };
      }
      const playing = this.phase !== 'idle' && this.phase !== 'over';
      const calling = playing && this.needsCall();
      return {
        world: this.world,
        time: this.time,
        intro: this.intro,
        drops: this.drops,
        aim,
        hand: this.phase === 'place' ? this.hand : null,
        kitchen: (this.phase === 'place' || (this.phase === 'aim' && this.state.ballInHand)) && this.state.kitchen,
        pocketCall: calling || (playing && this.calledPocket !== null)
          ? { chosen: this.calledPocket, choosing: this.callingPocket }
          : null,
        targets: this.phase === 'aim' && !this.state.breakShot ? rules.legalTargets(this.state, this.world) : null
      };
    }

    saveCheckpoint() {
      this.checkpoint = {
        state: { ...this.state, groups: this.state.groups.slice() },
        balls: this.world.balls.map((b) => ({
          n: b.n, x: b.x, y: b.y, active: b.active, orient: b.orient && b.orient.slice()
        }))
      };
    }

    serialize() {
      return {
        settings: this.settings,
        score: this.score,
        nextBreaker: this.nextBreaker,
        game: this.started ? this.checkpoint : null
      };
    }

    restore(data) {
      if (!data || !data.game) return false;
      this.world.balls = data.game.balls.map((b) => Object.assign(Pool.createBall(b.n, b.x, b.y), b));
      this.state = { ...data.game.state, groups: data.game.state.groups.slice() };
      this.started = true;
      this.startTurn();
      return true;
    }
  }

  Pool.Game = Game;
})(typeof window !== 'undefined' ? window : globalThis);
