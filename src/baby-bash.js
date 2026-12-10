(() => {
  const canvas = document.getElementById('sky');
  const ctx = canvas.getContext('2d');
  const startEl = document.getElementById('start');
  const hintEl = document.getElementById('hint');
  const exitEl = document.getElementById('exit');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Dressed up for Halloween all of October, and for Christmas from 12 November to 6 January. The
  // theme chooser on the start card picks either on any day, or Everyday, or Auto (by the date), and
  // is remembered; ?halloween=1/0 and ?christmas=1/0 in the address beat it. Never both at once: one
  // that was asked for beats one that's only on because of the date, and if both were, Christmas wins.
  const KEY = 'baby-bash';
  const pickEl = document.getElementById('theme-pick');
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
  let query, HALLOWEEN, XMAS;
  function season(key, inSeason) {
    const ask = query.get(key);
    if (ask === '1' || ask === '0') return ask === '1';
    if (typeof saved[key] === 'boolean') return saved[key];
    return inSeason;
  }
  function seasons() {
    query = new URLSearchParams(location.search);
    const today = new Date();
    HALLOWEEN = season('halloween', today.getMonth() === 9);
    XMAS = season('christmas', (today.getMonth() === 10 && today.getDate() >= 12) || today.getMonth() === 11 || (today.getMonth() === 0 && today.getDate() <= 6));
    if (HALLOWEEN && XMAS) {
      const asked = k => query.get(k) === '1' || saved[k] === true;
      if (asked('christmas') || !asked('halloween')) HALLOWEEN = false; else XMAS = false;
    }
  }
  seasons();
  const dressed = () => HALLOWEEN || XMAS;
  function dressUp() {
    document.body.classList.toggle('halloween', HALLOWEEN);
    document.body.classList.toggle('christmas', XMAS);
    startEl.querySelector('.boo').hidden = !HALLOWEEN;
    startEl.querySelector('.merry-tag').hidden = !XMAS;
  }
  dressUp();

  let W = 0, H = 0, DPR = 1;
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    canvas.width = W * DPR; canvas.height = H * DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#0b0a1f'; ctx.fillRect(0, 0, W, H);
  }
  addEventListener('resize', resize);
  resize();

  /* ---------- Sound ---------- */
  // C major pentatonic across ~3 octaves: no wrong notes, however it's mashed.
  const PENTA = [0, 2, 4, 7, 9];
  const NOTES = [];
  for (let oct = 0; oct < 3; oct++) for (const s of PENTA) NOTES.push(48 + oct * 12 + s); // C3..A5
  const midiHz = m => 440 * Math.pow(2, (m - 69) / 12);

  let ac = null, master = null, voices = 0;
  const MAX_VOICES = 14;

  function initAudio() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac = new AC();
    // Gentle on little ears: low master level, then a limiter so stacked notes never get loud.
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 12;
    comp.attack.value = 0.003; comp.release.value = 0.25;
    master = ac.createGain();
    master.gain.value = 0.32;
    // Soft echo for a dreamy tail
    const delay = ac.createDelay(1); delay.delayTime.value = 0.28;
    const fb = ac.createGain(); fb.gain.value = 0.28;
    const wet = ac.createGain(); wet.gain.value = 0.22;
    const tone = ac.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 2400;
    master.connect(comp);
    master.connect(delay); delay.connect(tone); tone.connect(fb); fb.connect(delay); tone.connect(wet); wet.connect(comp);
    comp.connect(ac.destination);
  }

  function env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  function track(node, end) {
    voices++;
    node.onended = () => { voices--; };
    node.stop(end);
  }

  const SYNTHS = [
    // Pluck: bright triangle with a quick fade
    (f, t, vel) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      env(g, t, 0.5 * vel, 0.005, 0.7);
      o.connect(g).connect(master); o.start(t); track(o, t + 0.8);
    },
    // Bell: sine FM, glassy and soft
    (f, t, vel) => {
      const car = ac.createOscillator(), mod = ac.createOscillator();
      const mg = ac.createGain(), g = ac.createGain();
      car.type = 'sine'; car.frequency.value = f * 2;
      mod.type = 'sine'; mod.frequency.value = f * 2 * 3.5;
      mg.gain.setValueAtTime(f * 2.5, t); mg.gain.exponentialRampToValueAtTime(1, t + 1.2);
      mod.connect(mg).connect(car.frequency);
      env(g, t, 0.28 * vel, 0.004, 1.4);
      car.connect(g).connect(master);
      car.start(t); mod.start(t); mod.stop(t + 1.5); track(car, t + 1.5);
    },
    // Bloop: sine that swoops down, like a bubble
    (f, t, vel) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f * 2, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.12);
      env(g, t, 0.55 * vel, 0.006, 0.45);
      o.connect(g).connect(master); o.start(t); track(o, t + 0.55);
    },
    // Pad: two detuned saws through a closing filter
    (f, t, vel) => {
      const a = ac.createOscillator(), b = ac.createOscillator();
      const lp = ac.createBiquadFilter(), g = ac.createGain();
      a.type = b.type = 'sawtooth';
      a.frequency.value = f; b.frequency.value = f; a.detune.value = -9; b.detune.value = 9;
      lp.type = 'lowpass'; lp.Q.value = 4;
      lp.frequency.setValueAtTime(f * 8, t); lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + 0.9);
      env(g, t, 0.16 * vel, 0.03, 1.1);
      a.connect(lp); b.connect(lp); lp.connect(g).connect(master);
      a.start(t); b.start(t); b.stop(t + 1.2); track(a, t + 1.2);
    },
    // Zap: square wave arpeggio up, very short
    (f, t, vel) => {
      const o = ac.createOscillator(), lp = ac.createBiquadFilter(), g = ac.createGain();
      o.type = 'square'; lp.type = 'lowpass'; lp.frequency.value = 1800;
      [1, 1.25, 1.5, 2].forEach((r, i) => o.frequency.setValueAtTime(f * r, t + i * 0.05));
      env(g, t, 0.14 * vel, 0.004, 0.32);
      o.connect(lp).connect(g).connect(master); o.start(t); track(o, t + 0.4);
    },
  ];

  function playNote(noteIdx, synthIdx, vel = 1) {
    if (!ac || voices >= MAX_VOICES) return;
    const t = ac.currentTime + 0.005;
    SYNTHS[synthIdx % SYNTHS.length](midiHz(NOTES[noteIdx % NOTES.length]), t, vel);
  }
  function playChord(rootIdx, synthIdx) {
    [0, 2, 4].forEach((step, i) => {
      if (!ac) return;
      setTimeout(() => playNote(rootIdx + step, synthIdx, 0.7), i * 40);
    });
  }

  // A short run of pentatonic notes, e.g. for milestones
  function arp(idxs, synthIdx, gap, vel) {
    if (!ac) return;
    idxs.forEach((n, i) => setTimeout(() => playNote(n, synthIdx, vel), i * gap));
  }

  /* ---------- Visuals ---------- */
  const particles = [];
  const rings = [];
  const glyphs = [];
  const sweeps = [];    // rainbow waves crossing the screen
  const floaters = [];  // big shapes drifting up
  const later = [];     // { at, fn } timed callbacks, run from the frame loop
  let wordShow = null;  // the spelled word currently on screen
  const MAX_PARTICLES = reduced ? 600 : 1600;
  let bgHue = 250;

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    // Final mix (murmur3 fmix32): without it, codes that differ only in the last
    // character ("KeyA", "KeyB", ...) land on just two hues
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
  }
  const rand = (a, b) => a + Math.random() * (b - a);
  // A key's colour. At Halloween every hue lands in pumpkin orange, purple or slime green; at
  // Christmas in red, green or gold.
  const SPOOKY_HUES = [[18, 40], [262, 296], [88, 128]];
  const MERRY_HUES = [[352, 368], [118, 142], [42, 54]];
  function keyHue(h) {
    if (!dressed()) return h % 360;
    h = Math.abs(Math.floor(h));
    const [a, b] = (XMAS ? MERRY_HUES : SPOOKY_HUES)[h % 3];
    return (a + (h >>> 4) % (b - a)) % 360;
  }
  const spread = () => dressed() ? rand(-12, 12) : rand(-35, 35);

  function burst(x, y, hue, big = false) {
    const count = (big ? 110 : 55) * (reduced ? 0.4 : 1);
    const shape = Math.floor(Math.random() * 3); // 0 dots, 1 stars, 2 mixed
    for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = rand(1.5, big ? 11 : 7.5) * (reduced ? 0.5 : 1);
      particles.push({
        x, y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        r: rand(3, big ? 14 : 10),
        hue: (hue + spread() + 360) % 360,
        life: 1,
        decay: rand(0.008, 0.02),
        star: shape === 1 || (shape === 2 && Math.random() < 0.4),
        spin: rand(-0.15, 0.15), rot: Math.random() * 6.28,
      });
    }
    rings.push({ x, y, r: 10, max: big ? Math.max(W, H) * 0.6 : rand(120, 260), hue, life: 1 });
    if (big) rings.push({ x, y, r: 4, max: Math.max(W, H) * 0.4, hue: dressed() ? keyHue((hue | 0) + 1) : (hue + 120) % 360, life: 1 });
  }

  // Each colour/shape is drawn once to a small sprite, then stamped with drawImage.
  // Far cheaper than building a path and a colour string per particle per frame.
  const SPRITE = 64;
  const sprites = new Map();
  function sprite(hue, star) {
    const key = Math.round(hue / 10) * 4 + (star ? (HALLOWEEN ? 2 : XMAS ? 3 : 1) : 0); // a Halloween star is a bat, a Christmas one a snowflake
    let c = sprites.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = SPRITE;
    const g = c.getContext('2d'), m = SPRITE / 2;
    g.fillStyle = `hsl(${Math.round(hue / 10) * 10}, 100%, 64%)`;
    g.beginPath();
    if (star && HALLOWEEN) {
      // a little bat: two scalloped wings, a round body and pointy ears
      for (const s of [-1, 1]) {
        g.moveTo(m, m - 4);
        g.lineTo(m + s * 18, m - 14); g.lineTo(m + s * 31, m - 6);
        g.quadraticCurveTo(m + s * 24, m + 2, m + s * 22, m + 10); g.quadraticCurveTo(m + s * 17, m + 3, m + s * 12, m + 9);
        g.quadraticCurveTo(m + s * 8, m + 2, m, m + 6);
        g.moveTo(m + s * 3, m - 8); g.lineTo(m + s * 7, m - 19); g.lineTo(m + s * 10, m - 6);
      }
      g.moveTo(m + 11, m); g.arc(m, m, 11, 0, Math.PI * 2);
    } else if (star && XMAS) {
      // a snowflake: six arms, each with a little V near its tip
      g.strokeStyle = `hsl(${Math.round(hue / 10) * 10}, 100%, 80%)`; g.lineWidth = 5; g.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3, cx = Math.cos(a), sy = Math.sin(a);
        g.moveTo(m, m); g.lineTo(m + cx * 28, m + sy * 28);
        for (const s of [-1, 1]) {
          const b = a + s * 0.7;
          g.moveTo(m + cx * 17, m + sy * 17); g.lineTo(m + cx * 17 + Math.cos(b) * 10, m + sy * 17 + Math.sin(b) * 10);
        }
      }
      g.stroke();
      sprites.set(key, c);
      return c;
    } else if (star) {
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 ? m * 0.45 : m - 1, a = -Math.PI / 2 + i * Math.PI / 5;
        g.lineTo(m + Math.cos(a) * rr, m + Math.sin(a) * rr);
      }
      g.closePath();
    } else g.arc(m, m, m - 1, 0, Math.PI * 2);
    g.fill();
    sprites.set(key, c);
    return c;
  }
  // Order doesn't matter, so remove by swapping with the last item instead of splice
  function drop(arr, i) { arr[i] = arr[arr.length - 1]; arr.pop(); }

  /* ---------- Pictures ---------- */
  // Each picture is drawn in a box about 100 units across, centred on (0, 0).
  const EYE = 'hsl(250, 35%, 14%)';
  const disc = (g, x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
  const oval = (g, x, y, rx, ry, c, rot = 0) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2); g.fill(); };
  const poly = (g, c, p) => {
    g.fillStyle = c; g.beginPath(); g.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
    g.closePath(); g.fill();
  };
  const line = (g, c, w, x1, y1, x2, y2) => {
    g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round';
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
  };
  const eyes = (g, x, y, r) => { disc(g, -x, y, r, EYE); disc(g, x, y, r, EYE); };

  const PICS = {
    heart(g) {
      g.fillStyle = 'hsl(345, 90%, 66%)'; g.beginPath(); g.moveTo(0, 38);
      g.bezierCurveTo(-58, -2, -34, -46, 0, -16); g.bezierCurveTo(34, -46, 58, -2, 0, 38); g.fill();
    },
    star(g) {
      g.fillStyle = 'hsl(48, 100%, 62%)'; g.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 22 : 50, a = -Math.PI / 2 + i * Math.PI / 5;
        g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath(); g.fill();
    },
    sun(g) {
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6;
        line(g, 'hsl(36, 100%, 60%)', 7, Math.cos(a) * 34, Math.sin(a) * 34, Math.cos(a) * 48, Math.sin(a) * 48);
      }
      disc(g, 0, 0, 28, 'hsl(46, 100%, 60%)');
      eyes(g, 9, -4, 3); line(g, EYE, 2.5, -8, 8, 8, 8);
    },
    moon(g) {
      g.save();
      g.beginPath(); g.arc(0, 0, 38, 0, Math.PI * 2); g.clip();
      g.fillStyle = 'hsl(50, 90%, 76%)'; g.beginPath();
      g.rect(-60, -60, 120, 120); g.moveTo(50, -8); g.arc(18, -8, 32, 0, Math.PI * 2); g.fill('evenodd');
      g.restore();
    },
    tree(g) {
      poly(g, 'hsl(28, 45%, 38%)', [-7, 10, 7, 10, 7, 46, -7, 46]);
      disc(g, -20, 8, 20, 'hsl(135, 55%, 42%)'); disc(g, 20, 8, 20, 'hsl(135, 55%, 42%)');
      disc(g, 0, -10, 26, 'hsl(140, 60%, 48%)');
    },
    ball(g) {
      g.save();
      g.beginPath(); g.arc(0, 0, 40, 0, Math.PI * 2); g.clip();
      g.fillStyle = 'hsl(0, 80%, 62%)'; g.fillRect(-40, -40, 80, 28);
      g.fillStyle = 'hsl(48, 95%, 62%)'; g.fillRect(-40, -12, 80, 24);
      g.fillStyle = 'hsl(210, 85%, 62%)'; g.fillRect(-40, 12, 80, 28);
      g.restore();
    },
    car(g) {
      const red = 'hsl(355, 80%, 60%)';
      poly(g, red, [-26, -2, -14, -24, 18, -24, 30, -2]);
      poly(g, red, [-44, -2, 44, -2, 44, 22, -44, 22]);
      poly(g, 'hsl(200, 70%, 78%)', [-20, -4, -12, -19, -1, -19, -1, -4]);
      poly(g, 'hsl(200, 70%, 78%)', [4, -4, 4, -19, 15, -19, 23, -4]);
      for (const x of [-24, 24]) { disc(g, x, 24, 11, EYE); disc(g, x, 24, 4, 'hsl(250, 15%, 60%)'); }
    },
    cat(g) {
      const c = 'hsl(28, 95%, 62%)';
      poly(g, c, [-30, -4, -28, -42, -6, -24]); poly(g, c, [30, -4, 28, -42, 6, -24]);
      poly(g, 'hsl(345, 80%, 78%)', [-25, -8, -24, -32, -11, -21]); poly(g, 'hsl(345, 80%, 78%)', [25, -8, 24, -32, 11, -21]);
      disc(g, 0, 6, 32, c); eyes(g, 11, 0, 4);
      poly(g, 'hsl(345, 80%, 72%)', [-4, 9, 4, 9, 0, 14]);
      for (const s of [-1, 1]) {
        line(g, 'hsl(40, 60%, 88%)', 1.8, s * 14, 13, s * 42, 8);
        line(g, 'hsl(40, 60%, 88%)', 1.8, s * 14, 17, s * 42, 19);
      }
    },
    dog(g) {
      oval(g, -30, -2, 10, 22, 'hsl(25, 50%, 34%)', 0.25); oval(g, 30, -2, 10, 22, 'hsl(25, 50%, 34%)', -0.25);
      oval(g, 0, 4, 28, 32, 'hsl(30, 55%, 52%)');
      oval(g, 0, 18, 15, 11, 'hsl(32, 60%, 74%)'); oval(g, 0, 12, 6, 4, EYE);
      eyes(g, 11, -6, 4);
      oval(g, 0, 31, 5, 6, 'hsl(350, 80%, 68%)');
    },
    cow(g) {
      const face = 'hsl(40, 35%, 86%)';
      poly(g, 'hsl(40, 50%, 70%)', [-14, -26, -22, -46, -6, -32]); poly(g, 'hsl(40, 50%, 70%)', [14, -26, 22, -46, 6, -32]);
      oval(g, -34, -8, 12, 7, face, 0.4); oval(g, 34, -8, 12, 7, face, -0.4);
      oval(g, 0, 0, 30, 34, face);
      oval(g, -15, -18, 10, 8, 'hsl(250, 20%, 28%)'); oval(g, 19, -6, 8, 10, 'hsl(250, 20%, 28%)');
      oval(g, 0, 20, 20, 13, 'hsl(345, 70%, 78%)'); eyes(g, 7, 20, 3); eyes(g, 12, -6, 3.5);
    },
    pig(g) {
      const pink = 'hsl(340, 80%, 78%)';
      poly(g, 'hsl(340, 70%, 68%)', [-28, -16, -16, -40, -2, -24]); poly(g, 'hsl(340, 70%, 68%)', [28, -16, 16, -40, 2, -24]);
      disc(g, 0, 4, 32, pink); eyes(g, 14, -6, 4);
      oval(g, 0, 10, 15, 11, 'hsl(340, 70%, 68%)'); eyes(g, 5, 10, 2.8);
    },
    bee(g) {
      oval(g, -8, -22, 12, 17, 'hsla(200, 90%, 80%, 0.75)', -0.3); oval(g, 12, -22, 12, 17, 'hsla(200, 90%, 80%, 0.75)', 0.3);
      oval(g, 0, 6, 32, 24, 'hsl(48, 100%, 58%)');
      g.save();
      g.beginPath(); g.ellipse(0, 6, 32, 24, 0, 0, Math.PI * 2); g.clip();
      g.fillStyle = EYE; g.fillRect(-12, -20, 9, 52); g.fillRect(8, -20, 9, 52);
      g.restore();
      disc(g, -22, 0, 4, EYE);
      line(g, EYE, 2, -26, -14, -32, -26); line(g, EYE, 2, -20, -16, -22, -28);
    },
    duck(g) {
      oval(g, -6, 18, 34, 22, 'hsl(50, 100%, 62%)'); oval(g, -10, 18, 16, 10, 'hsl(46, 95%, 50%)', -0.3);
      disc(g, 14, -14, 18, 'hsl(50, 100%, 62%)');
      oval(g, 34, -10, 10, 5, 'hsl(28, 100%, 58%)'); disc(g, 18, -18, 3.5, EYE);
    },
    pumpkin(g) {
      poly(g, 'hsl(85, 45%, 34%)', [-5, -30, -9, -48, 4, -50, 6, -30]);
      oval(g, -20, 4, 22, 34, 'hsl(26, 95%, 50%)'); oval(g, 20, 4, 22, 34, 'hsl(26, 95%, 50%)');
      oval(g, 0, 4, 22, 36, 'hsl(28, 100%, 56%)');
      poly(g, 'hsl(50, 100%, 70%)', [-24, -2, -8, -2, -16, -16]); poly(g, 'hsl(50, 100%, 70%)', [24, -2, 8, -2, 16, -16]);
      g.fillStyle = 'hsl(50, 100%, 70%)'; g.beginPath(); g.moveTo(-26, 12); g.quadraticCurveTo(0, 38, 26, 12); g.quadraticCurveTo(0, 22, -26, 12); g.fill();
    },
    ghost(g) {
      g.fillStyle = 'hsl(260, 60%, 95%)'; g.beginPath(); g.moveTo(-32, 40); g.lineTo(-32, -6);
      g.bezierCurveTo(-32, -52, 32, -52, 32, -6); g.lineTo(32, 40);
      for (let i = 0; i < 4; i++) { const x = 32 - (i + 1) * 16; g.quadraticCurveTo(x + 8, 40 + (i % 2 ? 6 : 12), x, 40); }
      g.fill();
      oval(g, -12, -8, 6, 8, EYE); oval(g, 12, -8, 6, 8, EYE);
      oval(g, 0, 12, 6, 8, EYE);
      disc(g, -22, 6, 5, 'hsla(345, 90%, 75%, 0.6)'); disc(g, 22, 6, 5, 'hsla(345, 90%, 75%, 0.6)');
    },
    bat(g) {
      const c = 'hsl(275, 55%, 55%)';
      for (const s of [-1, 1]) {
        g.fillStyle = c; g.beginPath(); g.moveTo(s * 8, -8); g.lineTo(s * 26, -26); g.lineTo(s * 50, -10);
        g.quadraticCurveTo(s * 40, 0, s * 38, 14); g.quadraticCurveTo(s * 30, 2, s * 22, 12); g.quadraticCurveTo(s * 15, 2, s * 6, 10); g.fill();
        poly(g, c, [s * 4, -14, s * 12, -34, s * 18, -12]);
      }
      disc(g, 0, -2, 18, c);
      disc(g, -7, -5, 4, 'hsl(50, 100%, 75%)'); disc(g, 7, -5, 4, 'hsl(50, 100%, 75%)');
      poly(g, '#fff', [-5, 7, -2, 7, -3.5, 12]); poly(g, '#fff', [2, 7, 5, 7, 3.5, 12]);
    },
    xmastree(g) {
      poly(g, 'hsl(28, 45%, 38%)', [-7, 30, 7, 30, 7, 48, -7, 48]);
      poly(g, 'hsl(135, 55%, 36%)', [-44, 34, 44, 34, 0, -10]);
      poly(g, 'hsl(135, 55%, 40%)', [-34, 10, 34, 10, 0, -30]);
      poly(g, 'hsl(135, 55%, 46%)', [-24, -12, 24, -12, 0, -44]);
      for (const [x, y, h] of [[-20, 24, 0], [14, 26, 48], [-8, 4, 205], [16, 0, 320], [2, -22, 0], [-26, 30, 48]]) disc(g, x, y, 4.5, `hsl(${h}, 95%, 62%)`);
      g.save(); g.translate(0, -46); g.scale(0.28, 0.28); PICS.star(g); g.restore();
    },
    present(g) {
      poly(g, 'hsl(355, 80%, 56%)', [-36, -12, 36, -12, 36, 40, -36, 40]);
      poly(g, 'hsl(355, 80%, 62%)', [-40, -24, 40, -24, 40, -10, -40, -10]);
      g.fillStyle = 'hsl(48, 100%, 60%)'; g.fillRect(-7, -24, 14, 64);
      oval(g, -14, -32, 15, 9, 'hsl(48, 100%, 60%)', 0.45); oval(g, 14, -32, 15, 9, 'hsl(48, 100%, 60%)', -0.45);
      disc(g, 0, -28, 7, 'hsl(44, 100%, 52%)');
    },
    snowman(g) {
      const snow = 'hsl(210, 45%, 95%)';
      line(g, 'hsl(28, 45%, 38%)', 4, -20, 12, -44, -6); line(g, 'hsl(28, 45%, 38%)', 4, 20, 12, 44, -6);
      disc(g, 0, 22, 28, snow); disc(g, 0, -20, 20, snow);
      poly(g, EYE, [-16, -36, 16, -36, 12, -60, -12, -60]); poly(g, EYE, [-22, -38, 22, -38, 22, -34, -22, -34]);
      eyes(g, 7, -24, 3.2); poly(g, 'hsl(28, 100%, 58%)', [-2, -18, 2, -18, 0, -6]);
      poly(g, 'hsl(355, 80%, 58%)', [-20, -4, 20, -4, 20, 3, -20, 3]); poly(g, 'hsl(355, 80%, 58%)', [8, 0, 15, 0, 17, 18, 10, 18]);
      for (const y of [16, 30]) disc(g, 0, y, 3.5, EYE);
    },
    bell(g) {
      const gold = 'hsl(46, 100%, 56%)';
      g.fillStyle = gold; g.beginPath(); g.moveTo(-38, 28);
      g.bezierCurveTo(-26, 18, -30, -34, 0, -34); g.bezierCurveTo(30, -34, 26, 18, 38, 28); g.closePath(); g.fill();
      disc(g, 0, 32, 9, 'hsl(40, 100%, 44%)');
      oval(g, -12, -38, 12, 7, 'hsl(355, 80%, 58%)', 0.5); oval(g, 12, -38, 12, 7, 'hsl(355, 80%, 58%)', -0.5);
      disc(g, 0, -37, 5, 'hsl(355, 80%, 50%)');
      oval(g, -12, -10, 5, 12, 'hsla(50, 100%, 85%, 0.7)', 0.3);
    },
    santa(g) {
      g.fillStyle = 'hsl(355, 80%, 56%)'; g.beginPath(); g.moveTo(-34, 22);
      g.quadraticCurveTo(-16, -50, 20, -36); g.quadraticCurveTo(34, -24, 34, -6); g.quadraticCurveTo(24, -24, 8, -22);
      g.quadraticCurveTo(26, 0, 34, 22); g.closePath(); g.fill();
      poly(g, 'hsl(0, 0%, 97%)', [-42, 16, 42, 16, 42, 34, -42, 34]);
      disc(g, -42, 25, 9, 'hsl(0, 0%, 97%)'); disc(g, 42, 25, 9, 'hsl(0, 0%, 97%)');
      disc(g, 34, -4, 10, 'hsl(0, 0%, 97%)');
    },
    reindeer(g) {
      const antler = 'hsl(30, 45%, 62%)';
      for (const s of [-1, 1]) {
        line(g, antler, 5, s * 12, -26, s * 26, -50); line(g, antler, 5, s * 20, -40, s * 36, -44); line(g, antler, 5, s * 24, -47, s * 18, -58);
      }
      oval(g, -30, -12, 12, 7, 'hsl(28, 45%, 40%)', 0.4); oval(g, 30, -12, 12, 7, 'hsl(28, 45%, 40%)', -0.4);
      oval(g, 0, 2, 26, 32, 'hsl(28, 50%, 46%)');
      oval(g, 0, 22, 16, 13, 'hsl(32, 55%, 72%)');
      eyes(g, 10, -6, 4);
      disc(g, 0, 16, 9, 'hsl(355, 95%, 58%)'); disc(g, -3, 13, 3, 'hsla(0, 0%, 100%, 0.7)');
    },
    granny(g) {
      const hair = 'hsl(220, 12%, 86%)', skin = 'hsl(28, 70%, 80%)';
      // lavender cardigan with a string of pearls
      g.fillStyle = 'hsl(270, 45%, 66%)'; g.beginPath(); g.moveTo(-40, 50);
      g.quadraticCurveTo(-38, 26, 0, 26); g.quadraticCurveTo(38, 26, 40, 50); g.closePath(); g.fill();
      for (let i = -3; i <= 3; i++) disc(g, i * 5, 31 + Math.abs(i) * -1.2, 2.6, 'hsl(40, 40%, 96%)');
      // silver hair in a bun, with soft curls round the face
      disc(g, 0, -40, 12, hair); disc(g, 0, -10, 31, hair);
      oval(g, 0, -2, 23, 26, skin);
      oval(g, 0, -24, 21, 9, hair); disc(g, -22, -12, 9, hair); disc(g, 22, -12, 9, hair);
      // round glasses
      g.strokeStyle = EYE; g.lineWidth = 2.2;
      for (const s of [-1, 1]) { g.beginPath(); g.arc(s * 10, -3, 8, 0, Math.PI * 2); g.stroke(); }
      line(g, EYE, 2.2, -2, -4, 2, -4);
      eyes(g, 10, -3, 2.8);
      disc(g, -15, 8, 5, 'hsla(345, 90%, 70%, 0.55)'); disc(g, 15, 8, 5, 'hsla(345, 90%, 70%, 0.55)');
      g.strokeStyle = EYE; g.lineWidth = 2.5; g.lineCap = 'round';
      g.beginPath(); g.arc(0, 6, 9, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
    },
    fish(g) {
      poly(g, 'hsl(210, 80%, 52%)', [24, 0, 48, -22, 48, 22]);
      poly(g, 'hsl(210, 80%, 52%)', [-10, -18, 6, -34, 10, -16]);
      oval(g, -6, 0, 34, 22, 'hsl(200, 85%, 62%)'); disc(g, -24, -4, 4, EYE);
      line(g, 'hsl(210, 80%, 52%)', 2.5, -18, 6, -12, 10);
    },
  };

  function drawPic(name, cx, cy, size, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.scale(size / 100, size / 100);
    PICS[name](ctx);
    ctx.restore();
  }

  /* ---------- Spelling words ---------- */
  let WORDS, WORD_ORDER;
  function buildWords() {
    WORDS = {};
    for (const w of 'cat dog cow pig bee duck fish sun moon tree ball car'.split(' ')) WORDS[w] = w;
    for (const w of 'mama dada papa nana baby'.split(' ')) WORDS[w] = 'heart';
    for (const w of 'jack quinn elizabeth gunnar star'.split(' ')) WORDS[w] = 'star';
    WORDS.geri = 'granny';
    if (HALLOWEEN) { WORDS.boo = WORDS.ghost = 'ghost'; WORDS.bat = 'bat'; WORDS.pumpkin = 'pumpkin'; }
    if (XMAS) {
      WORDS.santa = 'santa'; WORDS.snow = 'snowman'; WORDS.gift = WORDS.present = 'present';
      WORDS.bell = 'bell'; WORDS.deer = WORDS.reindeer = 'reindeer'; WORDS.tree = 'xmastree';
    }
    WORD_ORDER = Object.keys(WORDS).sort((a, b) => b.length - a.length); // longest match first
  }
  buildWords();
  const NAMES = new Set(['jack', 'quinn', 'elizabeth', 'gunnar', 'geri']);
  const LETTER_MS = 220;

  let typed = '', lastLetterAt = 0;
  // Called once per key press (not for auto-repeat). Space, digits, punctuation and Enter break a word.
  function feedKey(key) {
    if (/^[a-z]$/i.test(key)) {
      const now = performance.now();
      if (now - lastLetterAt > 2500) typed = '';
      lastLetterAt = now;
      typed = (typed + key.toLowerCase()).slice(-12);
      const w = WORD_ORDER.find(w => typed.endsWith(w));
      if (w) { typed = ''; showWord(w); }
    } else if (key.length === 1 || key === 'Enter') typed = '';
  }

  function showWord(w) {
    const now = performance.now();
    const n = w.length;
    wordShow = { word: w.toUpperCase(), pic: WORDS[w], start: now, dur: Math.max(3200, n * LETTER_MS + 1800) };
    burst(W / 2, H * 0.36, keyHue(hash('Key' + w[0].toUpperCase())), true);
    if (NAMES.has(w)) {
      for (let i = 1; i <= 3; i++) {
        later.push({ at: now + i * 300, fn: () => burst(rand(W * 0.2, W * 0.8), rand(H * 0.15, H * 0.6), dressed() ? keyHue(i) : rand(0, 360), true) });
      }
    }
    // One rising note per letter, as it lights up, then a chord
    arp(Array.from({ length: n }, (_, i) => 5 + i), 1, LETTER_MS, 0.6);
    setTimeout(() => playChord(7, 1), n * LETTER_MS);
  }

  const easeOutBack = x => 1 + 2.70158 * Math.pow(x - 1, 3) + 1.70158 * Math.pow(x - 1, 2);

  function drawWord(now) {
    const w = wordShow, t = now - w.start;
    if (t > w.dur) { wordShow = null; return; }
    const fade = Math.max(0, Math.min(1, t / 350, (w.dur - t) / 700));
    const pop = reduced ? 1 : 0.4 + 0.6 * easeOutBack(Math.min(1, t / 450));
    const bob = reduced ? 0 : Math.sin(t / 400) * H * 0.012;
    drawPic(w.pic, W / 2, H * 0.36 + bob, Math.min(W, H) * 0.4 * pop, fade);

    let fs = Math.min(H * 0.2, W * 0.2);
    const face = s => `800 ${s}px "Baloo 2", "Trebuchet MS", sans-serif`;
    ctx.font = face(fs);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const full = ctx.measureText(w.word).width;
    if (full > W * 0.9) { fs *= W * 0.9 / full; ctx.font = face(fs); }
    const width = ctx.measureText(w.word).width, x0 = (W - width) / 2, y = H * 0.74;
    // Faint whole word underneath, then each letter lights up in turn
    ctx.globalAlpha = fade * 0.25;
    ctx.fillStyle = '#fff7ea';
    ctx.fillText(w.word, x0, y);
    for (let i = 0; i < w.word.length; i++) {
      const ch = w.word[i], p = t - i * LETTER_MS;
      const pulse = !reduced && p > 0 && p < 400 ? Math.sin(p / 400 * Math.PI) : 0;
      const lx = x0 + ctx.measureText(w.word.slice(0, i)).width, lw = ctx.measureText(ch).width;
      ctx.save();
      ctx.translate(lx + lw / 2, y);
      ctx.scale(1 + 0.35 * pulse, 1 + 0.35 * pulse);
      ctx.globalAlpha = fade * (p > 0 ? 1 : 0.6);
      ctx.fillStyle = `hsl(${keyHue(hash('Key' + ch))}, 100%, ${70 + pulse * 10}%)`;
      ctx.fillText(ch, -lw / 2, 0);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /* ---------- Milestones ---------- */
  // Every 10th bash gets a little extra, and the reward grows: 10 star ring, 25 rainbow sweep,
  // 50 a big shape floats up, 100 fireworks. At Halloween: 10 a ring of jack-o'-lanterns, 25 a ghost
  // flying across with a trail of bats, 50 a pumpkin, ghost, bat or moon, 100 pumpkin fireworks and
  // a flock of bats. At Christmas: 10 a ring of presents, 25 a reindeer flying across with a trail of
  // snowflakes, 50 a Christmas tree, present, snowman or bell, 100 present fireworks and a peal of bells.
  let bashes = 0;
  const floats = () => HALLOWEEN ? ['pumpkin', 'ghost', 'bat', 'moon'] : XMAS ? ['xmastree', 'present', 'snowman', 'bell'] : ['sun', 'moon', 'heart', 'star'];

  function milestone(n) {
    const cx = W / 2, cy = H / 2;
    if (n % 100 === 0) {
      for (let i = 0; i < 6; i++) {
        later.push({
          at: performance.now() + i * 260,
          fn: () => {
            const x = rand(W * 0.15, W * 0.85), y = rand(H * 0.15, H * 0.7);
            burst(x, y, dressed() ? keyHue(i) : rand(0, 360), true);
            if (HALLOWEEN) pumpkinRing(x, y, reduced ? 4 : 7, 6);
            if (XMAS) picRing(x, y, reduced ? 4 : 7, 6, 'present');
            playNote(8 + i * 2, 1, 0.6);
          },
        });
      }
      if (HALLOWEEN) {
        for (let i = 0; i < 6; i++) {
          const size = Math.min(W, H) * rand(0.1, 0.16);
          floaters.push({ pic: 'bat', x: W * (0.1 + i * 0.16), y: H + size + i * size * 0.6, size, phase: Math.random() * 6, flap: true });
        }
      }
      if (XMAS) {
        for (let i = 0; i < 6; i++) {
          const size = Math.min(W, H) * rand(0.1, 0.16);
          floaters.push({ pic: 'bell', x: W * (0.1 + i * 0.16), y: H + size + i * size * 0.6, size, phase: Math.random() * 6 });
        }
      }
      playChord(7, 1);
    } else if (n % 50 === 0) {
      const size = Math.min(W, H) * 0.3;
      floaters.push({ pic: floats()[(n / 50 - 1) % 4], x: rand(W * 0.3, W * 0.7), y: H + size, size, phase: Math.random() * 6 });
      arp([5, 7, 9, 11, 13], 1, 110, 0.6);
    } else if (n % 25 === 0) {
      sweeps.push({ x: -20, hue: HALLOWEEN ? 20 : XMAS ? 0 : rand(0, 360), ghost: dressed() ? Math.min(W, H) * 0.22 : 0, pic: XMAS ? 'reindeer' : 'ghost' });
      arp([3, 4, 5, 6, 7, 8], 0, 190, 0.5);
    } else if (HALLOWEEN) {
      pumpkinRing(cx, cy, reduced ? 6 : 10, 4.5);
      rings.push({ x: cx, y: cy, r: 10, max: Math.min(W, H) * 0.45, hue: 28, life: 1 });
      arp([9, 11], 1, 90, 0.6);
    } else if (XMAS) {
      picRing(cx, cy, reduced ? 6 : 10, 4.5, 'present');
      rings.push({ x: cx, y: cy, r: 10, max: Math.min(W, H) * 0.45, hue: 130, life: 1 });
      arp([9, 11], 1, 90, 0.6);
    } else {
      const count = reduced ? 8 : 18, hue = rand(0, 360);
      for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
        const a = i / count * Math.PI * 2;
        particles.push({
          x: cx, y: cy, vx: Math.cos(a) * 7, vy: Math.sin(a) * 7,
          r: 12, hue: (hue + i * 360 / count) % 360, life: 1, decay: 0.012,
          star: true, spin: 0.08, rot: 0,
        });
      }
      rings.push({ x: cx, y: cy, r: 10, max: Math.min(W, H) * 0.45, hue, life: 1 });
      arp([9, 11], 1, 90, 0.6);
    }
  }

  // Little pictures (jack-o'-lanterns, presents) flung out in a spinning ring.
  function picRing(x, y, count, speed, pic) {
    for (let i = 0; i < count && particles.length < MAX_PARTICLES; i++) {
      const a = i / count * Math.PI * 2;
      particles.push({
        x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        r: 28, hue: 28, life: 1, decay: 0.008,
        pic, spin: rand(-0.08, 0.08), rot: 0,
      });
    }
  }
  const pumpkinRing = (x, y, count, speed) => picRing(x, y, count, speed, 'pumpkin');
  const picImgs = {};
  function picSprite(pic) {
    if (picImgs[pic]) return picImgs[pic];
    const c = picImgs[pic] = document.createElement('canvas');
    c.width = c.height = SPRITE;
    const g = c.getContext('2d');
    g.translate(SPRITE / 2, SPRITE / 2 + 3); g.scale(SPRITE / 108, SPRITE / 108);
    PICS[pic](g);
    return c;
  }

  // Christmas: snow drifting down, and a string of twinkly fairy lights along the top.
  function christmasSky(now) {
    const t = reduced ? 0 : now / 1000;
    // slow and soft, so the fading trails behind them stay short
    ctx.fillStyle = 'hsla(210, 60%, 96%, 0.45)';
    for (let i = 0; i < 70; i++) {
      const r = 1.5 + (i * 7 % 5) * 0.6, fall = 4 + r * 2.5;
      const y = ((i * 97 % 101) / 101 * (H + 20) + t * fall) % (H + 20) - 10;
      const x = (i * 61 % 103) / 103 * W + Math.sin(t * 0.8 + i) * 12;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    const n = Math.max(8, Math.round(W / 70)), sag = Math.min(28, H * 0.04), top = 6;
    const yAt = x => top + Math.abs(Math.sin(x / W * Math.PI * 3)) * sag;
    ctx.strokeStyle = 'hsl(140, 35%, 30%)'; ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 8) ctx.lineTo(x, yAt(x));
    ctx.stroke();
    const cols = [0, 130, 48, 205];
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * W / n, y = yAt(x);
      const on = reduced ? 1 : 0.55 + 0.45 * Math.sin(t * 3 + i * 1.7);
      oval(ctx, x, y + 8, 5, 8, `hsla(${cols[i % 4]}, 100%, ${55 + on * 15}%, ${0.5 + on * 0.5})`);
    }
  }

  // Halloween: a big orange moon, with two bats flapping slowly past it.
  function spookySky(now) {
    const r = Math.min(W, H) * 0.09, mx = W * 0.84, my = Math.max(r * 1.6, H * 0.17);
    const glow = ctx.createRadialGradient(mx, my, r * 0.8, mx, my, r * 2.4);
    glow.addColorStop(0, 'hsla(30, 100%, 60%, 0.12)'); glow.addColorStop(1, 'hsla(30, 100%, 60%, 0)');
    ctx.fillStyle = glow; ctx.fillRect(mx - r * 2.4, my - r * 2.4, r * 4.8, r * 4.8);
    disc(ctx, mx, my, r, 'hsl(32, 90%, 62%)');
    disc(ctx, mx - r * 0.35, my + r * 0.2, r * 0.18, 'hsl(28, 80%, 54%)');
    disc(ctx, mx + r * 0.3, my - r * 0.3, r * 0.12, 'hsl(28, 80%, 54%)');
    const t = reduced ? 0 : now / 1000;
    for (let i = 0; i < 2; i++) {
      const span = W + 200, x = (t * (34 + i * 14) + i * span * 0.55) % span - 100;
      const y = H * (0.12 + i * 0.13) + Math.sin(t * 1.5 + i * 3) * H * 0.02;
      const size = Math.min(W, H) * (0.07 - i * 0.015), flap = reduced ? 1 : 0.75 + 0.25 * Math.sin(t * 9 + i);
      ctx.save();
      ctx.translate(x, y); ctx.scale(size / 100, size / 100 * flap);
      PICS.bat(ctx);
      ctx.restore();
    }
  }

  function frame() {
    const now = performance.now();
    for (let i = later.length - 1; i >= 0; i--) {
      if (now >= later[i].at) { const f = later[i].fn; drop(later, i); f(); }
    }
    for (let i = sweeps.length - 1; i >= 0; i--) {
      const s = sweeps[i];
      s.x += W / (s.ghost ? 160 : 80); // the Halloween ghost (or Christmas reindeer) takes its time, so it can be seen
      if (s.x > W + 20 + s.ghost) { drop(sweeps, i); continue; }
      for (let k = 0; k < (reduced ? 2 : 5) && particles.length < MAX_PARTICLES; k++) {
        particles.push({
          x: s.x, y: H * 0.5 + Math.sin(s.x / (W / 6)) * H * 0.22 + (k - 2) * H * 0.035,
          vx: rand(-0.3, 0.3), vy: rand(-1, 0),
          r: rand(7, 12), hue: dressed() ? keyHue(Math.floor(s.x / W * 6) + k) : (s.hue + s.x / W * 300 + k * 18) % 360, life: 1, decay: 0.014,
          star: dressed() || k % 2 === 0, spin: rand(-0.1, 0.1), rot: 0,
        });
      }
    }
    bgHue = HALLOWEEN ? 272 + Math.sin(now / 9000) * 12 : XMAS ? 222 + Math.sin(now / 9000) * 8 : (bgHue + 0.03) % 360;
    // Translucent wash leaves soft trails behind everything
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `hsla(${bgHue}, 50%, 7%, ${reduced ? 0.5 : 0.16})`;
    ctx.fillRect(0, 0, W, H);
    if (HALLOWEEN) spookySky(now);
    if (XMAS) christmasSky(now);

    ctx.globalCompositeOperation = 'lighter';
    for (let i = rings.length - 1; i >= 0; i--) {
      const g = rings[i];
      g.r += (g.max - g.r) * 0.07;
      g.life -= 0.022;
      if (g.life <= 0) { drop(rings, i); continue; }
      ctx.strokeStyle = `hsla(${g.hue}, 95%, 65%, ${g.life * 0.6})`;
      ctx.lineWidth = 6 * g.life + 1;
      ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.stroke();
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx; p.y += p.vy;
      p.vx *= 0.97; p.vy = p.vy * 0.97 + 0.06;
      p.rot += p.spin;
      p.life -= p.decay;
      if (p.life <= 0) { drop(particles, i); continue; }
      const r = p.r * (0.4 + 0.6 * p.life);
      ctx.globalAlpha = p.life;
      if (p.star || p.pic) {
        const c = Math.cos(p.rot) * DPR, sn = Math.sin(p.rot) * DPR;
        ctx.setTransform(c, sn, -sn, c, p.x * DPR, p.y * DPR);
        // pumpkins and presents keep their own colours instead of glowing like the rest
        if (p.pic) ctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(p.pic ? picSprite(p.pic) : sprite(p.hue, true), -r, -r, r * 2, r * 2);
        if (p.pic) ctx.globalCompositeOperation = 'lighter';
      } else {
        ctx.drawImage(sprite(p.hue, false), p.x - r, p.y - r, r * 2, r * 2);
      }
    }
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.globalAlpha = 1;

    ctx.globalCompositeOperation = 'source-over';
    for (let i = glyphs.length - 1; i >= 0; i--) {
      const g = glyphs[i];
      g.life -= 0.012;
      if (g.life <= 0) { glyphs.splice(i, 1); continue; }
      const s = g.size * (1.25 - 0.25 * g.life);
      ctx.font = `800 ${s}px "Baloo 2", "Trebuchet MS", sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = `hsla(${g.hue}, 100%, 75%, ${g.life})`;
      ctx.fillText(g.ch, g.x, g.y);
    }
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i];
      f.y -= (H + f.size * 2) / 300;
      if (f.y < -f.size) { drop(floaters, i); continue; }
      f.phase += 0.03;
      if (f.flap && !reduced) {
        ctx.save();
        ctx.translate(f.x + Math.sin(f.phase) * 30, f.y); ctx.scale(f.size / 100, f.size / 100 * (0.7 + 0.3 * Math.sin(f.phase * 9)));
        PICS.bat(ctx);
        ctx.restore();
      } else drawPic(f.pic, f.x + (reduced ? 0 : Math.sin(f.phase) * 30), f.y, f.size, 0.9);
    }
    // the Halloween ghost (or Christmas reindeer) leads its sweep, swooping along the same wave
    for (const s of sweeps) {
      if (!s.ghost) continue;
      const x = s.x + s.ghost * 0.4, y = H * 0.5 + Math.sin(x / (W / 6)) * H * 0.22;
      ctx.save();
      ctx.translate(x, y); ctx.rotate(Math.cos(x / (W / 6)) * 0.25);
      ctx.scale(s.ghost / 100, s.ghost / 100);
      PICS[s.pic](ctx);
      ctx.restore();
    }
    if (wordShow) drawWord(now);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ---------- Input ---------- */
  let started = false;
  const lastHit = new Map();

  function hit(id, x, y, opts = {}) {
    // Throttle a held-down key so it pulses instead of firing 30 times a second
    const now = performance.now();
    if (now - (lastHit.get(id) || 0) < 110) return;
    lastHit.set(id, now);

    const h = hash(id);
    const hue = keyHue(h);
    const noteIdx = h % NOTES.length;
    const synthIdx = (h >>> 8) % SYNTHS.length;
    if (opts.big) { burst(x, y, hue, true); playChord(noteIdx % 8, synthIdx); }
    else { burst(x, y, hue); playNote(noteIdx, synthIdx); }
    if (opts.ch) glyphs.push({ ch: opts.ch, x, y, hue, life: 1, size: Math.min(W, H) * 0.32 });
    if (++bashes % 10 === 0 || bashes % 25 === 0) milestone(bashes);
  }

  async function begin() {
    initAudio();
    if (started) return;
    started = true;
    startEl.hidden = true;
    document.body.classList.add('playing');
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      // In Chromium full screen this captures Ctrl+W, Alt+Tab and friends; Esc must then be held to exit.
      if (navigator.keyboard && navigator.keyboard.lock) await navigator.keyboard.lock();
    } catch (e) { /* fullscreen or keyboard lock not allowed here; carry on */ }
    try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (e) {}
    hintEl.textContent = document.body.classList.contains('touch') ? 'Hold ✕ to exit' : 'Hold Esc or ✕ to exit';
    hintEl.classList.add('show');
    setTimeout(() => hintEl.classList.remove('show'), 4000);
    hit('hello', W / 2, H / 2, { big: true });
    bashes = 0; // the welcome burst doesn't count
  }

  function stop() {
    if (!started) return;
    started = false;
    startEl.hidden = false;
    document.body.classList.remove('playing');
    cancelHold();
    later.length = sweeps.length = floaters.length = 0;
    wordShow = null; typed = '';
    try { navigator.keyboard && navigator.keyboard.unlock(); } catch (e) {}
  }
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) stop(); });

  // Under keyboard lock Chromium only lets go after Esc is held for about two seconds,
  // so leave sooner ourselves. Releasing Esc early cancels.
  const ESC_HOLD_MS = 800;
  let escTimer = 0;
  function cancelEsc() { clearTimeout(escTimer); escTimer = 0; }
  function leave() {
    escTimer = 0; holdTimer = 0;
    if (document.fullscreenElement) document.exitFullscreen().catch(stop);
    else stop();
  }

  addEventListener('keydown', e => {
    if (!started) {
      // On the start card, Tab moves between the links and Enter follows one
      if (e.key === 'Tab' || (e.key === 'Enter' && e.target.closest && e.target.closest('a'))) return;
      if (e.target.closest && e.target.closest('#theme-pick')) return; // the theme chooser has its own keys

      e.preventDefault();
      // Esc, or a key still auto-repeating from before, must not restart the toy straight after leaving
      if (e.key !== 'Escape' && !e.repeat) begin();
      return;
    }
    e.preventDefault();
    if (e.key === 'Escape' && !escTimer) escTimer = setTimeout(leave, ESC_HOLD_MS);
    const key = e.key || e.code;
    const big = key === ' ' || key === 'Enter';
    const ch = key.length === 1 && key.trim() ? key.toUpperCase() : null;
    hit(e.code || key, rand(W * 0.1, W * 0.9), rand(H * 0.12, H * 0.88), { big, ch });
    if (!e.repeat) feedKey(key);
  }, { capture: true });
  addEventListener('keyup', e => {
    if (!started && e.target.closest && e.target.closest('#theme-pick')) return; // Space picks a theme as it comes up
    e.preventDefault();
    if (e.key === 'Escape') cancelEsc();
  }, { capture: true });
  addEventListener('blur', cancelEsc);

  // Phones have no Esc, and iPhones can't go full screen at all, so hold the corner ✕ instead (shown on computers too)
  const EXIT_HOLD_MS = 1500;
  exitEl.style.setProperty('--hold', EXIT_HOLD_MS + 'ms');
  let holdTimer = 0;
  function cancelHold() { clearTimeout(holdTimer); holdTimer = 0; exitEl.classList.remove('holding'); }
  exitEl.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation(); // no burst under the button
    if (holdTimer) return;
    exitEl.classList.add('holding');
    holdTimer = setTimeout(leave, EXIT_HOLD_MS);
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) exitEl.addEventListener(type, cancelHold);

  addEventListener('pointerdown', e => {
    if (!started && e.target.closest('#start a, #theme-pick, #toybox')) return; // let link and theme taps through
    e.preventDefault();
    if (e.pointerType && e.pointerType !== 'mouse') document.body.classList.add('touch');
    if (!started) { begin(); return; }
    hit('pointer' + Math.floor(Math.random() * 40), e.clientX, e.clientY);
  });
  // The grown-ups' theme chooser: one pick from Auto (goes by the date), Everyday, Halloween and Christmas.
  function themePicker(el, value, onPick) {
    const opts = [...el.querySelectorAll("[data-theme]")];
    const show = v => opts.forEach(b => {
      const on = b.dataset.theme === v;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    const pick = b => {
      if (b.getAttribute("aria-checked") === "true") return;
      // a pick beats ?halloween= and ?christmas= in the address from now on
      const url = new URL(location.href);
      url.searchParams.delete("halloween"); url.searchParams.delete("christmas");
      history.replaceState(history.state, "", url);
      show(b.dataset.theme); onPick(b.dataset.theme);
    };
    for (const type of ["pointerdown", "touchstart", "mousedown"]) el.addEventListener(type, e => e.stopPropagation());
    el.addEventListener("click", e => {
      e.stopPropagation();   // not a tap to start
      const b = e.target.closest("[data-theme]");
      if (b) pick(b);
    });
    el.addEventListener("keydown", e => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (e.key === " " || e.key === "Enter") e.stopPropagation();
      if (!step) return;
      e.preventDefault(); e.stopPropagation();
      const i = opts.findIndex(b => b.getAttribute("aria-checked") === "true");
      const b = opts[(i + step + opts.length) % opts.length];
      pick(b); b.focus();
    });
    show(value);
    return show;
  }
  // The two remembered choices (true, false or unset) as one theme, and back.
  const themeOf = (spooky, merry) => spooky === true ? "halloween" : merry === true ? "christmas"
    : spooky === false || merry === false ? "everyday" : "auto";
  const choicesOf = theme => ({ auto: [null, null], everyday: [false, false], halloween: [true, false], christmas: [false, true] })[theme];
  themePicker(pickEl, themeOf(saved.halloween, saved.christmas), theme => {
    [saved.halloween, saved.christmas] = choicesOf(theme).map(c => c ?? undefined);
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) {}
    seasons();
    dressUp();
    buildWords();
  });
  addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('wheel', e => e.preventDefault(), { passive: false });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && started && navigator.wakeLock) {
      navigator.wakeLock.request('screen').catch(() => {});
    }
  });
})();
