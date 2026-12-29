/* Everything outside the canvas: scoreboard, status line, menus and messages. */
(function (root) {
  'use strict';
  const Pool = (root.Pool = root.Pool || {});

  const $ = (id) => document.getElementById(id);

  class UI {
    constructor(game) {
      this.game = game;
      this.toastTimer = 0;
      this.chipKeys = ['', ''];
      this.menuOpen = false;
      this.bindButtons();
      this.showMenu();
    }

    bindButtons() {
      const game = this.game;
      const on = (id, fn) => $(id).addEventListener('click', (e) => {
        Pool.audio.unlock();
        fn(e);
        // Keep Space / arrows controlling the table after a mouse click.
        if (e.detail) e.currentTarget.blur();
      });

      on('menu-play', () => {
        if (game.started) this.closeMenu();
        else {
          this.closeMenu();
          game.newGame();
        }
      });
      on('menu-mode', () => this.showPanel('mode'));
      on('menu-restart', () => { this.closeMenu(); game.newGame(); });
      on('menu-help', () => this.showPanel('help'));
      on('mode-back', () => this.showPanel('main'));
      on('help-back', () => this.showPanel('main'));
      on('btn-menu', () => this.showMenu());
      on('btn-pocket', () => game.changePocket());
      on('btn-restart', () => game.newGame());
      on('btn-sound', () => this.setMuted(!Pool.audio.muted));
      on('again', () => game.newGame());
      on('to-menu', () => { this.hideOverlays(); this.showMenu(); });
      on('accept-table', () => game.decide(false));
      on('rerack', () => game.decide(true));

      for (const button of document.querySelectorAll('[data-mode]')) {
        button.addEventListener('click', () => this.setMode(button.dataset.mode));
      }
      for (const button of document.querySelectorAll('[data-level]')) {
        button.addEventListener('click', () => {
          game.settings.difficulty = button.dataset.level;
          this.syncSettings();
        });
      }
      $('call-pocket').addEventListener('change', (e) => {
        game.settings.callPocket = e.target.checked;
        game.state.callPocket = e.target.checked;
        this.syncSettings();
      });
    }

    setMode(mode) {
      const game = this.game;
      if (mode !== game.settings.mode) {
        game.settings.mode = mode;
        game.resetMatch();
        game.reset(0);
        game.phase = 'idle';
        game.started = false;
        this.chipKeys = ['', ''];
      }
      this.syncSettings();
      this.refresh();
    }

    setMuted(muted) {
      Pool.audio.muted = muted;
      $('btn-sound').textContent = muted ? 'Sound: off' : 'Sound: on';
      $('btn-sound').setAttribute('aria-pressed', String(!muted));
      this.save();
    }

    syncSettings() {
      const s = this.game.settings;
      for (const b of document.querySelectorAll('[data-mode]')) {
        b.setAttribute('aria-pressed', String(b.dataset.mode === s.mode));
      }
      for (const b of document.querySelectorAll('[data-level]')) {
        b.setAttribute('aria-pressed', String(b.dataset.level === s.difficulty));
      }
      $('difficulty').hidden = s.mode !== 'ai';
      $('call-pocket').checked = s.callPocket;
      $('menu-summary').textContent = s.mode === 'ai'
        ? `Vs computer · ${s.difficulty}`
        : 'Two players · same screen';
      this.save();
    }

    save() {
      try {
        localStorage.setItem('pool.settings', JSON.stringify({ ...this.game.settings, muted: Pool.audio.muted }));
      } catch (e) { /* storage may be unavailable */ }
    }

    load() {
      try {
        const data = JSON.parse(localStorage.getItem('pool.settings'));
        if (data) {
          const s = this.game.settings;
          if (data.mode === 'ai' || data.mode === 'pvp') s.mode = data.mode;
          if (Pool.ai.LEVELS[data.difficulty]) s.difficulty = data.difficulty;
          s.callPocket = data.callPocket !== false;
          this.game.state.callPocket = s.callPocket;
          Pool.audio.muted = !!data.muted;
        }
      } catch (e) { /* ignore bad or missing storage */ }
      this.setMuted(Pool.audio.muted);
      this.syncSettings();
    }

    /* ---------- Overlays ---------- */

    showPanel(name) {
      for (const panel of ['main', 'mode', 'help']) $(`panel-${panel}`).hidden = panel !== name;
      $('menu-play').textContent = this.game.started ? 'Resume' : 'Play';
      const first = $(`panel-${name}`).querySelector('button');
      if (first) first.focus({ preventScroll: true });
    }

    showMenu() {
      this.menuOpen = true;
      this.game.paused = true;
      this.game.setPower(0);
      $('menu').classList.add('show');
      this.showPanel('main');
    }

    closeMenu() {
      this.menuOpen = false;
      this.game.paused = false;
      $('menu').classList.remove('show');
      if (document.activeElement) document.activeElement.blur();
    }

    toggleMenu() {
      if (!this.menuOpen) this.showMenu();
      else if (this.game.started) this.closeMenu();
    }

    hideOverlays() {
      this.closeMenu();
      $('result').classList.remove('show');
      $('decision').classList.remove('show');
    }

    showResult(winner, reason) {
      const g = this.game;
      const you = g.settings.mode === 'ai' && winner === 0;
      $('result-title').textContent = you ? 'You win!' : `${g.name(winner)} wins`;
      $('result-reason').textContent = reason;
      $('result-score').textContent = `Racks won — ${g.name(0)}: ${g.score[0]} · ${g.name(1)}: ${g.score[1]}`;
      $('result').classList.add('show');
    }

    showDecision(player) {
      $('decision-text').textContent =
        `${this.game.name(player)}, the break was illegal. Play the table as it lies, or rack again and break yourself.`;
      $('decision').classList.add('show');
    }

    toast(message, tone = '') {
      const el = $('toast');
      el.textContent = message;
      el.className = `show ${tone}`;
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => { el.className = tone; }, 2800);
    }

    /* ---------- HUD ---------- */

    setPower(p) {
      $('power-fill').style.height = `${p * 100}%`;
      $('power-value').textContent = `${Math.round(p * 100)}%`;
    }

    setSpin({ side, vert }) {
      const k = 50 / 0.7;
      $('spin-dot').style.left = `${50 + side * k}%`;
      $('spin-dot').style.top = `${50 - vert * k}%`;
    }

    refresh() {
      const g = this.game;
      const { state, world } = g;
      const live = g.phase !== 'idle' && g.phase !== 'over';

      for (const p of [0, 1]) {
        const card = $(`player${p}`);
        card.classList.toggle('active', live && state.turn === p);
        card.querySelector('.name').textContent = g.name(p);
        card.querySelector('.score').textContent = g.score[p];

        const group = state.groups[p];
        const left = group ? Pool.rules.remaining(world, group) : [];
        card.querySelector('.group').textContent = !group ? 'Open table'
          : left.length ? `${group === 'solids' ? 'Solids' : 'Stripes'} · ${left.length} left` : 'On the 8-ball';

        const chips = group ? (left.length ? left : [8]) : [];
        const key = `${group}:${chips.join(',')}`;
        if (key !== this.chipKeys[p]) {
          this.chipKeys[p] = key;
          const box = card.querySelector('.chips');
          box.replaceChildren(...(group ? chips.sort((a, b) => a - b).map(chip) : Array.from({ length: 7 }, emptyChip)));
          box.setAttribute('aria-label', group ? `Balls left: ${chips.join(', ')}` : 'No group yet');
        }
      }

      const [title, hint] = this.status();
      $('turn-title').textContent = title;
      $('turn-hint').textContent = hint;
      $('power').classList.toggle('disabled', g.phase !== 'aim');
      $('btn-pocket').hidden = !(g.phase === 'aim' && g.needsCall() && !g.callingPocket);
      $('spin-box').classList.toggle('disabled', !g.humanTurn);
      this.setSpin(g.spin);
      this.setPower(g.power);
    }

    status() {
      const g = this.game;
      const s = g.state;
      if (g.phase === 'idle') return ['8-Ball Pool', 'Press Play to rack up'];
      if (g.phase === 'over') return [`${g.name(s.winner)} ${g.name(s.winner) === 'You' ? 'win' : 'wins'}`, 'Rack over'];
      const you = g.name(s.turn) === 'You';
      const who = you ? 'Your turn' : `${g.name(s.turn)}'s turn`;
      const touch = matchMedia('(pointer: coarse)').matches;

      if (g.phase === 'roll' || g.phase === 'stroke') return [who, 'Balls in motion…'];
      if (g.phase === 'decision') return [who, 'Choose how to continue'];
      if (g.phase === 'ai') return [who, g.ai.stage === 'think' ? 'Thinking…' : 'Lining up…'];
      if (g.phase === 'place') {
        return [who, `Ball in hand: ${touch ? 'drag' : 'click'} to place the cue ball${s.kitchen ? ' behind the line' : ''}`];
      }
      const shoot = touch ? 'Drag to aim, pull the power bar to shoot' : 'Aim, then drag back and release';
      if (s.breakShot) return [`${who} · Break`, `${shoot}. Drag the cue ball to move it`];
      if (g.needsCall()) {
        return [`${who} · 8-ball`, g.callingPocket
          ? 'Click a pocket to call your shot'
          : `Called: ${Pool.pocketName(g.calledPocket, g.upright)} pocket. ${shoot}`];
      }
      return [who, s.ballInHand ? `${shoot}. Drag the cue ball to move it` : shoot];
    }
  }

  function chip(n) {
    const el = document.createElement('span');
    el.className = `chip${n > 8 ? ' stripe' : ''}`;
    el.style.setProperty('--c', Pool.ballColor(n));
    const label = document.createElement('b');
    label.textContent = n;
    el.append(label);
    return el;
  }

  function emptyChip() {
    const el = document.createElement('span');
    el.className = 'chip empty';
    return el;
  }

  Pool.UI = UI;
})(typeof window !== 'undefined' ? window : globalThis);
