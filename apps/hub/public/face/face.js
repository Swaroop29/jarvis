/* Jarvis face: "Hey Jarvis" wake word (on-device), streamed spoken replies with live captions,
   audio-reactive core, clock, weather, devices, model pills, history and settings. */
(() => {
  const $ = (s) => document.querySelector(s);
  const body = document.body;
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isAndroid = /Android/i.test(navigator.userAgent);

  // ---------- local settings (per screen) ----------
  const DEFAULTS = { sensitivity: null, chime: true, voice: '', rate: 1.05, keepAwake: true, reduceMotion: false };
  let settings = { ...DEFAULTS };
  try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('jarvis.settings') || '{}') }; } catch {}
  const saveSettings = () => { try { localStorage.setItem('jarvis.settings', JSON.stringify(settings)); } catch {} };

  // ---------- pairing credentials ----------
  const qs = new URLSearchParams(location.search);
  if (qs.get('device') && qs.get('token')) {
    localStorage.setItem('jarvis.device', qs.get('device'));
    localStorage.setItem('jarvis.token', qs.get('token'));
    history.replaceState(null, '', location.pathname); // keep the token out of the address bar
  }
  const creds = { device: localStorage.getItem('jarvis.device'), token: localStorage.getItem('jarvis.token') };

  let cfg = { owner: 'Boss', speech: { listenLang: 'en-IN', wakeWords: ['jarvis'], wake: {} }, hud: {}, location: {} };
  let state = 'offline';
  const LABELS = { idle: 'Standing by', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking', offline: 'Hub offline', alert: 'Attention' };
  function setState(s, label) {
    state = s; body.dataset.state = s;
    $('#status').textContent = label ?? LABELS[s] ?? s;
    $('.left').dataset.status = $('#status').textContent;
    if (s !== 'idle') noteActivity();
    updateWakeThreshold();
  }

  // ---------- toasts ----------
  function toast(msg) {
    const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3300);
  }

  // ---------- gateway connection ----------
  let ws, retry = 1000, current = null; // current = id of the question being answered
  function send(type, data) {
    if (!ws || ws.readyState !== 1) return null;
    const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now() + Math.random());
    ws.send(JSON.stringify({ v: 1, id, type, from: creds.device, ts: new Date().toISOString(), data }));
    return id;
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
        case 'hud.state': if (state !== 'speaking') setState(d.state); break;
        case 'assistant.chunk': if (d.inReplyTo === current) { speakQueue.push(d.text, detectLang(d.text)); streamedAny = true; } break;
        case 'assistant.reset': if (d.inReplyTo === current) { stopSpeaking(); clearSay(); streamedAny = false; } break;
        case 'assistant.say': onReply(d); break;
        case 'device.revoked':
          localStorage.removeItem('jarvis.token'); creds.token = null; setState('offline', 'Removed by admin'); break;
      }
    };
    ws.onclose = (ev) => {
      if (ev.code === 4003 || !creds.token) return;
      setState('offline'); setTimeout(connect, retry); retry = Math.min(retry * 2, 30000);
    };
  }

  // ---------- conversation ----------
  const log = [];
  let streamedAny = false, asked = 0;
  const detectLang = (t) => (/[ऀ-ॿ]/.test(t) ? 'hi-IN' : 'en-IN');
  const STOP_RE = /^(?:(?:hey\s+)?jarvis[\s,]*)?(?:stop|cancel|quiet|shut up|enough|bas|ruko|chup|रुको|बस)[.!]*$/i;

  function ask(text) {
    text = String(text || '').trim(); if (!text) return;
    if (STOP_RE.test(text)) { stopSpeaking(); setState('idle'); showYou(text); return; }
    stopSpeaking(); clearSay();
    showYou(text);
    addLog('me', text);
    streamedAny = false; asked = performance.now();
    current = send('voice.transcript', { text, lang: cfg.speech.listenLang });
    if (!current) { toast('Not connected to the hub'); return; }
    setState('thinking');
    $('#meta').textContent = '';
  }
  function onReply(d) {
    if (d.inReplyTo && d.inReplyTo !== current) return;
    const secs = ((d.ms ?? performance.now() - asked) / 1000).toFixed(1);
    $('#meta').textContent = d.model && d.model !== 'local' && d.model !== 'none'
      ? `${labelFor(d.model)} · ${secs}s${d.firstMs && d.streamed > 1 ? ` · first words ${(d.firstMs / 1000).toFixed(1)}s` : ''}` : (d.model === 'local' ? 'Answered instantly' : '');
    addLog('jarvis', d.text, d.model);
    if (d.modelChanged) toast(d.text);
    if (!streamedAny || !d.streamed) { clearSay(); splitSentences(d.text).forEach((s) => speakQueue.push(s, d.lang || detectLang(s))); }
    if (!speakQueue.busy()) { setState('idle'); afterSpeaking(); }
  }
  function addLog(who, text, model) {
    log.push({ who, text, model, at: new Date() }); if (log.length > 50) log.shift();
    $('#history').innerHTML = log.map((l) => `<li class="${l.who === 'me' ? 'me' : ''}">${esc(l.text)}<span class="by">${l.who === 'me' ? 'You' : 'Jarvis' + (l.model && l.model !== 'local' && l.model !== 'none' ? ' · ' + esc(labelFor(l.model)) : '')} · ${l.at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span></li>`).join('');
    $('#history').lastElementChild?.scrollIntoView({ block: 'end' });
  }
  function showYou(text, interim) { const el = $('#you'); el.textContent = text ? `“${text}”` : ''; el.classList.toggle('interim', Boolean(interim)); }
  function clearSay() { $('#say').innerHTML = ''; }
  const splitSentences = (t) => (String(t).match(/[^.!?।]+[.!?।]*["')\]]?\s*/g) || [t]).map((s) => s.trim()).filter(Boolean);

  // ---------- speaking: a queue of sentences with word-by-word captions ----------
  const synth = window.speechSynthesis;
  let voices = [];
  function loadVoices() {
    voices = synth ? synth.getVoices() : [];
    const sel = $('#voice');
    const useful = voices.filter((v) => /^(en|hi|mr|kn)/i.test(v.lang));
    sel.innerHTML = '<option value="">Automatic (matches the language)</option>' +
      useful.map((v) => `<option value="${esc(v.name)}" ${v.name === settings.voice ? 'selected' : ''}>${esc(v.name)} · ${esc(v.lang)}</option>`).join('');
  }
  if (synth) { loadVoices(); synth.onvoiceschanged = loadVoices; }
  function pickVoice(lang) {
    const base = lang.split('-')[0];
    if (settings.voice && base === 'en') { const v = voices.find((x) => x.name === settings.voice); if (v) return v; }
    return voices.find((v) => v.lang === lang) || voices.find((v) => v.lang.replace('_', '-') === lang)
      || (base === 'en' && (voices.find((v) => v.lang === 'en-GB') || voices.find((v) => /^en/.test(v.lang))))
      || voices.find((v) => v.lang.startsWith(base)) || null;
  }
  let speakEnergy = 0; // drives the core while speaking
  const speakQueue = (() => {
    const q = []; let active = null; const keep = []; // keep: avoids Chrome dropping utterances (GC bug)
    function render(text) {
      const span = document.createElement('span');
      span.innerHTML = text.split(/(\s+)/).map((w) => (w.trim() ? `<span class="w">${esc(w)}</span>` : w)).join('') + ' ';
      $('#say').appendChild(span);
      const sayEl = $('#say'); sayEl.scrollTop = sayEl.scrollHeight;
      return span;
    }
    function next() {
      if (active || !q.length) { if (!active && !q.length && state === 'speaking') { setState('idle'); afterSpeaking(); } return; }
      const { text, lang } = q.shift();
      const span = render(text);
      if (!synth) { span.querySelectorAll('.w').forEach((w) => w.classList.add('on')); return next(); }
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice(lang); if (v) u.voice = v;
      u.lang = v ? v.lang : lang; u.rate = settings.rate; u.pitch = 0.95;
      const words = [...span.querySelectorAll('.w')];
      let lit = 0, gotBoundary = false;
      const light = (n) => { for (; lit < Math.min(n, words.length); lit++) words[lit].classList.add('on'); };
      u.onstart = () => {
        // If this voice sends no word events, reveal words on a timer instead.
        const per = 330 / settings.rate;
        words.forEach((_, i) => setTimeout(() => { if (!gotBoundary) light(i + 1); }, i * per));
      };
      u.onboundary = (e) => {
        if (e.name && e.name !== 'word') return;
        gotBoundary = true; speakEnergy = 1;
        light(text.slice(0, e.charIndex).split(/\s+/).filter(Boolean).length + 1);
      };
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(guard); light(words.length); active = null; keep.shift(); next(); };
      u.onend = u.onerror = finish;
      // Safety net: some devices never fire onend (or have no voice at all); don't get stuck.
      const guard = setTimeout(finish, 4000 + words.length * 700 / settings.rate);
      active = u; keep.push(u);
      if (state !== 'speaking') { setState('speaking'); beforeSpeaking(); }
      synth.speak(u);
    }
    return {
      push(text, lang) { if (text && text.trim()) { q.push({ text: text.trim(), lang }); next(); } },
      clear() { q.length = 0; active = null; keep.length = 0; if (synth) synth.cancel(); },
      busy: () => Boolean(active || q.length),
    };
  })();
  function stopSpeaking() { const was = speakQueue.busy(); speakQueue.clear(); if (was) afterSpeaking(); if (state === 'speaking') setState('idle'); }

  // ---------- chime ----------
  let outCtx = null;
  function chime(up = true) {
    if (!settings.chime) return;
    try {
      outCtx = outCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t = outCtx.currentTime;
      [up ? 880 : 660, up ? 1320 : 440].forEach((f, i) => {
        const o = outCtx.createOscillator(), g = outCtx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * 0.09);
        g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.09 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.16);
        o.connect(g).connect(outCtx.destination); o.start(t + i * 0.09); o.stop(t + i * 0.09 + 0.2);
      });
    } catch {}
  }

  // ---------- listening ----------
  // Mode "hey-jarvis": a wake-word model runs on this device all the time (wake-worker.js).
  //   After "Hey Jarvis", Chrome's speech recognition captures one command.
  // Mode "fallback": Chrome's speech recognition listens continuously for "Jarvis" (older behaviour).
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let mode = 'off', micLevel = 0, wakeScore = 0, shock = 0;
  let audioCtx = null, micStream = null, micNode = null, worker = null, feedWake = true;
  const sensitivity = () => settings.sensitivity ?? cfg.speech?.wake?.sensitivity ?? 0.5;
  function updateWakeThreshold() {
    if (!worker) return;
    // Stricter while Jarvis talks, so its own voice can't wake it (you can still interrupt).
    worker.postMessage({ type: 'threshold', value: state === 'speaking' ? Math.max(0.75, sensitivity() + 0.2) : sensitivity() });
  }
  function renderWakeMode() {
    const el = $('#wakeMode');
    if (mode === 'hey-jarvis') el.innerHTML = '<span class="ok">●</span> “Hey Jarvis”: running on this device';
    else if (mode === 'fallback') el.innerHTML = '<span class="warn">●</span> Basic mode: Chrome speech recognition listens for “Jarvis”';
    else el.innerHTML = '<span class="muted">●</span> Not listening yet (tap the screen)';
    $('#hint').innerHTML = mode === 'fallback' ? 'Say <b>“Jarvis, …”</b> or tap the core' : 'Say <b>“Hey Jarvis”</b> or tap the core';
    $('#wakeLine').style.left = `${sensitivity() * 100}%`;
  }

  async function startMic() {
    micStream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    if (!audioCtx) {
      try { audioCtx = new AudioContext({ sampleRate: 16000 }); } catch { audioCtx = new AudioContext(); }
      await audioCtx.audioWorklet.addModule('mic-worklet.js');
    }
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const src = audioCtx.createMediaStreamSource(micStream);
    micNode = new AudioWorkletNode(audioCtx, 'mic-tap');
    micNode.port.onmessage = ({ data }) => {
      micLevel = micLevel * 0.6 + Math.min(1, data.level * 8) * 0.4;
      if (worker && feedWake) worker.postMessage({ type: 'audio', samples: data.samples }, [data.samples.buffer]);
    };
    const mute = audioCtx.createGain(); mute.gain.value = 0;
    src.connect(micNode).connect(mute).connect(audioCtx.destination); // keeps the node running, silently
  }
  function stopMic() {
    try { micNode && micNode.disconnect(); } catch {}
    micStream && micStream.getTracks().forEach((t) => t.stop());
    micStream = null; micNode = null;
  }

  async function startWakeEngine() {
    const want = (cfg.speech?.wake?.engine || 'hey-jarvis') === 'hey-jarvis';
    const filesOk = want && await fetch('/wake/models/hey_jarvis_v0.1.onnx', { method: 'HEAD' }).then((r) => r.ok).catch(() => false);
    if (!filesOk || !window.AudioWorkletNode || !window.WebAssembly) return startFallback(want ? 'wake files missing' : '');
    try {
      await startMic();
      worker = new Worker('wake-worker.js');
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('wake engine took too long to start')), 20000);
        worker.onmessage = ({ data }) => {
          if (data.type === 'ready') { clearTimeout(t); resolve(); }
          else if (data.type === 'error') { clearTimeout(t); reject(new Error(data.message)); }
        };
        worker.onerror = (e) => { clearTimeout(t); reject(new Error(e.message || 'wake worker failed')); };
        worker.postMessage({ type: 'init' });
      });
      worker.onmessage = ({ data }) => {
        if (data.type === 'score') { wakeScore = data.score; $('#wakeMeter').style.width = `${Math.min(100, data.score * 100)}%`; }
        else if (data.type === 'wake') onWake();
        else if (data.type === 'error') console.warn('[wake]', data.message);
      };
      updateWakeThreshold();
      mode = 'hey-jarvis'; renderWakeMode();
    } catch (e) {
      console.warn('[wake] falling back:', e);
      if (worker) worker.terminate(); worker = null; stopMic();
      startFallback(e.name === 'NotAllowedError' ? 'microphone blocked' : 'wake engine failed');
    }
  }

  function onWake() {
    if (state === 'thinking' || cmd) return;
    shock = 1;
    if (state === 'speaking') stopSpeaking(); // barge-in: "Hey Jarvis" interrupts
    listenForCommand();
  }

  // One command after the wake word (or a tap).
  let cmd = null;
  async function listenForCommand() {
    if (!SR) { $('#askInput').focus(); toast('Voice needs Chrome. You can type here.'); return; }
    if (cmd) { cmd.abort(); return; } // second tap cancels
    chime(true);
    stopSpeaking();
    setState('listening'); showYou('…', true);
    feedWake = false;
    if (isAndroid && mode === 'hey-jarvis') stopMic(); // Android lets only one app use the mic at a time
    if (mode === 'fallback') { fallbackPaused = true; if (rec) { rec.onend = null; rec.abort(); rec = null; } }
    const r = new SR(); cmd = r;
    r.lang = cfg.speech.listenLang || 'en-IN'; r.continuous = false; r.interimResults = true; r.maxAlternatives = 1;
    let final = '', interim = '';
    const giveUp = setTimeout(() => r.abort(), 9000);
    r.onresult = (ev) => {
      interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const t = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) final += t; else interim += t;
      }
      showYou((final + interim).trim(), !final);
    };
    r.onerror = (e) => { if (e.error === 'not-allowed') toast('Microphone is blocked for this page'); };
    r.onend = async () => {
      clearTimeout(giveUp); cmd = null;
      const said = (final || interim).replace(/^(?:hey\s+)?jarvis[\s,.!?]*/i, '').trim();
      if (said) ask(said); else { showYou(''); chime(false); if (state === 'listening') setState('idle'); }
      if (isAndroid && mode === 'hey-jarvis') { try { await startMic(); } catch {} }
      feedWake = true;
      if (worker) worker.postMessage({ type: 'reset' });
      if (mode === 'fallback' && !speakQueue.busy() && state !== 'thinking') { fallbackPaused = false; setTimeout(runFallback, 300); }
    };
    try { r.start(); } catch { cmd = null; setState('idle'); feedWake = true; }
  }

  // Fallback: continuous Chrome recognition that looks for "Jarvis" in what it hears.
  let rec = null, fallbackPaused = false, commandMode = false, commandTimer = null;
  function startFallback(reason) {
    if (!SR) { mode = 'off'; renderWakeMode(); return; }
    mode = 'fallback'; renderWakeMode();
    if (reason) toast(`Basic wake mode (${reason})`);
    runFallback();
  }
  const wakeRe = () => new RegExp(`(?:^|\\s)(?:hey\\s+|ok\\s+)?(?:${(cfg.speech.wakeWords || ['jarvis']).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})[\\s,.!?]*`, 'i');
  function runFallback() {
    if (mode !== 'fallback' || fallbackPaused || rec || cmd) return;
    rec = new SR();
    rec.lang = cfg.speech.listenLang || 'en-IN'; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (!ev.results[i].isFinal) continue;
        const said = ev.results[i][0].transcript.trim();
        const m = said.match(wakeRe());
        if (m) {
          shock = 1;
          const command = said.slice(m.index + m[0].length).trim();
          if (command.length > 1) { commandMode = false; chime(true); ask(command); }
          else { commandMode = true; chime(true); setState('listening'); clearTimeout(commandTimer); commandTimer = setTimeout(() => { commandMode = false; if (state === 'listening') setState('idle'); }, 8000); }
        } else if (commandMode) { commandMode = false; clearTimeout(commandTimer); ask(said); }
      }
    };
    rec.onerror = (e) => { if (e.error === 'not-allowed') { mode = 'off'; renderWakeMode(); toast('Microphone is blocked for this page'); } };
    rec.onend = () => { rec = null; setTimeout(runFallback, 250); };
    try { rec.start(); } catch { rec = null; }
  }

  function beforeSpeaking() {
    if (mode === 'fallback') { fallbackPaused = true; if (rec) { rec.onend = null; rec.abort(); rec = null; } }
  }
  function afterSpeaking() {
    if (mode === 'fallback') { fallbackPaused = false; setTimeout(runFallback, 300); }
  }

  // ---------- inputs ----------
  $('#coreBtn').addEventListener('click', () => { if (state === 'speaking') return stopSpeaking(); shock = 1; listenForCommand(); });
  $('#mic').addEventListener('click', () => { if (state === 'speaking') stopSpeaking(); listenForCommand(); });
  $('#ask').addEventListener('submit', (e) => { e.preventDefault(); ask($('#askInput').value); $('#askInput').value = ''; });
  $('#chips').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.dataset.ask); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') { stopSpeaking(); closeDrawers(); } });

  // drawers
  const closeDrawers = () => document.querySelectorAll('.drawer').forEach((d) => d.classList.remove('open'));
  $('#historyBtn').addEventListener('click', () => { const o = !$('#historyDrawer').classList.contains('open'); closeDrawers(); $('#historyDrawer').classList.toggle('open', o); });
  $('#settingsBtn').addEventListener('click', () => { const o = !$('#settingsDrawer').classList.contains('open'); closeDrawers(); $('#settingsDrawer').classList.toggle('open', o); });
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeDrawers));

  // settings controls
  function bindSettings() {
    $('#sens').value = sensitivity(); $('#sensVal').textContent = Number(sensitivity()).toFixed(2);
    $('#chime').checked = settings.chime; $('#rate').value = settings.rate; $('#rateVal').textContent = `${settings.rate}×`;
    $('#keepAwake').checked = settings.keepAwake; $('#reduceMotion').checked = settings.reduceMotion;
  }
  $('#sens').addEventListener('input', (e) => { settings.sensitivity = Number(e.target.value); $('#sensVal').textContent = settings.sensitivity.toFixed(2); saveSettings(); updateWakeThreshold(); renderWakeMode(); });
  $('#chime').addEventListener('change', (e) => { settings.chime = e.target.checked; saveSettings(); if (settings.chime) chime(true); });
  $('#rate').addEventListener('input', (e) => { settings.rate = Number(e.target.value); $('#rateVal').textContent = `${settings.rate}×`; saveSettings(); });
  $('#voice').addEventListener('change', (e) => { settings.voice = e.target.value; saveSettings(); });
  $('#testVoice').addEventListener('click', () => { stopSpeaking(); clearSay(); speakQueue.push(`Hello ${cfg.owner || 'Boss'}, this is how I sound.`, 'en-IN'); speakQueue.push('नमस्ते, मैं जार्विस हूँ।', 'hi-IN'); });
  $('#keepAwake').addEventListener('change', (e) => { settings.keepAwake = e.target.checked; saveSettings(); keepAwake(); });
  $('#reduceMotion').addEventListener('change', (e) => { settings.reduceMotion = e.target.checked; saveSettings(); });
  $('#speedMode').addEventListener('change', (e) => send('settings.set', { speedMode: e.target.checked }));

  // first tap: unlock mic, speaker and fullscreen
  $('#overlay').addEventListener('click', async () => {
    if (!creds.token) return;
    $('#overlay').classList.add('hidden');
    if (synth) { synth.cancel(); loadVoices(); }
    try { outCtx = outCtx || new (window.AudioContext || window.webkitAudioContext)(); outCtx.resume(); } catch {}
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    keepAwake(); noteActivity();
    startWakeEngine();
  });

  // ---------- models, devices ----------
  let models = [];
  const labelFor = (id) => (models.find((m) => m.id === id) || {}).label || id;
  function renderModels(d) {
    models = d.models || models;
    const avail = models.filter((m) => m.available || m.id === d.current);
    const hidden = models.length - avail.length;
    $('#models').innerHTML = avail.map((m) => `<button data-id="${esc(m.id)}" class="${m.id === d.current ? 'on' : ''}">${esc(m.label.replace(/^Claude /, ''))}</button>`).join('')
      + (hidden ? `<span class="more" title="Add keys in .env to enable more">+${hidden} not set up</span>` : '');
    if ('speedMode' in d) $('#speedMode').checked = Boolean(d.speedMode);
  }
  $('#models').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-id]'); if (!b) return;
    send('model.select', { model: b.dataset.id }); toast(`Brain: ${labelFor(b.dataset.id)}`);
  });
  function renderDevices(list) {
    list = list || [];
    $('#devCount').textContent = list.length ? `· ${list.length} online` : '';
    $('#devices').innerHTML = list.map((d) => {
      const s = d.status || {};
      const b = s.battery != null ? `<span class="batt ${s.charging ? 'charging' : s.battery < 0.2 ? 'low' : ''}" style="--lvl:${s.battery}"><i></i>${Math.round(s.battery * 100)}%</span>` : '<span></span>';
      return `<li><span class="on"></span><span>${esc(d.name)}${d.id === creds.device ? ' <span class="muted">(this)</span>' : ''}</span>${b}</li>`;
    }).join('') || '<li class="muted">None</li>';
  }

  // ---------- clock, greeting, weather, battery ----------
  function applyConfig() {
    $('#city').textContent = cfg.location && cfg.location.city ? cfg.location.city : 'Weather';
    bindSettings(); renderWakeMode(); loadWeather(true);
  }
  function tick() {
    const now = new Date();
    const hm = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
    $('#time').innerHTML = `${hm}<span class="sec">${String(now.getSeconds()).padStart(2, '0')}</span>`;
    $('#date').textContent = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#secArc').style.strokeDashoffset = String(289 - (289 * now.getSeconds()) / 60);
    const h = now.getHours();
    $('#greeting').textContent = `${h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}, ${cfg.owner || 'Boss'}`;
    screenCare(now);
  }
  const ICONS = {
    sun: '<svg viewBox="0 0 48 48"><g class="sun"><circle cx="24" cy="24" r="8"/><path d="M24 6v5M24 37v5M6 24h5M37 24h5M11.3 11.3l3.5 3.5M33.2 33.2l3.5 3.5M11.3 36.7l3.5-3.5M33.2 14.8l3.5-3.5"/></g></svg>',
    cloud: '<svg viewBox="0 0 48 48"><path d="M14 36h20a8 8 0 0 0 0-16 11 11 0 0 0-21 3 6.5 6.5 0 0 0 1 13z"/></svg>',
    partly: '<svg viewBox="0 0 48 48"><circle cx="17" cy="17" r="6"/><path d="M17 5v3M5 17h3M8.5 8.5l2 2M25.5 8.5l-2 2"/><path d="M18 38h17a7 7 0 0 0 0-14 9.5 9.5 0 0 0-18 3 5.5 5.5 0 0 0 1 11z"/></svg>',
    rain: '<svg viewBox="0 0 48 48"><path d="M14 30h20a8 8 0 0 0 0-16 11 11 0 0 0-21 3 6.5 6.5 0 0 0 1 13z"/><path d="M17 35l-2 5M25 35l-2 5M33 35l-2 5"/></svg>',
    storm: '<svg viewBox="0 0 48 48"><path d="M14 30h20a8 8 0 0 0 0-16 11 11 0 0 0-21 3 6.5 6.5 0 0 0 1 13z"/><path d="M25 32l-4 7h6l-4 7"/></svg>',
    fog: '<svg viewBox="0 0 48 48"><path d="M8 18h32M12 25h28M8 32h30M14 39h22"/></svg>',
  };
  const WMO = { 0: ['Clear', 'sun'], 1: ['Mostly clear', 'partly'], 2: ['Partly cloudy', 'partly'], 3: ['Cloudy', 'cloud'], 45: ['Fog', 'fog'], 48: ['Fog', 'fog'], 51: ['Drizzle', 'rain'], 53: ['Drizzle', 'rain'], 55: ['Drizzle', 'rain'], 61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'], 80: ['Showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Heavy showers', 'rain'], 95: ['Thunderstorm', 'storm'], 96: ['Thunderstorm', 'storm'], 99: ['Thunderstorm', 'storm'] };
  let weatherAt = 0;
  async function loadWeather(force) {
    const loc = cfg.location || {};
    if (loc.latitude == null || (!force && Date.now() - weatherAt < 25 * 60e3)) return;
    try {
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`);
      const w = await r.json();
      weatherAt = Date.now();
      const [desc, icon] = WMO[w.current.weather_code] || ['', 'cloud'];
      $('#wxIcon').innerHTML = ICONS[icon];
      $('#temp').textContent = `${Math.round(w.current.temperature_2m)}°`;
      const rain = w.daily.precipitation_probability_max?.[0];
      $('#wxText').textContent = `${desc} · ${Math.round(w.daily.temperature_2m_min[0])}° / ${Math.round(w.daily.temperature_2m_max[0])}°${rain >= 30 ? ` · ${rain}% rain` : ''}`;
    } catch { $('#wxText').textContent = 'Weather unavailable'; }
  }
  async function sendBattery() {
    if (!navigator.getBattery) return;
    try { const b = await navigator.getBattery(); send('device.status', { battery: b.level, charging: b.charging }); } catch {}
  }

  // ---------- screen care: keep awake, pixel shift, dim when idle, night sleep ----------
  let wakeLock = null;
  async function keepAwake() {
    try {
      if (settings.keepAwake && navigator.wakeLock && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.onrelease = () => { wakeLock = null; }; }
      if (!settings.keepAwake && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
  let lastActivity = Date.now();
  function noteActivity() { lastActivity = Date.now(); body.classList.remove('dim', 'sleep'); }
  ['pointerdown', 'keydown'].forEach((e) => addEventListener(e, noteActivity));
  function screenCare(now) {
    const hud = cfg.hud || {};
    const hm = now.getHours() * 60 + now.getMinutes();
    const toMin = (s) => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + m; };
    const from = toMin(hud.sleepFrom || '23:00'), until = toMin(hud.sleepUntil || '06:30');
    const night = from > until ? (hm >= from || hm < until) : (hm >= from && hm < until);
    const idleMin = (Date.now() - lastActivity) / 60e3;
    body.classList.toggle('sleep', night && state === 'idle' && idleMin > 1);
    body.classList.toggle('dim', !night && state === 'idle' && idleMin > (hud.dimAfterMinutes || 2));
  }
  let shiftStep = 0;
  setInterval(() => { // move everything a few pixels every minute to avoid burn-in
    shiftStep = (shiftStep + 1) % 8;
    const dx = [0, 3, 3, 0, -3, -3, 0, 2][shiftStep], dy = [0, 0, 3, 3, 3, 0, -3, -2][shiftStep];
    $('#shift').style.transform = `translate(${dx}px, ${dy}px)`;
  }, 60e3);

  // ---------- the core ----------
  const canvas = $('#core'), ctx = canvas.getContext('2d');
  let energy = 0, lastFrame = 0, rgb = '76, 201, 240';
  const orbit = Array.from({ length: 3 }, (_, i) => ({ a: (i * Math.PI * 2) / 3, trail: [] }));
  function draw(t) {
    requestAnimationFrame(draw);
    const slow = settings.reduceMotion || body.classList.contains('dim') || body.classList.contains('sleep');
    const fps = body.classList.contains('sleep') ? 6 : slow ? 20 : state === 'idle' ? 40 : 60;
    if (t - lastFrame < 1000 / fps - 2) return;
    const dt = Math.min(0.1, (t - lastFrame) / 1000); lastFrame = t;

    const dpr = Math.min(window.devicePixelRatio || 1, settings.reduceMotion ? 1 : 2);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (Math.random() < 0.05) rgb = getComputedStyle(body).getPropertyValue('--c').trim() || rgb;
    const col = (a) => `rgba(${rgb}, ${a})`;

    // energy: real mic loudness while listening, word pulses while speaking
    speakEnergy *= 0.9;
    const target = state === 'listening' ? 0.35 + micLevel * 1.4
      : state === 'speaking' ? 0.45 + speakEnergy * 0.5 + Math.abs(Math.sin(t / 140)) * 0.15
      : state === 'thinking' ? 0.55 : state === 'offline' ? 0.05 : 0.18 + micLevel * 0.4 + wakeScore * 0.6;
    energy += (Math.min(1.2, target) - energy) * Math.min(1, dt * 8);

    const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.42, s = t / 1000;

    // halo
    const g = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.15);
    g.addColorStop(0, col(0.22 + energy * 0.25)); g.addColorStop(1, col(0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.15, 0, Math.PI * 2); ctx.fill();

    // outer tick ring: one tick per second, the current second glows
    const sec = new Date().getSeconds();
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2 - Math.PI / 2, big = i % 5 === 0, on = i === sec;
      const r1 = R * (big ? 0.95 : 0.97), r2 = R * 1.0;
      ctx.strokeStyle = on ? col(1) : col(big ? 0.45 : 0.2); ctx.lineWidth = on ? 2.5 : 1;
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); ctx.stroke();
    }

    // rotating segmented arcs
    const rings = [
      { r: 0.88, segs: 3, gap: 0.3, speed: 0.12 + energy * 0.5, width: 2.5 },
      { r: 0.8, segs: 40, gap: 0.55, speed: -0.06 - energy * 0.25, width: 1.2 },
      { r: 0.72, segs: 5, gap: 0.22, speed: -0.25 - energy * 0.9, width: 3.5 },
    ];
    for (const ring of rings) {
      const step = (Math.PI * 2) / ring.segs;
      ctx.strokeStyle = col(0.3 + energy * 0.45); ctx.lineWidth = ring.width;
      for (let i = 0; i < ring.segs; i++) {
        const a0 = i * step + s * ring.speed;
        ctx.beginPath(); ctx.arc(cx, cy, R * ring.r, a0, a0 + step * (1 - ring.gap)); ctx.stroke();
      }
    }

    // thinking: three orbiting sparks with trails
    if (state === 'thinking' || orbit[0].trail.length) {
      orbit.forEach((o, i) => {
        if (state === 'thinking') { o.a += dt * (2.4 + i * 0.4); o.trail.push([cx + Math.cos(o.a) * R * 0.62, cy + Math.sin(o.a) * R * 0.62]); }
        if (o.trail.length > 14 || (state !== 'thinking' && o.trail.length)) o.trail.shift();
        o.trail.forEach(([x, y], k) => { ctx.fillStyle = col((k / o.trail.length) * 0.9); ctx.beginPath(); ctx.arc(x, y, 1 + (k / o.trail.length) * 3, 0, Math.PI * 2); ctx.fill(); });
      });
    }

    // voice blob: reacts to your voice and to Jarvis speaking
    const amp = R * (0.015 + energy * 0.09);
    ctx.beginPath();
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      const rr = R * 0.5 + Math.sin(a * 5 + s * 3.1) * amp + Math.sin(a * 9 - s * 4.7) * amp * 0.6 + Math.sin(a * 3 + s * 1.3) * amp * 0.4;
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath(); ctx.strokeStyle = col(0.85); ctx.lineWidth = 1.6; ctx.stroke();
    ctx.fillStyle = col(0.05 + energy * 0.06); ctx.fill();

    // inner orb
    const pr = R * (0.26 + energy * 0.05) * (1 + Math.sin(s * (1.6 + energy * 3)) * 0.03);
    const g2 = ctx.createRadialGradient(cx, cy, 0, cx, cy, pr);
    g2.addColorStop(0, 'rgba(255,255,255,0.95)'); g2.addColorStop(0.3, col(0.95)); g2.addColorStop(1, col(0));
    ctx.fillStyle = g2; ctx.beginPath(); ctx.arc(cx, cy, pr, 0, Math.PI * 2); ctx.fill();

    // wake shockwave
    if (shock > 0.01) {
      ctx.strokeStyle = col(shock); ctx.lineWidth = 2 + shock * 4;
      ctx.beginPath(); ctx.arc(cx, cy, R * (1.05 - shock * 0.55), 0, Math.PI * 2); ctx.stroke();
      shock *= Math.pow(0.08, dt);
    }
  }

  // ---------- start ----------
  bindSettings(); renderWakeMode();
  setState('offline', 'Connecting');
  tick(); setInterval(tick, 1000);
  setInterval(() => loadWeather(), 5 * 60e3);
  setInterval(sendBattery, 5 * 60e3);
  setInterval(() => send('ping', {}), 25e3);
  requestAnimationFrame(draw);
  connect();
})();
