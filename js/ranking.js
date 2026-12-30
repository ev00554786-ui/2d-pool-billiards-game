/* The player's rank against the computer, and the adaptive opponent's strength.
 *
 * Rating: Elo, one per game, from frames against the computer.
 * Adaptive strength: a staircase. A win moves the computer up by STEP_UP and a
 * loss moves it down by STEP_DOWN, so it settles where the player wins about
 * STEP_DOWN / (STEP_UP + STEP_DOWN), a little more often than not. It only
 * changes between frames. Everything is kept in this browser. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const KEY = 'cuesports.profile.v1';
  const GAMES = ['pool', 'snooker'];

  const START_RATING = 1000;
  const MIN_RATING = 100;
  const START_SKILL = 1.2;
  const STEP_UP = 0.25;
  const STEP_DOWN = 0.35;
  const CALIBRATION = 4;       // adaptive frames that move twice as far
  const PLACEMENT = 10;        // rated frames with a larger K
  const RECENT = 10;

  /* Strength runs from 0, gentler than Beginner, through the five fixed levels at 1 to 5. */
  const LEVEL_NAMES = ['beginner', 'intermediate', 'advanced', 'professional', 'champion'];
  const AI_RATINGS = [500, 800, 1100, 1400, 1700, 2000];
  const GENTLEST = { aim: 2.4, power: 0.22 }; // execution error at strength 0

  const TIERS = [
    { at: 0, name: 'Rookie' }, { at: 900, name: 'Bronze' }, { at: 1100, name: 'Silver' },
    { at: 1300, name: 'Gold' }, { at: 1500, name: 'Platinum' }, { at: 1700, name: 'Diamond' },
    { at: 1900, name: 'Master' }
  ];

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const tierFor = (rating) => TIERS.reduce((found, t) => (rating >= t.at ? t : found), TIERS[0]).name;
  const nextTier = (rating) => TIERS.find((t) => t.at > rating) || null;

  function aiRating(skill) {
    const s = clamp(skill, 0, 5);
    const i = Math.min(4, Math.floor(s));
    return Math.round(AI_RATINGS[i] + (AI_RATINGS[i + 1] - AI_RATINGS[i]) * (s - i));
  }

  const nearestLevel = (skill) => LEVEL_NAMES[clamp(Math.round(skill), 1, 5) - 1];
  const levelSkill = (name) => LEVEL_NAMES.indexOf(name) + 1;

  /* Search settings for any strength. Aim and power error fall smoothly; how
   * widely the computer searches steps up at each whole level. */
  function tune(skill) {
    const s = clamp(skill, 0, 5);
    const level = (i) => CS.ai.LEVELS[LEVEL_NAMES[clamp(i, 1, 5) - 1]];
    const from = Math.floor(s), t = s - from;
    const low = from === 0 ? { ...level(1), ...GENTLEST } : level(from);
    const high = level(from + 1);
    const ratio = (a, b) => a * Math.pow(b / a, t);
    const mix = (a, b) => a + (b - a) * t;
    return {
      ...low,
      aim: ratio(low.aim, high.aim),
      power: ratio(low.power, high.power),
      maxCut: mix(low.maxCut, high.maxCut),
      caution: mix(low.caution ?? 1, high.caution ?? 1)
    };
  }

  const fresh = () => ({
    rating: START_RATING, best: START_RATING, wins: 0, losses: 0, streak: 0,
    skill: START_SKILL, adapted: 0, recent: []
  });

  /* Stored data may be missing, stale or hand-edited, so each field is checked. */
  function clean(data) {
    const number = (v, fallback, lo, hi) => (Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
    const count = (v) => Math.floor(number(v, 0, 0, 1e6));
    const profile = { version: 1 };
    for (const game of GAMES) {
      const d = (data && data.version === 1 && data[game]) || {};
      const base = fresh();
      const rating = Math.round(number(d.rating, base.rating, MIN_RATING, 4000));
      profile[game] = {
        rating,
        best: Math.max(rating, Math.round(number(d.best, rating, MIN_RATING, 4000))),
        wins: count(d.wins),
        losses: count(d.losses),
        streak: Math.trunc(number(d.streak, 0, -1e6, 1e6)),
        skill: number(d.skill, base.skill, 0, 5),
        adapted: count(d.adapted),
        recent: (Array.isArray(d.recent) ? d.recent : []).slice(-RECENT)
          .filter((r) => r && typeof r.won === 'boolean' && Number.isFinite(r.delta))
          .map((r) => ({ won: r.won, delta: r.delta }))
      };
    }
    return profile;
  }

  /* Judge one frame. `skill` is the strength played; `adaptive` moves the staircase.
   * A win with help from Find Best Shot earns nothing; a loss still counts. */
  function record(entry, { won, skill, adaptive, assisted }) {
    const before = entry.rating;
    const change = {
      won, adaptive, rated: !(assisted && won),
      before, after: before, delta: 0,
      tierBefore: tierFor(before), tierAfter: tierFor(before),
      skillBefore: entry.skill, skillAfter: entry.skill
    };
    if (!change.rated) return change;

    const played = entry.wins + entry.losses;
    const expected = 1 / (1 + Math.pow(10, (aiRating(skill) - before) / 400));
    const k = played < PLACEMENT ? 48 : 24;
    entry.rating = Math.max(MIN_RATING, before + Math.round(k * ((won ? 1 : 0) - expected)));
    entry.best = Math.max(entry.best, entry.rating);
    if (won) entry.wins++; else entry.losses++;
    entry.streak = won ? Math.max(0, entry.streak) + 1 : Math.min(0, entry.streak) - 1;

    if (adaptive) {
      const pace = entry.adapted < CALIBRATION ? 2 : 1;
      entry.skill = clamp(skill + (won ? STEP_UP : -STEP_DOWN) * pace, 0, 5);
      entry.adapted++;
    }
    change.after = entry.rating;
    change.delta = entry.rating - before;
    change.tierAfter = tierFor(entry.rating);
    change.skillAfter = entry.skill;
    entry.recent = [...entry.recent, { won, delta: change.delta }].slice(-RECENT);
    return change;
  }

  /* The profile in the browser's storage. Read before every change, so two tabs
   * do not overwrite each other; kept in memory where storage is unavailable. */
  function createStore(getStorage = () => root.localStorage) {
    let memory = clean(null);
    const load = () => {
      try {
        const raw = getStorage().getItem(KEY);
        if (raw !== null) memory = clean(JSON.parse(raw));
      } catch (e) { /* unavailable or unreadable: keep what this visit has */ }
      return memory;
    };
    const save = () => {
      try {
        getStorage().setItem(KEY, JSON.stringify(memory));
      } catch (e) { /* the rank then lasts this visit */ }
    };
    return {
      get: (game) => load()[game],
      record(game, result) {
        const change = record(load()[game], result);
        save();
        return change;
      },
      reset() {
        memory = clean(null);
        save();
      }
    };
  }

  CS.ranking = {
    KEY, START_RATING, START_SKILL, STEP_UP, STEP_DOWN, LEVEL_NAMES, TIERS,
    tierFor, nextTier, aiRating, nearestLevel, levelSkill, tune, clean, record, createStore
  };
})(typeof window !== 'undefined' ? window : globalThis);
