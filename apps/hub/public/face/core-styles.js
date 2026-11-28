/* Looks for the central core. Each style draws one frame:
   style(ctx, env) where env = { w, h, cx, cy, R, t, dt, energy, state, rgb, shock, reduce }.
   energy: 0..~1.2 (your voice while listening, Jarvis's voice while speaking). */
(function (root) {
  const TAU = Math.PI * 2;

  // ---- colour helpers: companion hues around the state colour ----
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  const cache = {};
  function palette(rgb) {
    if (cache[rgb]) return cache[rgb];
    const [r, g, b] = rgb.split(',').map(Number);
    const [h, s] = rgbToHsl(r, g, b);
    const hsl = (dh, sat, l) => `${(h + dh + 360) % 360}, ${Math.round(Math.max(s, sat) * 100)}%, ${l}%`;
    return (cache[rgb] = { main: hsl(0, 0.75, 60), warm: hsl(-45, 0.8, 62), cool: hsl(40, 0.8, 58), deep: hsl(20, 0.7, 18), light: hsl(0, 0.9, 80) });
  }
  const hsla = (c, a) => `hsla(${c}, ${a})`;

  // ================= 1. Aurora orb: a glowing liquid sphere =================
  const blobs = [
    { k: 'main', sp: 0.43, ph: 0.0, rr: 0.78, orb: 0.42 },
    { k: 'warm', sp: 0.31, ph: 2.1, rr: 0.7, orb: 0.5 },
    { k: 'cool', sp: 0.57, ph: 4.2, rr: 0.66, orb: 0.46 },
    { k: 'light', sp: 0.71, ph: 1.3, rr: 0.42, orb: 0.3 },
    { k: 'main', sp: 0.23, ph: 5.1, rr: 0.6, orb: 0.55 },
  ];
  function orb(ctx, e) {
    const p = palette(e.rgb), { cx, cy, R, t } = e;
    const en = Math.min(1.2, e.energy);
    const r = R * (0.6 + en * 0.07 + Math.sin(t * 1.4) * 0.015);

    // outer bloom
    let g = ctx.createRadialGradient(cx, cy, r * 0.6, cx, cy, r * 1.9);
    g.addColorStop(0, hsla(p.main, 0.32 + en * 0.25)); g.addColorStop(0.45, hsla(p.warm, 0.08 + en * 0.08)); g.addColorStop(1, hsla(p.main, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r * 1.9, 0, TAU); ctx.fill();

    // voice ripples outside the orb
    if (e.state === 'listening' || e.state === 'speaking') {
      for (let i = 0; i < 3; i++) {
        const ph = (t * (0.55 + en * 0.5) + i / 3) % 1;
        ctx.strokeStyle = hsla(p.light, (1 - ph) * (0.15 + en * 0.35)); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(cx, cy, r * (1.04 + ph * 0.55), 0, TAU); ctx.stroke();
      }
    }

    // the liquid inside
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.clip();
    g = ctx.createRadialGradient(cx, cy - r * 0.2, r * 0.1, cx, cy, r);
    g.addColorStop(0, hsla(p.main, 0.55)); g.addColorStop(0.7, hsla(p.deep, 1)); g.addColorStop(1, hsla(p.warm, 0.55));
    ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.globalCompositeOperation = 'lighter';
    const speed = 1 + en * 1.6 + (e.state === 'thinking' ? 1.2 : 0);
    for (const b of blobs) {
      const a = t * b.sp * speed + b.ph;
      const bx = cx + Math.cos(a) * r * b.orb * (0.7 + en * 0.5);
      const by = cy + Math.sin(a * 1.3 + b.ph) * r * b.orb * (0.7 + en * 0.5);
      const br = r * b.rr * (1.15 + en * 0.25);
      const bg = ctx.createRadialGradient(bx, by, 0, bx, by, br);
      bg.addColorStop(0, hsla(p[b.k], 0.8)); bg.addColorStop(0.5, hsla(p[b.k], 0.35)); bg.addColorStop(1, hsla(p[b.k], 0));
      ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(bx, by, br, 0, TAU); ctx.fill();
    }
    // bright heart that pulses with the voice
    const hr = r * (0.22 + en * 0.18);
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, hr);
    g.addColorStop(0, `rgba(255,255,255,${0.35 + en * 0.4})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, hr, 0, TAU); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    // glassy highlight and edge shading
    g = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.45, 0, cx - r * 0.35, cy - r * 0.45, r * 0.75);
    g.addColorStop(0, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    g = ctx.createRadialGradient(cx, cy, r * 0.75, cx, cy, r);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.85, 'rgba(0,0,0,0.12)'); g.addColorStop(1, hsla(p.light, 0.25));
    ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();

    // rim light
    ctx.strokeStyle = hsla(p.light, 0.35 + en * 0.3); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();

    // thinking: a comet circling the orb
    if (e.state === 'thinking') {
      const a0 = t * 3.2;
      for (let i = 0; i < 24; i++) {
        const a = a0 - i * 0.045;
        ctx.fillStyle = hsla(p.light, (1 - i / 24) * 0.9);
        ctx.beginPath(); ctx.arc(cx + Math.cos(a) * r * 1.13, cy + Math.sin(a) * r * 1.13, 2.6 * (1 - i / 24) + 0.4, 0, TAU); ctx.fill();
      }
    }
    shockRing(ctx, e, r * 1.05, p.light);
  }

  // ================= 2. Holo sphere: a rotating cloud of light points =================
  let pts = null, ptsN = 0;
  function makePoints(n) {
    const out = [], ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const y = 1 - (i / (n - 1)) * 2, rad = Math.sqrt(1 - y * y), th = ga * i;
      out.push([Math.cos(th) * rad, y, Math.sin(th) * rad, Math.random() * TAU]);
    }
    return out;
  }
  let rot = 0;
  function sphere(ctx, e) {
    const p = palette(e.rgb), { cx, cy, R, t, dt } = e;
    const en = Math.min(1.2, e.energy);
    const n = e.reduce ? 320 : 760;
    if (!pts || ptsN !== n) { pts = makePoints(n); ptsN = n; }
    rot += dt * (0.22 + en * 0.9 + (e.state === 'thinking' ? 1.1 : 0));
    const r = R * 0.66, tilt = 0.38 + Math.sin(t * 0.3) * 0.08;
    const cr = Math.cos(rot), sr = Math.sin(rot), ct = Math.cos(tilt), st = Math.sin(tilt);

    let g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 1.7);
    g.addColorStop(0, hsla(p.main, 0.2 + en * 0.2)); g.addColorStop(1, hsla(p.main, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r * 1.7, 0, TAU); ctx.fill();

    // orbit rings (drawn as ellipses around the sphere)
    for (let i = 0; i < 2; i++) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(i ? -0.5 : 0.35); ctx.scale(1, 0.28);
      ctx.strokeStyle = hsla(i ? p.warm : p.cool, 0.25 + en * 0.25); ctx.lineWidth = 1.2;
      ctx.setLineDash([2, 9]); ctx.lineDashOffset = -t * (20 + en * 40) * (i ? -1 : 1);
      ctx.beginPath(); ctx.arc(0, 0, r * (1.32 + i * 0.12), 0, TAU); ctx.stroke(); ctx.restore();
    }
    ctx.setLineDash([]);

    const scan = e.state === 'thinking' ? Math.sin(t * 2.2) : null; // scanning band while thinking
    ctx.globalCompositeOperation = 'lighter';
    for (const [x0, y0, z0, ph] of pts) {
      // rotate around Y, then tilt around X
      const x1 = x0 * cr + z0 * sr, z1 = -x0 * sr + z0 * cr;
      const y2 = y0 * ct - z1 * st, z2 = y0 * st + z1 * ct;
      const wobble = 1 + en * 0.16 * Math.sin(ph + t * 6 + y0 * 5) + Math.sin(t * 1.3 + ph) * 0.01;
      const persp = 1 / (1 - z2 * 0.22);
      const sx = cx + x1 * r * wobble * persp, sy = cy + y2 * r * wobble * persp;
      const depth = (z2 + 1) / 2; // 0 back .. 1 front
      let a = 0.18 + depth * 0.8, size = 1 + depth * 2.2 + en * 0.8;
      let c = depth > 0.55 ? p.light : p.main;
      if (scan !== null && Math.abs(y0 - scan) < 0.08) { a = 1; size += 1; c = p.light; }
      ctx.fillStyle = hsla(c, a);
      ctx.beginPath(); ctx.arc(sx, sy, size / 2, 0, TAU); ctx.fill();
    }
    // core glow
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * (0.35 + en * 0.2));
    g.addColorStop(0, `rgba(255,255,255,${0.25 + en * 0.35})`); g.addColorStop(0.4, hsla(p.main, 0.25)); g.addColorStop(1, hsla(p.main, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r * 0.6, 0, TAU); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    shockRing(ctx, e, r * 1.1, p.light);
  }

  // ================= 3. HUD rings: clean concentric interface =================
  const sparks = Array.from({ length: 3 }, (_, i) => ({ a: (i * TAU) / 3, trail: [] }));
  function hud(ctx, e) {
    const p = palette(e.rgb), { cx, cy, R, t, dt } = e;
    const en = Math.min(1.2, e.energy);
    const col = (a) => hsla(p.main, a);

    let g = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.1);
    g.addColorStop(0, col(0.18 + en * 0.2)); g.addColorStop(1, col(0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.1, 0, TAU); ctx.fill();

    // fine outer scale with a sweeping highlight
    const sweep = (t * 0.5) % 1;
    for (let i = 0; i < 120; i++) {
      const f = i / 120, a = f * TAU - Math.PI / 2;
      const d = Math.min(Math.abs(f - sweep), 1 - Math.abs(f - sweep));
      const hl = Math.max(0, 1 - d * 14);
      const long = i % 10 === 0;
      ctx.strokeStyle = hsla(hl > 0.05 ? p.light : p.main, 0.15 + hl * 0.8 + (long ? 0.2 : 0));
      ctx.lineWidth = long ? 1.6 : 1;
      const r1 = R * (long ? 0.92 : 0.95);
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke();
    }
    // three arcs at different speeds, with round caps
    ctx.lineCap = 'round';
    const arcs = [
      { r: 0.84, len: 0.9, n: 2, sp: 0.25, w: 2.2, c: p.main },
      { r: 0.77, len: 0.35, n: 4, sp: -0.45, w: 1.4, c: p.cool },
      { r: 0.7, len: 1.4, n: 1, sp: 0.7, w: 3, c: p.warm },
    ];
    for (const a of arcs) {
      for (let k = 0; k < a.n; k++) {
        const a0 = t * a.sp * (1 + en) + (k * TAU) / a.n;
        ctx.strokeStyle = hsla(a.c, 0.45 + en * 0.4); ctx.lineWidth = a.w;
        ctx.beginPath(); ctx.arc(cx, cy, R * a.r, a0, a0 + a.len); ctx.stroke();
      }
    }
    ctx.lineCap = 'butt';
    // equaliser ring: 64 bars that dance with the voice
    const bars = 64, base = R * 0.5;
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * TAU;
      const v = (0.5 + 0.5 * Math.sin(i * 0.9 + t * 7) * Math.sin(i * 0.37 - t * 3)) * en;
      const len = R * (0.02 + v * 0.13);
      ctx.strokeStyle = hsla(p.light, 0.35 + v * 0.6); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * base, cy + Math.sin(a) * base); ctx.lineTo(cx + Math.cos(a) * (base + len), cy + Math.sin(a) * (base + len)); ctx.stroke();
    }
    // thinking sparks
    sparks.forEach((s, i) => {
      if (e.state === 'thinking') { s.a += dt * (2.4 + i * 0.4); s.trail.push([cx + Math.cos(s.a) * R * 0.62, cy + Math.sin(s.a) * R * 0.62]); }
      if (s.trail.length > 14 || (e.state !== 'thinking' && s.trail.length)) s.trail.shift();
      s.trail.forEach(([x, y], k) => { ctx.fillStyle = hsla(p.light, (k / s.trail.length) * 0.9); ctx.beginPath(); ctx.arc(x, y, 1 + (k / s.trail.length) * 2.5, 0, TAU); ctx.fill(); });
    });
    // core
    const pr = R * (0.3 + en * 0.06) * (1 + Math.sin(t * 2) * 0.02);
    g = ctx.createRadialGradient(cx, cy, 0, cx, cy, pr);
    g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.25, hsla(p.light, 0.9)); g.addColorStop(0.6, col(0.35)); g.addColorStop(1, col(0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, pr, 0, TAU); ctx.fill();
    ctx.strokeStyle = col(0.5); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.43, 0, TAU); ctx.stroke();
    shockRing(ctx, e, R, p.light);
  }

  function shockRing(ctx, e, r, c) {
    if (e.shock <= 0.01) return;
    ctx.strokeStyle = hsla(c, e.shock); ctx.lineWidth = 1 + e.shock * 4;
    ctx.beginPath(); ctx.arc(e.cx, e.cy, r * (1.35 - e.shock * 0.35), 0, TAU); ctx.stroke();
  }

  root.CoreStyles = {
    orb: { label: 'Aurora orb', draw: orb },
    sphere: { label: 'Holo sphere', draw: sphere },
    hud: { label: 'HUD rings', draw: hud },
  };
})(window);
