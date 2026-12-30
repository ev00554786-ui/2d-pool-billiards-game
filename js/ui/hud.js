/* The in-game interface: scoreboard, status line, declarations, history, toasts
 * and the result and decision dialogs. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const $ = (id) => document.getElementById(id);
  const AIM_LABELS = { off: 'Off', standard: 'Standard', extended: 'Extended', trajectory: 'Trajectory' };

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const press = (node, fn) => node.addEventListener('click', (e) => {
    CS.audio.unlock();
    fn(e);
    // Keep Space / arrows controlling the table after a mouse click.
    if (e.detail) e.currentTarget.blur();
  });

  const SET_UP = 'Recommendation set up: press Shoot or Space, or click the table to aim freely';
  const AIM_HELD = 'Aim line held: drag back and release, or click the table to aim freely';
  const MOVE_CUE = '. Drag the cue ball to move it';

  class HUD {
    constructor(game) {
      this.game = game;
      this.menus = null;           // set by main.js
      this.toastTimer = 0;
      this.restartArmed = 0;
      this.keys = {};
      this.historyOpen = false;
      this.panel = new CS.InsightPanel(game);
      this.bind();
    }

    bind() {
      const game = this.game;
      press($('btn-pause'), () => this.menus.pause());
      press($('btn-restart'), () => {
        // Restarting a ranked frame costs it, so it takes a second press.
        if (game.forfeits && !(Date.now() < this.restartArmed)) {
          this.restartArmed = Date.now() + 4000;
          this.toast('Restarting now counts as a loss. Press Restart again to confirm.', 'warn');
          return;
        }
        this.restartArmed = 0;
        game.restartFrame();
      });
      press($('btn-pocket'), () => game.changePocket());
      press($('btn-aim'), () => game.cycleAimAssist());
      press($('btn-history'), () => this.toggleHistory());
      press($('history-close'), () => this.toggleHistory(false));
      press($('btn-concede'), () => {
        if (game.humanTurn && root.confirm('Concede this frame?')) game.concede();
      });
      press($('btn-fast'), () => { game.fast = !game.fast; this.refresh(); });
      press($('btn-sound'), () => {
        game.settings.sound = !game.settings.sound;
        this.applySound();
        CS.storage.save(game.settings);
      });
      press($('nudge-left'), () => game.nudgeAim((-0.1 * Math.PI) / 180));
      press($('nudge-right'), () => game.nudgeAim((0.1 * Math.PI) / 180));
      press($('again'), () => game.nextFrame());
      press($('to-menu'), () => { this.hideOverlays(); this.menus.main(); });
    }

    applySound() {
      const s = this.game.settings;
      CS.audio.muted = !s.sound;
      CS.audio.volume = s.volume;
      $('btn-sound').querySelector('.wide').textContent = s.sound ? ': on' : ': off';
      $('btn-sound').setAttribute('aria-pressed', String(s.sound));
    }

    skin() {
      return CS.skins.resolve(this.game.settings).ball;
    }

    /* A small picture of ball `n` in the current skin. */
    chip(n, tag = 'span') {
      const snooker = this.game.snooker;
      const node = el(tag, `chip${!snooker && n > 8 ? ' stripe' : ''}`);
      const skin = this.skin();
      node.style.setProperty('--c', CS.skins.color(skin, n, snooker));
      node.style.setProperty('--s', skin.stripe);
      if (!snooker && n) {
        const label = el('b', '', String(n));
        label.style.background = skin.badge;
        label.style.color = skin.ink;
        node.append(label);
      }
      return node;
    }

    /* Rebuild a container only when what it shows has changed. */
    fill(node, key, build) {
      if (this.keys[node.id] === key) return;
      this.keys[node.id] = key;
      node.replaceChildren(...build());
    }

    invalidate() {
      this.keys = {};
    }

    refresh() {
      const g = this.game;
      const { state, world } = g;
      const live = g.phase !== 'idle' && g.phase !== 'over';
      this.shownSetUp = g.adviceConfigured();
      const skinKey = JSON.stringify([g.settings.skins, g.settings.custom]);
      document.body.dataset.game = g.config.discipline;

      for (const p of [0, 1]) {
        const card = $(`player${p}`);
        card.classList.toggle('active', live && state.turn === p);
        card.querySelector('.name').textContent = g.name(p);
        card.querySelector('.frames').textContent = g.score[p];
        const group = card.querySelector('.group');
        const chips = card.querySelector('.chips');
        const points = card.querySelector('.points');
        points.hidden = !g.snooker;
        chips.hidden = g.snooker;

        if (g.snooker) {
          points.textContent = state.scores[p];
          group.textContent = live && state.turn === p && state.breakScore
            ? `Break ${state.breakScore} · High ${state.highBreak[p]}`
            : `High break ${state.highBreak[p]}`;
          continue;
        }
        const set = state.groups[p];
        const left = set ? g.rules.remaining(world, set) : [];
        group.textContent = !set ? 'Open table'
          : left.length ? `${set === 'solids' ? 'Solids' : 'Stripes'} · ${left.length} left` : 'On the 8-ball';
        const balls = set ? (left.length ? left.slice().sort((a, b) => a - b) : [8]) : [];
        this.fill(chips, `${skinKey}|${set}|${balls}`, () =>
          set ? balls.map((n) => this.chip(n)) : Array.from({ length: 7 }, () => el('span', 'chip empty')));
        chips.setAttribute('aria-label', set ? `Balls left: ${balls.join(', ')}` : 'No group yet');
      }

      const [title, hint] = this.status();
      $('turn-title').textContent = title;
      $('turn-hint').textContent = hint;
      $('turn-info').textContent = this.info();
      document.querySelectorAll('.title-room').forEach((room, p) => {
        room.textContent = `${this.who(p)} · ${g.snooker ? 'Break' : '8-ball'}`;
      });
      // The panel keeps room for the longest hints, so a new one never moves the table (style.css).
      $('turn').dataset.roomDeclared = `${g.snooker ? 'Nominated: yellow. ' : 'Called: bottom middle pocket. '}${SET_UP}`;
      $('turn').dataset.roomInHand = `${SET_UP}${MOVE_CUE}`;

      const aiming = g.phase === 'aim';
      $('power').classList.toggle('disabled', !aiming);
      $('spin-box').classList.toggle('disabled', !g.humanTurn);
      $('nudge').classList.toggle('disabled', !aiming);
      $('btn-aim').textContent = `Aim: ${AIM_LABELS[g.settings.aimAssist]}`;
      // Optional controls keep their space, so the table never changes size mid-game.
      const fastShown = live && (g.phase === 'roll' || g.phase === 'ai' || g.fast);
      $('btn-fast').classList.toggle('off', !fastShown);
      $('btn-advise').classList.toggle('yield', fastShown); // they share a slot on small screens
      $('btn-fast').setAttribute('aria-pressed', String(g.fast));
      $('btn-concede').hidden = !g.snooker;
      $('btn-concede').classList.toggle('off', !g.humanTurn);
      $('btn-restart').disabled = !live;

      this.declarations(skinKey);
      this.panel.render();
      this.setSpin(g.spin);
      this.setPower(g.power);
    }

    declarations(skinKey) {
      const g = this.game;
      const aiming = g.phase === 'aim';
      const call = aiming && g.needsCall();
      const nominate = aiming && g.needsNomination();
      // The row is reserved for the whole match and only filled when needed.
      $('declare').hidden = g.phase === 'idle';
      $('declare').classList.toggle('idle', !call && !nominate);
      $('pocket-pick').hidden = !call;
      $('nominate').hidden = !nominate;
      $('btn-pocket').hidden = !(call && !g.callingPocket);

      if (call) {
        $('declare-label').textContent = g.calledPocket === null ? 'Call a pocket' : 'Called';
        const upright = g.upright;
        this.fill($('pocket-pick'), `${upright}|${g.calledPocket}`, () => [0, 1, 2, 3, 4, 5].map((id) => {
          const button = el('button', '', String(id + 1));
          button.dataset.pocket = id;
          button.setAttribute('aria-pressed', String(g.calledPocket === id));
          button.setAttribute('aria-label', `${CS.pocketName(id, upright)} pocket`);
          button.title = `${CS.pocketName(id, upright)} pocket (key ${id + 1})`;
          press(button, () => g.callPocket(id));
          return button;
        }));
      }
      if (nominate) {
        $('declare-label').textContent = g.state.freeBall ? 'Free ball: nominate' : 'Nominate';
        const balls = g.nominees();
        this.fill($('nominate'), `${skinKey}|${balls}|${g.nomination}`, () => balls.map((n) => {
          const button = this.chip(n, 'button');
          button.dataset.ball = n;
          button.setAttribute('aria-pressed', String(g.nomination === n));
          button.setAttribute('aria-label', g.rules.NAMES[n]);
          button.title = `${g.rules.NAMES[n]}${n ? ` (${g.rules.value(n)})` : ''}`;
          press(button, () => g.nominate(n));
          return button;
        }));
      }
    }

    /* The one-line summary of the table. */
    info() {
      const g = this.game;
      const { state, world } = g;
      if (g.phase === 'idle') return '';
      const race = g.config.raceTo > 1 ? `Race to ${g.config.raceTo}` : 'Single frame';
      if (!g.snooker) {
        const left = world.balls.filter((b) => b.active && b.n).length;
        return `${race} · ${left} balls on the table`;
      }
      const reds = g.rules.redsLeft(world);
      const on = state.freeBall ? 'free ball' : state.on === 'red' && reds ? 'a red'
        : state.on === 'colour' ? 'a colour' : g.rules.NAMES[g.rules.lowestColour(world) ?? 21];
      const ahead = Math.abs(state.scores[0] - state.scores[1]);
      return `On: ${on} · Reds: ${reds} · Remaining: ${g.rules.pointsRemaining(state, world)} · Lead: ${ahead}`;
    }

    who(player) {
      const g = this.game;
      return g.isYou(player) ? 'Your turn' : `${g.name(player)} to play`;
    }

    status() {
      const g = this.game;
      const s = g.state;
      if (g.phase === 'idle') return ['Cue Sports', 'Choose a game to begin'];
      if (g.phase === 'over') {
        return [`${g.name(g.winner)} ${g.verb(g.winner, 'win', 'wins')}`, g.matchOver ? 'Match over' : 'Frame over'];
      }
      const who = this.who(s.turn);
      const touch = root.matchMedia('(pointer: coarse)').matches;

      if (g.phase === 'roll' || g.phase === 'stroke') return [who, 'Balls in motion…'];
      if (g.phase === 'decision') return [who, 'Choose how to continue'];
      if (g.phase === 'ai') {
        return [who, g.ai.stage === 'think' ? 'Thinking…'
          : g.ai.stage === 'confirm' ? 'Paused: review the plan, then press Confirm Shot' : 'Lining up…'];
      }
      if (g.phase === 'place') {
        const area = g.zone === 'd' ? ' in the D' : g.zone === 'kitchen' ? ' behind the line' : '';
        return [who, `Ball in hand: ${touch ? 'drag' : 'click'} to place the cue ball${area}`];
      }
      const shoot = g.adviceConfigured() ? SET_UP
        : touch ? 'Drag to aim, pull the power bar to shoot' : g.aimHeld ? AIM_HELD : 'Aim, then drag back and release';
      const move = s.ballInHand ? MOVE_CUE : '';
      if (s.breakShot) return [`${who} · Break`, `${shoot}${move}`];
      if (g.needsCall()) {
        return [`${who} · 8-ball`, g.callingPocket
          ? 'Call your pocket: click it, use the buttons, or press 1-6'
          : `Called: ${CS.pocketName(g.calledPocket, g.upright)} pocket. ${shoot}`];
      }
      if (g.needsNomination()) {
        return [who, g.nomination === null
          ? 'Nominate your ball: aim at it or pick it below'
          : `Nominated: ${g.rules.NAMES[g.nomination]}. ${shoot}`];
      }
      return [who, `${shoot}${move}`];
    }

    setPower(p) {
      $('power-fill').style.height = `${p * 100}%`;
      $('power-value').textContent = `${Math.round(p * 100)}%`;
    }

    setSpin({ side, vert }) {
      const k = 50 / 0.6;
      $('spin-dot').style.left = `${50 + side * k}%`;
      $('spin-dot').style.top = `${50 - vert * k}%`;
    }

    /* ---------- History ---------- */

    history() {
      const list = $('history-list');
      list.replaceChildren(...this.game.history.map((h) => el('li', h.tone, h.text)));
      list.scrollTop = list.scrollHeight;
    }

    toggleHistory(open = !this.historyOpen) {
      this.historyOpen = open;
      $('history').classList.toggle('show', open);
      $('btn-history').setAttribute('aria-pressed', String(open));
      if (open) this.history();
    }

    /* ---------- Messages and dialogs ---------- */

    toast(message, tone = '') {
      const node = $('toast');
      node.textContent = message;
      node.className = `show ${tone}`;
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => { node.className = tone; }, 3000);
    }

    hideOverlays() {
      this.menus.close();
      $('result').classList.remove('show');
      $('decision').classList.remove('show');
    }

    showResult(winner, reason) {
      const g = this.game;
      const won = g.verb(winner, 'win', 'wins');
      $('result-title').textContent = `${g.name(winner)} ${won}${g.matchOver && g.config.raceTo > 1 ? ' the match' : ''}`;
      $('result-reason').textContent = reason;
      const lines = [`Frames: ${g.name(0)} ${g.score[0]} – ${g.score[1]} ${g.name(1)}`];
      if (g.snooker) {
        lines.push(`Points: ${g.state.scores[0]} – ${g.state.scores[1]}`, `High breaks: ${g.state.highBreak.join(' – ')}`);
      }
      $('result-score').textContent = lines.join('\n');
      const rank = this.rankLines(g.rankChange);
      $('result-rank').textContent = rank.join('\n');
      $('result-rank').hidden = !rank.length;
      $('again').textContent = g.matchOver ? 'Play again' : 'Next frame';
      $('result').classList.add('show');
    }

    /* What the frame did to the player's rank, and what comes next. */
    rankLines(change) {
      if (!change) return [];
      if (!change.rated) return ['Practice win: you used Find Best Shot, so your rank is unchanged.'];
      const sign = change.delta >= 0 ? '+' : '−';
      const lines = [`Your rank: ${change.tierAfter} · ${change.after} (${sign}${Math.abs(change.delta)})`];
      if (change.tierAfter !== change.tierBefore) {
        lines.push(change.after > change.before ? `Promoted to ${change.tierAfter}!` : `Moved down to ${change.tierAfter}`);
      }
      if (change.adaptive) {
        lines.push(change.skillAfter > change.skillBefore ? 'Next frame the computer plays a little stronger.'
          : change.skillAfter < change.skillBefore ? 'Next frame the computer eases off a little.'
          : 'The computer stays at the same strength.');
      }
      return lines;
    }

    showDecision(player, res) {
      const g = this.game;
      $('decision-title').textContent = res.illegalBreak ? 'Illegal break' : res.miss ? 'Foul and a miss' : 'Foul';
      $('decision-text').textContent = res.illegalBreak
        ? `${g.name(player)}, fewer than four balls reached a rail.`
        : `${g.name(player)}: ${res.foul}. ${res.penalty} points to you.${res.freeBallAwarded ? ' You have a free ball.' : ''}`;
      $('decision-options').replaceChildren(...res.options.map((o, i) => {
        const button = el('button', i === 0 ? 'primary' : '', o.label);
        button.dataset.option = o.id;
        press(button, () => g.decide(o.id));
        return button;
      }));
      $('decision').classList.add('show');
    }
  }

  CS.HUD = HUD;
})(typeof window !== 'undefined' ? window : globalThis);
