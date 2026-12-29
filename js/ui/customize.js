/* The customization screen: skin cards with pictures and a live preview drawn by
 * the same renderer as the game. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});
  const $ = (id) => document.getElementById(id);
  const CATEGORIES = { table: 'tables', ball: 'balls', cue: 'cues' };
  const ACCENT_LABELS = { classic: 'Classic', neon: 'Neon', pastel: 'Pastel', jewel: 'Jewel' };
  const BADGE_LABELS = { white: 'White', black: 'Black', gold: 'Gold' };
  const NUMERAL_LABELS = { arabic: '1 2 3', roman: 'I II III' };

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /* A canvas sized in CSS pixels, drawn at the screen's density. */
  function canvas(width, height) {
    const node = el('canvas');
    const dpr = Math.min(root.devicePixelRatio || 1, 2);
    node.width = width * dpr;
    node.height = height * dpr;
    node.style.width = `${width}px`;
    node.style.height = `${height}px`;
    const g = node.getContext('2d');
    g.scale(dpr, dpr);
    return { node, g, dpr };
  }

  function tableThumb(skin) {
    const { node, g, dpr } = canvas(120, 68);
    const t = CS.tables.pool;
    const scale = (120 * dpr) / (t.W + 2 * t.margin);
    g.setTransform(scale, 0, 0, scale, t.margin * scale, t.margin * scale);
    CS.draw.table(g, t, skin, scale);
    return node;
  }

  function ballThumb(skin) {
    const { node, g } = canvas(120, 68);
    [[1, 18, 22], [2, 47, 22], [3, 76, 22], [8, 105, 22], [9, 32, 50], [12, 61, 50], [0, 90, 50]].forEach(([n, x, y]) => {
      const sprite = new CS.BallSprite(n, skin, false, '#0d6b41');
      g.drawImage(sprite.render(52, null, false, true), x - 13, y - 13, 26, 26);
    });
    return node;
  }

  function cueThumb(skin) {
    const { node, g } = canvas(120, 68);
    g.translate(8, 56);
    g.rotate(-0.36);
    g.scale(78, 210);
    CS.draw.cue(g, skin, 0, false);
    return node;
  }

  class Customize {
    constructor(settings, onChange) {
      this.settings = settings;
      this.onChange = onChange;
      this.tab = 'table';
      this.previewGame = 'pool';
      this.renderer = new CS.Renderer($('preview'), { rotate: false });
      this.worlds = {};
      for (const button of document.querySelectorAll('[data-tab]')) {
        button.addEventListener('click', () => { this.tab = button.dataset.tab; this.render(); });
      }
      for (const button of document.querySelectorAll('[data-preview]')) {
        button.addEventListener('click', () => { this.previewGame = button.dataset.preview; this.drawPreview(); });
      }
    }

    world(kind) {
      if (!this.worlds[kind]) {
        const w = CS.rules[kind].createWorld(() => 0.5);
        for (const b of w.balls) b.orient = null;
        // Spread a few balls out so their faces can be seen.
        const t = w.table;
        const show = kind === 'pool' ? [1, 10, 3, 12, 8] : [1, 2, 3];
        show.forEach((n, i) => Object.assign(w.ball(n), {
          x: t.W * (0.36 + i * 0.07), y: t.H * (i % 2 ? 0.68 : 0.3)
        }));
        this.worlds[kind] = w;
      }
      return this.worlds[kind];
    }

    render() {
      for (const button of document.querySelectorAll('[data-tab]')) {
        button.setAttribute('aria-selected', String(button.dataset.tab === this.tab));
      }
      const list = CS.skins[CATEGORIES[this.tab]];
      const current = this.settings.skins[this.tab];
      const thumb = { table: tableThumb, ball: ballThumb, cue: cueThumb }[this.tab];
      $('skin-list').replaceChildren(...list.map((skin) => {
        const card = el('button', 'card');
        card.dataset.skin = skin.id;
        card.setAttribute('aria-pressed', String(skin.id === current));
        const shown = skin.id === 'custom'
          ? CS.skins.resolve({ skins: { ...this.settings.skins, ball: 'custom' }, custom: this.settings.custom }).ball
          : skin;
        card.append(thumb(shown), el('span', '', skin.name));
        card.addEventListener('click', () => this.choose(this.tab, skin.id));
        return card;
      }));
      this.renderCustom();
      this.drawPreview();
    }

    renderCustom() {
      const box = $('custom-options');
      box.hidden = !(this.tab === 'ball' && this.settings.skins.ball === 'custom');
      if (box.hidden) return;
      const rows = [
        ['numerals', 'Numbers', Object.keys(NUMERAL_LABELS), NUMERAL_LABELS],
        ['badge', 'Number circle', CS.skins.badges, BADGE_LABELS],
        ['accent', 'Colours', CS.skins.accents, ACCENT_LABELS]
      ];
      box.replaceChildren(...rows.map(([key, title, values, labels]) => {
        const row = el('div', 'option-row');
        row.append(el('span', 'label', title), ...values.map((value) => {
          const button = el('button', '', labels[value]);
          button.dataset.custom = `${key}:${value}`;
          button.setAttribute('aria-pressed', String(this.settings.custom[key] === value));
          button.addEventListener('click', () => {
            this.settings.custom[key] = value;
            this.changed();
          });
          return button;
        }));
        return row;
      }));
    }

    choose(category, id) {
      this.settings.skins[category] = id;
      this.changed();
    }

    changed() {
      CS.storage.save(this.settings);
      this.onChange();
      this.render();
    }

    drawPreview() {
      for (const button of document.querySelectorAll('[data-preview]')) {
        button.setAttribute('aria-pressed', String(button.dataset.preview === this.previewGame));
      }
      const world = this.world(this.previewGame);
      const node = $('preview');
      this.renderer.setSkins(CS.skins.resolve(this.settings));
      this.renderer.setTable(world.table);
      this.renderer.resize(node.clientWidth, node.clientHeight);
      const cue = world.cue;
      this.renderer.draw({
        world,
        aim: { angle: Math.atan2(world.table.H * 0.3 - cue.y, world.table.W * 0.36 - cue.x), pull: 0.05, side: 0 }
      });
    }
  }

  CS.Customize = Customize;
})(typeof window !== 'undefined' ? window : globalThis);
