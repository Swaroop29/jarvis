/* Jarvis face: animated core, wake word, spoken replies, clock, weather, devices, model picker. */
(() => {
  const $ = (s) => document.querySelector(s);
  const body = document.body;

  // ---------- pairing credentials ----------
  const qs = new URLSearchParams(location.search);
  if (qs.get('device') && qs.get('token')) {
    localStorage.setItem('jarvis.device', qs.get('device'));
    localStorage.setItem('jarvis.token', qs.get('token'));
    history.replaceState(null, '', location.pathname); // keep the token out of the address bar
  }
  const creds = { device: localStorage.getItem('jarvis.device'), token: localStorage.getItem('jarvis.token') };

  let cfg = { owner: 'Boss', speech: { listenLang: 'en-IN', wakeWords: ['jarvis'] }, hud: {}, location: {} };
  let state = 'idle';
  const setState = (s, label) => {
    state = s; body.dataset.state = s;
    $('#status').textContent = label ?? { idle: 'Standing by', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', offline: 'Hub offline', alert: 'Attention' }[s] ?? s;
  };

  // ---------- gateway connection ----------
  let ws, retry = 1000, pending = null;
  function send(type, data) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ v: 1, id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), type, from: creds.device, ts: new Date().toISOString(), data }));
  }
  function connect() {
    if (!creds.device || !creds.token) {
      setState('offline', 'Not paired');
      $('#overlayText').innerHTML = 'This screen is not paired yet.<br><span class="muted">Open the admin panel, press <b>Pair</b> on a device, and open that link here.</span>';
      return;
    }
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws?device=${encodeURIComponent(creds.device)}&token=${encodeURIComponent(creds.token)}`);
    ws.onopen = () => { retry = 1000; setState('idle'); sendBattery(); };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data); const d = msg.data || {};
      switch (msg.type) {
        case 'hello.ok': cfg = d.config || cfg; applyConfig(); renderModels(d); break;
        case 'config.update': cfg = d; applyConfig(); break;
        case 'models.update': renderModels(d); break;
        case 'devices.update': renderDevices(d); break;
        case 'hud.state': setState(d.state); break;
        case 'assistant.say':
          $('#reply .txt').textContent = d.text;
          $('#answeredBy').textContent = d.model && d.model !== 'local' ? `Answered by ${labelFor(d.model)}` : '';
          speak(d.text, d.lang);
          break;
        case 'device.revoked':
          localStorage.removeItem('jarvis.token'); creds.token = null; setState('offline', 'Removed by admin'); break;
      }
    };
    ws.onclose = (ev) => {
      if (ev.code === 4003 || !creds.token) return;
      setState('offline'); setTimeout(connect, retry); retry = Math.min(retry * 2, 30000);
    };
  }

  // ---------- models ----------
  let models = [];
  const labelFor = (id) => (models.find((m) => m.id === id) || {}).label || id;
  function renderModels(d) {
    models = d.models || models;
    $('#model').innerHTML = models.map((m) => `<option value="${m.id}" ${m.id === d.current ? 'selected' : ''}>${m.label}${m.available ? '' : ' (not set up)'}</option>`).join('');
  }
  $('#model').addEventListener('change', (e) => send('model.select', { model: e.target.value }));

  function renderDevices(list) {
    $('#devices').innerHTML = (list || []).map((d) => `<li>${d.name.replace(/</g, '&lt;')}${d.status && d.status.battery != null ? ` <span class="muted">${Math.round(d.status.battery * 100)}%</span>` : ''}</li>`).join('') || '<li class="muted">None</li>';
  }

  // ---------- speaking ----------
  const synth = window.speechSynthesis;
  function pickVoice(lang) {
    const voices = synth ? synth.getVoices() : [];
    const base = lang.split('-')[0];
    return voices.find((v) => v.lang === lang) || voices.find((v) => v.lang === 'en-GB' && base === 'en')
      || voices.find((v) => v.lang.startsWith(base)) || null;
  }
  function speak(text, lang = 'en-IN') {
    if (!synth) { setState('idle'); return; }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice(lang); if (v) u.voice = v;
    u.lang = v ? v.lang : lang; u.rate = 1.02; u.pitch = 0.95;
    u.onstart = () => { setState('speaking'); pauseListening(); };
    u.onend = u.onerror = () => { setState('idle'); resumeListening(); };
    synth.speak(u);
  }

  // ---------- listening (wake word + command) ----------
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, listeningEnabled = false, paused = false, commandMode = false, commandTimer = null;
  const wakeRe = () => new RegExp(`(?:^|\\s)(?:hey\\s+|ok\\s+)?(?:${(cfg.speech.wakeWords || ['jarvis']).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})[\\s,.!?]*`, 'i');

  function ask(text) {
    text = text.trim(); if (!text) return;
    $('#heard .txt').textContent = text;
    send('voice.transcript', { text, lang: cfg.speech.listenLang });
    setState('thinking');
  }
  function enterCommandMode() {
    commandMode = true; setState('listening');
    clearTimeout(commandTimer);
    commandTimer = setTimeout(() => { commandMode = false; if (state === 'listening') setState('idle'); }, 8000);
  }
  function startRecognition() {
    if (!SR || !listeningEnabled || paused || rec) return;
    rec = new SR();
    rec.lang = cfg.speech.listenLang || 'en-IN';
    rec.continuous = true; rec.interimResults = false; rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (!ev.results[i].isFinal) continue;
        const said = ev.results[i][0].transcript.trim();
        const m = said.match(wakeRe());
        if (m) {
          const command = said.slice(m.index + m[0].length).trim();
          if (command.length > 1) { commandMode = false; ask(command); } else enterCommandMode();
        } else if (commandMode) {
          commandMode = false; clearTimeout(commandTimer); ask(said);
        }
      }
    };
    rec.onerror = (e) => { if (e.error === 'not-allowed') { listeningEnabled = false; $('#status').textContent = 'Mic blocked'; } };
    rec.onend = () => { rec = null; setTimeout(startRecognition, 300); }; // Chrome stops periodically; restart
    try { rec.start(); } catch { rec = null; }
  }
  function pauseListening() { paused = true; if (rec) { rec.onend = null; rec.abort(); rec = null; } }
  function resumeListening() { paused = false; setTimeout(startRecognition, 400); }

  $('#mic').addEventListener('click', () => { if (!SR) return alert('Voice needs Chrome. You can still type.'); enterCommandMode(); startRecognition(); });
  $('#ask').addEventListener('submit', (e) => { e.preventDefault(); ask($('#askInput').value); $('#askInput').value = ''; });

  $('#overlay').addEventListener('click', () => {
    $('#overlay').classList.add('hidden');
    if (synth) synth.getVoices(); // warm up voice list
    listeningEnabled = Boolean(SR);
    if (!SR) $('#heard .txt').textContent = 'Voice input needs Chrome; typing works everywhere.';
    startRecognition();
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    noteActivity();
  });

  // ---------- clock, weather, battery ----------
  function applyConfig() {
    $('#city').textContent = cfg.location && cfg.location.city ? cfg.location.city : 'Weather';
    loadWeather();
  }
  function tick() {
    const now = new Date();
    $('#time').textContent = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
    $('#date').textContent = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
    nightCheck(now);
  }
  const WMO = { 0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Cloudy', 45: 'Fog', 48: 'Fog', 51: 'Drizzle', 53: 'Drizzle', 55: 'Drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm' };
  let weatherAt = 0;
  async function loadWeather(force) {
    const loc = cfg.location || {};
    if (loc.latitude == null || (!force && Date.now() - weatherAt < 25 * 60e3)) return;
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`);
      const w = await r.json();
      weatherAt = Date.now();
      $('#weather').innerHTML = `<div class="temp">${Math.round(w.current.temperature_2m)}°C</div>${WMO[w.current.weather_code] || ''} · ${Math.round(w.daily.temperature_2m_min[0])}° / ${Math.round(w.daily.temperature_2m_max[0])}°`;
    } catch { $('#weather').textContent = 'Weather unavailable'; }
  }
  async function sendBattery() {
    if (!navigator.getBattery) return;
    try { const b = await navigator.getBattery(); send('device.status', { battery: b.level, charging: b.charging }); } catch {}
  }

  // ---------- screen care: pixel shift, dim when idle, night sleep ----------
  let lastActivity = Date.now();
  function noteActivity() { lastActivity = Date.now(); body.classList.remove('dim'); }
  ['pointerdown', 'keydown'].forEach((e) => addEventListener(e, noteActivity));
  function nightCheck(now) {
    const hud = cfg.hud || {};
    const hm = now.getHours() * 60 + now.getMinutes();
    const toMin = (s) => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + m; };
    const from = toMin(hud.sleepFrom || '23:00'), until = toMin(hud.sleepUntil || '06:30');
    const asleep = from > until ? (hm >= from || hm < until) : (hm >= from && hm < until);
    body.classList.toggle('sleep', asleep && state === 'idle');
    const idleMin = (Date.now() - lastActivity) / 60e3;
    if (state !== 'idle') noteActivity();
    else if (idleMin > (hud.dimAfterMinutes || 2)) body.classList.add('dim');
  }
  let shiftStep = 0;
  setInterval(() => { // move everything a few pixels every minute to avoid burn-in
    shiftStep = (shiftStep + 1) % 8;
    const dx = [0, 3, 3, 0, -3, -3, 0, 2][shiftStep], dy = [0, 0, 3, 3, 3, 0, -3, -2][shiftStep];
    $('#shift').style.transform = `translate(${dx}px, ${dy}px)`;
  }, 60e3);

  // ---------- the core animation ----------
  const canvas = $('#core'), ctx = canvas.getContext('2d');
  let level = 0; // eases toward the state's energy
  function draw(t) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const rgb = getComputedStyle(body).getPropertyValue('--c').trim() || '76, 201, 240';
    const target = { idle: 0.25, listening: 0.75, thinking: 0.6, speaking: 0.9, offline: 0.05, alert: 1 }[state] ?? 0.3;
    level += (target - level) * 0.05;
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.36, s = t / 1000;
    const col = (a) => `rgba(${rgb}, ${a})`;

    // soft glow
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.2);
    g.addColorStop(0, col(0.18 + level * 0.25)); g.addColorStop(1, col(0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.2, 0, Math.PI * 2); ctx.fill();

    // segmented rings rotating at different speeds
    const rings = [
      { r: 1.0, segs: 48, gap: 0.45, speed: 0.05, width: 2 },
      { r: 0.86, segs: 6, gap: 0.18, speed: -0.12 - level * 0.3, width: 3 },
      { r: 0.74, segs: 90, gap: 0.6, speed: 0.2 + level * 0.4, width: 1.5 },
      { r: 0.6, segs: 3, gap: 0.35, speed: -0.35 - level * 0.6, width: 4 },
    ];
    for (const ring of rings) {
      const step = (Math.PI * 2) / ring.segs;
      ctx.strokeStyle = col(0.35 + level * 0.5); ctx.lineWidth = ring.width;
      for (let i = 0; i < ring.segs; i++) {
        const a0 = i * step + s * ring.speed;
        ctx.beginPath(); ctx.arc(cx, cy, R * ring.r, a0, a0 + step * (1 - ring.gap)); ctx.stroke();
      }
    }

    // voice wave around the inner core when listening or speaking
    const amp = (state === 'speaking' || state === 'listening') ? R * 0.06 * level : R * 0.01;
    ctx.beginPath();
    for (let i = 0; i <= 120; i++) {
      const a = (i / 120) * Math.PI * 2;
      const rr = R * 0.45 + Math.sin(a * 6 + s * 5) * amp + Math.sin(a * 11 - s * 7) * amp * 0.5;
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath(); ctx.strokeStyle = col(0.8); ctx.lineWidth = 1.5; ctx.stroke();

    // inner orb
    const pulse = 1 + Math.sin(s * (2 + level * 4)) * 0.04 * (0.5 + level);
    const g2 = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.3 * pulse);
    g2.addColorStop(0, 'rgba(255,255,255,0.95)'); g2.addColorStop(0.35, col(0.9)); g2.addColorStop(1, col(0));
    ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(cx, cy, R * 0.3 * pulse, 0, Math.PI * 2); ctx.fill();

    requestAnimationFrame(draw);
  }

  // ---------- start ----------
  setState('offline', 'Connecting');
  tick(); setInterval(tick, 1000);
  setInterval(() => loadWeather(), 5 * 60e3);
  setInterval(sendBattery, 5 * 60e3);
  setInterval(() => send('ping', {}), 25e3);
  requestAnimationFrame(draw);
  connect();
})();
