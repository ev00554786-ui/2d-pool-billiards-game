/* Main menu, match setup, settings, help and pause screens. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const $ = (id) => document.getElementById(id);
  const PANELS = ['main', 'setup', 'custom', 'settings', 'help', 'pause'];

  class Menus {
    constructor(game, hud, { onSkins }) {
      this.game = game;
      this.hud = hud;
      this.settings = game.settings;
      this.open = false;
      this.panel = 'main';
      this.back = 'main';
      this.customize = new CS.Customize(this.settings, onSkins);
      this.bind();
    }

    bind() {
      const game = this.game;
      const s = this.settings;
      const on = (id, fn) => $(id).addEventListener('click', (e) => {
        CS.audio.unlock();
        fn(e);
        if (e.detail) e.currentTarget.blur();
      });

      on('menu-resume', () => this.resume());
      on('menu-pool', () => this.setup({ discipline: 'pool' }));
      on('menu-snooker', () => this.setup({ discipline: 'snooker' }));
      on('menu-ai', () => this.setup({ opponent: 'ai' }));
      on('menu-local', () => this.setup({ opponent: 'local' }));
      on('menu-custom', () => this.show('custom', 'main'));
      on('menu-settings', () => this.show('settings', 'main'));
      on('menu-help', () => this.show('help', 'main'));

      on('setup-start', () => {
        this.readSetup();
        this.close();
        game.startMatch();
      });
      on('setup-back', () => this.show('main'));

      on('pause-resume', () => this.resume());
      on('pause-restart', () => { this.close(); game.restartFrame(); });
      on('pause-custom', () => this.show('custom', 'pause'));
      on('pause-settings', () => this.show('settings', 'pause'));
      on('pause-help', () => this.show('help', 'pause'));
      on('pause-main', () => this.show('main'));

      for (const id of ['custom-done', 'settings-done', 'help-back']) on(id, () => this.show(this.back));

      for (const group of ['discipline', 'opponent', 'level', 'raceTo']) {
        for (const button of document.querySelectorAll(`[data-${group.toLowerCase()}]`)) {
          button.addEventListener('click', () => {
            const value = button.dataset[group.toLowerCase()];
            s[group] = group === 'raceTo' ? Number(value) : value;
            this.syncSetup();
            CS.storage.save(s);
          });
        }
      }
      for (const i of [0, 1]) {
        $(`name${i}`).addEventListener('input', (e) => {
          s.names[i] = e.target.value.trim().slice(0, 18);
          CS.storage.save(s);
        });
      }
      $('call-pocket').addEventListener('change', (e) => {
        s.callPocket = e.target.checked;
        CS.storage.save(s);
      });

      $('set-sound').addEventListener('change', (e) => { s.sound = e.target.checked; this.saveSettings(); });
      $('set-volume').addEventListener('input', (e) => { s.volume = e.target.value / 100; this.saveSettings(); CS.audio.tick(); });
      $('set-aim').addEventListener('change', (e) => { s.aimAssist = e.target.value; this.saveSettings(); });
      $('set-targets').addEventListener('change', (e) => { s.showTargets = e.target.checked; this.saveSettings(); });
      $('set-view').addEventListener('change', (e) => this.game.setViewMode(e.target.value));
      $('set-candidates').addEventListener('change', (e) => this.game.setShowCandidates(e.target.checked));
      on('set-reset', () => {
        const fresh = CS.storage.clean(null);
        Object.assign(s, fresh);
        this.saveSettings();
        this.customize.changed();
        this.syncSettings();
      });
    }

    saveSettings() {
      CS.storage.save(this.settings);
      this.hud.applySound();
      this.hud.refresh();
    }

    show(panel, back) {
      this.open = true;
      this.panel = panel;
      if (back) this.back = back;
      this.game.paused = true;
      // Drop a half-charged shot, but leave an applied recommendation as set up.
      if (!this.game.adviceConfigured()) this.game.setPower(0);
      this.game.fast = false;
      $('menu').classList.add('show');
      for (const name of PANELS) $(`panel-${name}`).hidden = name !== panel;
      if (panel === 'main') {
        $('menu-resume').hidden = !this.game.started;
        this.back = 'main';
      }
      if (panel === 'pause') this.back = 'pause';
      if (panel === 'setup') this.syncSetup();
      if (panel === 'settings') this.syncSettings();
      if (panel === 'custom') this.customize.render();
      $('menu').scrollTop = 0;
      const first = $(`panel-${panel}`).querySelector('button:not([hidden])');
      if (first) first.focus({ preventScroll: true });
    }

    main() {
      this.show('main');
    }

    pause() {
      this.show(this.game.started ? 'pause' : 'main');
    }

    setup(preset) {
      Object.assign(this.settings, preset);
      CS.storage.save(this.settings);
      this.show('setup');
    }

    close() {
      this.open = false;
      this.game.paused = false;
      $('menu').classList.remove('show');
      if (document.activeElement) document.activeElement.blur();
    }

    resume() {
      if (this.game.started) this.close();
    }

    /* Escape: open the pause menu, or step back out of a screen. */
    toggle() {
      if (!this.open) this.pause();
      else if (this.panel === 'pause') this.resume();
      else if (this.panel !== 'main') this.show(this.back === this.panel ? 'main' : this.back);
      else this.resume();
    }

    syncSetup() {
      const s = this.settings;
      const mark = (attr, value) => {
        for (const b of document.querySelectorAll(`[data-${attr}]`)) {
          b.setAttribute('aria-pressed', String(b.dataset[attr] === String(value)));
        }
      };
      mark('discipline', s.discipline);
      mark('opponent', s.opponent);
      mark('level', s.level);
      mark('raceto', s.raceTo);
      $('difficulty').hidden = s.opponent !== 'ai';
      $('call-row').hidden = s.discipline !== 'pool';
      $('call-pocket').checked = s.callPocket;
      $('name0').value = s.names[0];
      $('name1').value = s.names[1];
      $('name0').placeholder = s.opponent === 'ai' ? 'You' : 'Player 1';
      $('name1-row').hidden = s.opponent === 'ai';
      $('setup-title').textContent = s.discipline === 'pool' ? 'American 8-Ball' : 'Snooker';
    }

    readSetup() {
      for (const i of [0, 1]) this.settings.names[i] = $(`name${i}`).value.trim().slice(0, 18);
      CS.storage.save(this.settings);
    }

    syncSettings() {
      const s = this.settings;
      $('set-sound').checked = s.sound;
      $('set-volume').value = Math.round(s.volume * 100);
      $('set-aim').value = s.aimAssist;
      $('set-targets').checked = s.showTargets;
      $('set-view').value = s.aiView;
      $('set-candidates').checked = s.showCandidates;
    }
  }

  CS.Menus = Menus;
})(typeof window !== 'undefined' ? window : globalThis);
