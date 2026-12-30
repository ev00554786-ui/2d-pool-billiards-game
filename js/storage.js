/* Player preferences, kept in localStorage where the browser allows it. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const KEY = 'cuesports.settings.v1';

  const DEFAULTS = {
    discipline: 'pool',
    opponent: 'ai',
    level: 'adaptive',
    names: ['', ''],
    raceTo: 1,
    callPocket: true,
    aimAssist: 'standard',
    showTargets: true,
    aiView: 'normal',
    showCandidates: false,
    sound: true,
    volume: 0.8,
    skins: { table: 'classic', ball: 'classic', cue: 'wood' },
    custom: { numerals: 'arabic', badge: 'white', accent: 'classic' }
  };

  const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);

  /* Stored data may be missing, stale or hand-edited, so each field is checked. */
  function clean(data) {
    const d = data && typeof data === 'object' ? data : {};
    const skins = d.skins || {};
    const custom = d.custom || {};
    return {
      discipline: oneOf(d.discipline, ['pool', 'snooker'], DEFAULTS.discipline),
      opponent: oneOf(d.opponent, ['ai', 'local'], DEFAULTS.opponent),
      level: oneOf(d.level, ['adaptive', 'beginner', 'intermediate', 'advanced', 'professional', 'champion'], DEFAULTS.level),
      names: [0, 1].map((i) => String((d.names && d.names[i]) || '').slice(0, 18)),
      raceTo: oneOf(d.raceTo, [1, 2, 3, 5, 7], DEFAULTS.raceTo),
      callPocket: d.callPocket !== false,
      aimAssist: oneOf(d.aimAssist, ['off', 'standard', 'extended', 'trajectory'], DEFAULTS.aimAssist),
      showTargets: d.showTargets !== false,
      aiView: oneOf(d.aiView, ['normal', 'visual', 'tutorial'], DEFAULTS.aiView),
      showCandidates: d.showCandidates === true,
      sound: d.sound !== false,
      volume: typeof d.volume === 'number' ? Math.max(0, Math.min(1, d.volume)) : DEFAULTS.volume,
      skins: {
        table: String(skins.table || DEFAULTS.skins.table),
        ball: String(skins.ball || DEFAULTS.skins.ball),
        cue: String(skins.cue || DEFAULTS.skins.cue)
      },
      custom: {
        numerals: oneOf(custom.numerals, ['arabic', 'roman'], 'arabic'),
        badge: oneOf(custom.badge, ['white', 'black', 'gold'], 'white'),
        accent: oneOf(custom.accent, ['classic', 'neon', 'pastel', 'jewel'], 'classic')
      }
    };
  }

  function load() {
    try {
      return clean(JSON.parse(root.localStorage.getItem(KEY)));
    } catch (e) {
      return clean(null);
    }
  }

  function save(settings) {
    try {
      root.localStorage.setItem(KEY, JSON.stringify(settings));
    } catch (e) { /* storage may be unavailable; the choice lasts this visit */ }
  }

  CS.storage = { load, save, clean, KEY };
})(typeof window !== 'undefined' ? window : globalThis);
