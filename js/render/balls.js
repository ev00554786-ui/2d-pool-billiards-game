/* Draws balls as lit 3D spheres. Each pixel is mapped back onto the ball through
 * its orientation matrix, so numbers and stripes really roll with the ball. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});

  const TEX = 64;
  const NUMBER_COS = Math.cos(0.56);   // angular radius of the number circle
  const NUMBER_SIN = Math.sin(0.56);
  const STRIPE_HALF = 0.6;
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV'];

  const textures = new Map();
  const geometry = new Map();

  const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

  function numberTexture(n, skin) {
    const label = skin.numerals === 'roman' ? ROMAN[n] : String(n);
    const key = `${label}|${skin.badge}|${skin.ink}`;
    if (textures.has(key)) return textures.get(key);
    const c = document.createElement('canvas');
    c.width = c.height = TEX;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = skin.badge;
    g.fillRect(0, 0, TEX, TEX);
    g.fillStyle = skin.ink;
    const size = skin.numerals === 'roman' ? [0, 46, 42, 34, 28][label.length] || 28 : n > 9 ? 40 : 48;
    g.font = `bold ${size}px "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, TEX / 2, TEX / 2 + 2);
    if (skin.numerals !== 'roman' && (n === 6 || n === 9)) g.fillRect(TEX / 2 - 10, TEX - 13, 20, 4);
    const data = g.getImageData(0, 0, TEX, TEX).data;
    textures.set(key, data);
    return data;
  }

  function normalize(x, y, z) {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  }

  /* Per-pixel normal, coverage and lighting for a sprite of `size` pixels. */
  function sphere(size) {
    if (geometry.has(size)) return geometry.get(size);
    const half = size / 2;
    const radius = half - 0.5;
    const light = normalize(-0.42, -0.55, -0.72);
    const pixels = [];
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        let x = (px + 0.5 - half) / radius;
        let y = (py + 0.5 - half) / radius;
        const r = Math.hypot(x, y);
        const alpha = Math.max(0, Math.min(1, (1 - r) * radius + 0.5));
        if (alpha <= 0) continue;
        if (r > 0.999) { x *= 0.999 / r; y *= 0.999 / r; }
        const z = -Math.sqrt(Math.max(0, 1 - x * x - y * y));
        const ndl = x * light[0] + y * light[1] + z * light[2];
        // Mirror reflection of the lamp towards the viewer (0, 0, -1).
        const rz = 2 * ndl * z - light[2];
        const spec = Math.pow(Math.max(0, -rz), 38) * 0.85 + Math.pow(Math.max(0, -rz), 6) * 0.1;
        const shade = 0.34 + 0.78 * Math.max(0, ndl);
        const bounce = Math.pow(1 + z, 2) * 22; // light off the cloth at the rim
        // Bright and dark bands of the room, for metallic finishes.
        const env = Math.sin(y * 7.5 + x * 1.5) * 0.5 + Math.pow(1 + z, 3) * 0.9 - 0.05;
        pixels.push({ o: (py * size + px) * 4, x, y, z, alpha: alpha * 255, shade, spec: spec * 255, bounce, env });
      }
    }
    geometry.set(size, pixels);
    return pixels;
  }

  /* A random but mostly face-up starting orientation. */
  function randomOrientation() {
    const tilt = (Math.random() - 0.5) * 0.9;
    const axis = Math.random() * Math.PI * 2;
    const spin = (Math.random() - 0.5) * 1.6;
    const ax = Math.cos(axis), ay = Math.sin(axis);
    const c = Math.cos(tilt), s = Math.sin(tilt), t = 1 - c;
    const tiltM = [t * ax * ax + c, t * ax * ay, s * ay, t * ax * ay, t * ay * ay + c, -s * ax, -s * ay, s * ax, c];
    const cz = Math.cos(spin), sz = Math.sin(spin);
    const spinM = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
    const out = new Array(9).fill(0);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        for (let k = 0; k < 3; k++) out[i * 3 + j] += tiltM[i * 3 + k] * spinM[k * 3 + j];
      }
    }
    return out;
  }

  const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  class BallSprite {
    constructor(n, skin, snooker, floor) {
      this.n = n;
      this.skin = skin;
      this.snooker = snooker;
      this.floor = hexToRgb(floor);
      this.canvas = document.createElement('canvas');
      this.g = this.canvas.getContext('2d');
      this.key = '';
      this.image = null;
    }

    /* portrait: the table is drawn turned 90 degrees, so turn the ball with it. */
    render(size, orient, portrait, dirty) {
      const key = `${size}|${portrait}`;
      if (key === this.key && !dirty) return this.canvas;
      if (key !== this.key) {
        this.canvas.width = this.canvas.height = size;
        this.image = this.g.createImageData(size, size);
        this.key = key;
      }
      const { n, skin, snooker } = this;
      const m = orient || IDENTITY;
      const out = this.image.data;
      const base = hexToRgb(CS.skins.color(skin, n, snooker));
      const numbered = !snooker && n > 0;
      const tex = numbered ? numberTexture(n, skin) : null;
      const striped = numbered && n > 8;
      const stripe = hexToRgb(skin.stripe);
      const dot = hexToRgb(skin.dot);
      const floor = this.floor;

      for (const p of sphere(size)) {
        const vx = portrait ? -p.y : p.x;
        const vy = portrait ? p.x : p.y;
        // World normal -> ball-local coordinates (transpose of the orientation).
        const lx = m[0] * vx + m[3] * vy + m[6] * p.z;
        const ly = m[1] * vx + m[4] * vy + m[7] * p.z;
        const lz = m[2] * vx + m[5] * vy + m[8] * p.z;

        let r = base[0], g = base[1], b = base[2];
        if (n === 0) {
          // Six small dots make cue ball spin visible.
          if (Math.abs(lx) > 0.975 || Math.abs(ly) > 0.975 || Math.abs(lz) > 0.975) [r, g, b] = dot;
        } else if (numbered) {
          if (striped) {
            // Stripes are white balls with a coloured band.
            const t = Math.max(0, Math.min(1, (Math.abs(ly) - STRIPE_HALF) * size * 0.45 + 0.5));
            r += (stripe[0] - r) * t;
            g += (stripe[1] - g) * t;
            b += (stripe[2] - b) * t;
          }
          if (Math.abs(lz) > NUMBER_COS) {
            const u = ((lz < 0 ? lx : -lx) / NUMBER_SIN + 1) * 0.5;
            const v = (ly / NUMBER_SIN + 1) * 0.5;
            const tx = Math.max(0, Math.min(TEX - 1, (u * TEX) | 0));
            const ty = Math.max(0, Math.min(TEX - 1, (v * TEX) | 0));
            const i = (ty * TEX + tx) * 4;
            r = tex[i]; g = tex[i + 1]; b = tex[i + 2];
          }
        }

        const spec = p.spec * skin.gloss;
        const shine = skin.metal * p.env * 120;
        const rim = p.bounce / 255;
        const o = p.o;
        out[o] = r * p.shade + spec + shine + floor[0] * rim;
        out[o + 1] = g * p.shade + spec + shine + floor[1] * rim;
        out[o + 2] = b * p.shade + spec + shine * 1.1 + floor[2] * rim;
        out[o + 3] = p.alpha;
      }
      this.g.putImageData(this.image, 0, 0);
      return this.canvas;
    }
  }

  Object.assign(CS, { BallSprite, randomOrientation });
})(typeof window !== 'undefined' ? window : globalThis);
