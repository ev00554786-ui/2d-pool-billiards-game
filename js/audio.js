/* All sound effects are synthesised with the Web Audio API, so there are no files. */
(function (root) {
  'use strict';
  const CS = (root.CueSports = root.CueSports || {});

  let ctx = null;
  let master = null;
  let noise = null;
  let muted = false;
  let volume = 0.8;
  let lastClick = 0;
  let lastRail = 0;

  /* Browsers only allow audio after a user gesture; call this from one. */
  function unlock() {
    try {
      if (!ctx) {
        const AC = root.AudioContext || root.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = volume;
        master.connect(ctx.destination);
        noise = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (e) {
      ctx = null; // the game stays playable without sound
    }
  }

  const ready = () => ctx && !muted && ctx.state === 'running';

  function envelope(gain, at, peak, decay) {
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  }

  function tone(freq, peak, decay, { type = 'sine', delay = 0, to = null } = {}) {
    const at = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, at + decay);
    envelope(gain, at, peak, decay);
    osc.connect(gain).connect(master);
    osc.start(at);
    osc.stop(at + decay + 0.02);
  }

  function burst(filterType, freq, peak, decay, delay = 0) {
    const at = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    src.buffer = noise;
    filter.type = filterType;
    filter.frequency.value = freq;
    envelope(gain, at, peak, decay);
    src.connect(filter).connect(gain).connect(master);
    src.start(at, Math.random() * 0.2);
    src.stop(at + decay + 0.02);
  }

  CS.audio = {
    unlock,
    get muted() { return muted; },
    set muted(v) { muted = !!v; },
    set volume(v) {
      volume = Math.max(0, Math.min(1, v));
      if (master) master.gain.value = volume;
    },

    /* speed is the impact speed in metres per second. */
    ballHit(speed) {
      if (!ready() || speed < 0.03 || ctx.currentTime - lastClick < 0.012) return;
      lastClick = ctx.currentTime;
      const v = Math.min(1, Math.pow(speed / 5.5, 0.75));
      tone(2300 + Math.random() * 500, 0.35 * v, 0.045, { type: 'triangle' });
      burst('highpass', 3000, 0.55 * v, 0.03);
    },
    cushion(speed) {
      if (!ready() || speed < 0.08 || ctx.currentTime - lastRail < 0.025) return;
      lastRail = ctx.currentTime;
      const v = Math.min(1, speed / 4.5);
      tone(150, 0.45 * v, 0.11, { to: 70 });
      burst('lowpass', 700, 0.35 * v, 0.07);
    },
    pocket() {
      if (!ready()) return;
      tone(210, 0.6, 0.22, { to: 60 });
      burst('lowpass', 500, 0.5, 0.2);
      tone(120, 0.3, 0.12, { delay: 0.14, to: 80 });
      burst('bandpass', 1300, 0.18, 0.05, 0.2);
      burst('bandpass', 1000, 0.12, 0.05, 0.29);
    },
    cue(power) {
      if (!ready()) return;
      const v = 0.25 + 0.75 * power;
      tone(820, 0.3 * v, 0.06, { type: 'triangle', to: 300 });
      burst('bandpass', 1800, 0.6 * v, 0.045);
    },
    foul() {
      if (!ready()) return;
      tone(240, 0.22, 0.18, { type: 'sawtooth' });
      tone(180, 0.22, 0.28, { type: 'sawtooth', delay: 0.16 });
    },
    win() {
      if (!ready()) return;
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 0.5, { type: 'triangle', delay: i * 0.12 }));
    },
    tick() {
      if (!ready()) return;
      tone(900, 0.08, 0.04, { type: 'triangle' });
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
