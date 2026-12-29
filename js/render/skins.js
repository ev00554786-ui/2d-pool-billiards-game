/* Table, ball and cue appearances. Skins are paint only: nothing here is read by
 * the physics or the rules. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});

  const tables = [
    {
      id: 'classic', name: 'Classic Tournament Green',
      cloth: '#0d6b41', nose: '#17935a', back: '#064428',
      rail: ['#7c421d', '#5d2d12', '#76391a', '#55290f', '#6b3417'], finish: 'wood',
      trim: '#c9a566', sight: '#efe3c4', liner: '#1d100a'
    },
    {
      id: 'blue', name: 'Professional Tournament Blue',
      cloth: '#1666a8', nose: '#2a8ad0', back: '#0a3c6b',
      rail: ['#2b2f36', '#15181d', '#262a31', '#101217', '#22262c'], finish: 'lacquer',
      trim: '#b9c4cf', sight: '#f4f7fa', liner: '#0b0c0f'
    },
    {
      id: 'black', name: 'Dark Championship Black',
      cloth: '#1c1f24', nose: '#343a43', back: '#0c0e11',
      rail: ['#17171a', '#060607', '#141417', '#030304', '#101013'], finish: 'lacquer',
      trim: '#d8b45a', sight: '#d8b45a', liner: '#050505'
    },
    {
      id: 'british', name: 'British Club Green',
      cloth: '#1f5c2a', nose: '#2c7a38', back: '#10381a',
      rail: ['#5a1f12', '#3d1209', '#54190d', '#330d06', '#481509'], finish: 'wood',
      trim: '#b08d46', sight: '#e8d9a8', liner: '#2a150c'
    },
    {
      id: 'red', name: 'Luxury Red',
      cloth: '#8e1f2b', nose: '#b52e3c', back: '#56101a',
      rail: ['#1b0f10', '#090405', '#170b0c', '#050203', '#120809'], finish: 'lacquer',
      trim: '#e0bd68', sight: '#f1d68e', liner: '#14080a'
    },
    {
      id: 'grey', name: 'Modern Grey',
      cloth: '#5b6670', nose: '#75828e', back: '#3a434c',
      rail: ['#aab1b8', '#7f878f', '#9aa1a9', '#6c737b', '#8d949c'], finish: 'metal',
      trim: '#2e353c', sight: '#22282e', liner: '#1c2024'
    },
    {
      id: 'walnut', name: 'Premium Wooden Table',
      cloth: '#12646a', nose: '#1b858c', back: '#093c40',
      rail: ['#9c6a38', '#6d4220', '#b17c42', '#59351a', '#8a5a2c'], finish: 'burl',
      trim: '#f0d9a0', sight: '#fbf3dc', liner: '#3a2414'
    }
  ];

  /* Colours by number 1-7 (stripes 9-15 reuse them), 8, and the snooker set. */
  const standard = ['#f2bd0c', '#1b49b5', '#cf1f27', '#56267f', '#ee6a12', '#0c7440', '#7c1c28', '#111114'];
  const snookerSet = {
    red: '#b3121b', 16: '#f4c818', 17: '#0b7a3c', 18: '#6e3b17', 19: '#1748b8', 20: '#ee86a0', 21: '#0c0c0f'
  };

  const balls = [
    {
      id: 'classic', name: 'Classic American Pool Balls',
      colors: standard, snooker: snookerSet, stripe: '#f4f0e4', badge: '#f7f3e6', ink: '#111111',
      cue: '#f3efe2', dot: '#c4282c', gloss: 0.85, metal: 0
    },
    {
      id: 'tour', name: 'Professional Tournament Balls',
      colors: ['#ffd21f', '#1f5fe0', '#e52a2a', '#e25a9b', '#ff7a14', '#119a55', '#b08150', '#141417'],
      snooker: { ...snookerSet, red: '#d01b24', 20: '#f58bb0' }, stripe: '#ffffff', badge: '#ffffff', ink: '#111111',
      cue: '#fbfaf4', dot: '#1f5fe0', gloss: 1, metal: 0
    },
    {
      id: 'metallic', name: 'Metallic Balls',
      colors: ['#d9a615', '#2f62c9', '#c4343c', '#7a44a8', '#d9701f', '#178a58', '#93303c', '#2b2e35'],
      snooker: { ...snookerSet, red: '#c0222c' }, stripe: '#cfd6de', badge: '#e8edf2', ink: '#14171c',
      cue: '#dfe4ea', dot: '#c4343c', gloss: 1.15, metal: 0.55
    },
    {
      id: 'gold', name: 'Luxury Gold Edition',
      colors: ['#c9971c', '#12306f', '#8c0f1c', '#3d1560', '#a9480c', '#07502e', '#55101a', '#0b0a08'],
      snooker: { ...snookerSet, red: '#8c0f1c' }, stripe: '#e3c46c', badge: '#f3dd9c', ink: '#3a2a04',
      cue: '#f7eed2', dot: '#b08a1e', gloss: 1.1, metal: 0.28
    },
    {
      id: 'custom', name: 'Custom Numbered Balls',
      colors: standard, snooker: snookerSet, stripe: '#f4f0e4', badge: '#f7f3e6', ink: '#111111',
      cue: '#f3efe2', dot: '#c4282c', gloss: 0.85, metal: 0
    }
  ];

  const accents = {
    classic: standard,
    neon: ['#f8f32b', '#1f8bff', '#ff2d55', '#b23bff', '#ff8a00', '#19e68c', '#ff4fd8', '#101014'],
    pastel: ['#f3d775', '#7fa7e8', '#ee8a8f', '#b194d6', '#f5b27a', '#7cc6a0', '#c98a92', '#3b3d46'],
    jewel: ['#c79a00', '#0b2f8a', '#9b0d2a', '#4b0f6b', '#b4540a', '#006048', '#6a0f22', '#0a0a10']
  };
  const badges = { white: ['#f7f3e6', '#111111'], black: ['#121214', '#f4f0e4'], gold: ['#e8c96f', '#2a1d00'] };

  const cues = [
    {
      id: 'wood', name: 'Classic Wooden Cue',
      shaft: ['#a97a3f', '#f1d49a'], forearm: ['#2a120a', '#6e3219'], wrap: ['#0d0d0f', '#3a3a41'],
      butt: ['#2a120a', '#6e3219'], ring: '#d6aa62', ferrule: ['#c9c3b4', '#ffffff'], tip: '#3b78c2'
    },
    {
      id: 'carbon', name: 'Carbon Fibre Cue',
      shaft: ['#15171a', '#444a52'], forearm: ['#0d0e10', '#30343a'], wrap: ['#060607', '#22242a'],
      butt: ['#0d0e10', '#30343a'], ring: '#d0d6de', ferrule: ['#9aa1a9', '#e6eaef'], tip: '#2d5f9e', weave: true
    },
    {
      id: 'competition', name: 'Professional Competition Cue',
      shaft: ['#c49a62', '#fbe9bf'], forearm: ['#0e1a3a', '#2c4a8f'], wrap: ['#141416', '#45454d'],
      butt: ['#0e1a3a', '#2c4a8f'], ring: '#f2f4f8', ferrule: ['#c9c3b4', '#ffffff'], tip: '#2f6b4f', points: '#f2f4f8'
    },
    {
      id: 'gold', name: 'Luxury Gold Cue',
      shaft: ['#b88a4c', '#f8e2ac'], forearm: ['#8a6410', '#ffdf7a'], wrap: ['#0a0806', '#2b2418'],
      butt: ['#8a6410', '#ffdf7a'], ring: '#fff1b8', ferrule: ['#c9b06a', '#fff6d0'], tip: '#3a2b12', points: '#1a1206'
    }
  ];

  const find = (list, id) => list.find((s) => s.id === id) || list[0];

  /* The concrete skins for a settings object. */
  function resolve(settings) {
    let ball = find(balls, settings.skins.ball);
    if (ball.id === 'custom') {
      const c = settings.custom;
      const [badge, ink] = badges[c.badge] || badges.white;
      ball = { ...ball, colors: accents[c.accent] || standard, badge, ink, numerals: c.numerals };
    }
    return { table: find(tables, settings.skins.table), ball, cue: find(cues, settings.skins.cue) };
  }

  /* The flat colour of ball `n`, for sprites and interface chips. */
  function color(skin, n, snooker) {
    if (n === 0) return skin.cue;
    if (snooker) return n <= 15 ? skin.snooker.red : skin.snooker[n];
    return skin.colors[n === 8 ? 7 : (n - 1) % 8];
  }

  CS.skins = { tables, balls, cues, accents: Object.keys(accents), badges: Object.keys(badges), resolve, color };
})(typeof window !== 'undefined' ? window : globalThis);
