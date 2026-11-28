const $ = (s) => document.querySelector(s);
const api = async (path, opts = {}) => {
  const res = await fetch(`/api/admin/${path}`, {
    method: opts.method ?? 'GET',
    headers: { 'content-type': 'application/json' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error ?? res.statusText), { status: res.status });
  return json;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const say = (el, text, err = false) => { el.textContent = text; el.classList.toggle('err', err); };

async function refresh() {
  let s;
  try { s = await api('status'); }
  catch (e) { if (e.status === 401) return showLogin(); throw e; }
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden'); $('#logout').classList.remove('hidden');

  $('#model').innerHTML = s.models.map((m) =>
    `<option value="${esc(m.id)}" ${m.id === s.current ? 'selected' : ''}>${esc(m.label)}${m.available ? '' : ' (not set up)'}</option>`).join('');
  $('#modelNote').textContent = s.current === s.defaultModel ? 'This is the default.' : `Default is ${s.defaultModel}.`;

  const online = new Map(s.online.map((o) => [o.id, o]));
  $('#devices').innerHTML = s.devices.map((d) => {
    const o = online.get(d.id);
    const status = !d.enabled ? 'Disabled' : o ? `Online${o.status?.battery != null ? ` · ${Math.round(o.status.battery * 100)}%` : ''}` : d.paired ? 'Offline' : 'Not paired';
    return `<tr>
      <td><span class="dot ${o ? 'on' : ''}"></span><b>${esc(d.name)}</b><div class="muted">${esc(d.id)} · ${esc(d.kind)}</div></td>
      <td>${esc(d.owner)}</td>
      <td>${d.roles.map((r) => `<span class="pill">${esc(r)}</span>`).join('')}</td>
      <td>${status}</td>
      <td style="white-space:nowrap">
        <button data-act="pair" data-id="${esc(d.id)}">${d.paired ? 'New link' : 'Pair'}</button>
        <button data-act="toggle" data-id="${esc(d.id)}" data-on="${d.enabled}">${d.enabled ? 'Disable' : 'Enable'}</button>
        <button class="danger" data-act="remove" data-id="${esc(d.id)}">Remove</button>
      </td></tr>`;
  }).join('');
}

function showLogin() {
  $('#login').classList.remove('hidden'); $('#app').classList.add('hidden'); $('#logout').classList.add('hidden');
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $('#pw').value }) });
    const j = await r.json();
    if (!r.ok) return say($('#loginMsg'), j.error, true);
    $('#pw').value = ''; refresh();
  } catch (err) { say($('#loginMsg'), err.message, true); }
});

$('#logout').addEventListener('click', async () => { await api('logout', { method: 'POST' }); showLogin(); });

$('#model').addEventListener('change', async (e) => {
  try { await api('model', { method: 'POST', body: { model: e.target.value } }); refresh(); }
  catch (err) { say($('#devMsg'), err.message, true); }
});

$('#devices').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const id = b.dataset.id;
  try {
    if (b.dataset.act === 'pair') {
      if (!confirm(`Create a new pairing link for "${id}"? Any old link for it stops working.`)) return;
      const { token } = await api(`devices/${id}/token`, { method: 'POST' });
      const link = `${location.origin}/face/?device=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`;
      const box = $('#pairLink');
      box.style.display = 'block';
      box.innerHTML = `Open this link once on <b>${esc(id)}</b> (it is shown only now):<br><code>${esc(link)}</code><br><button id="copyLink">Copy link</button>`;
      $('#copyLink').onclick = () => navigator.clipboard?.writeText(link).then(() => say($('#devMsg'), 'Link copied.'));
    }
    if (b.dataset.act === 'toggle') await api(`devices/${id}`, { method: 'PATCH', body: { enabled: b.dataset.on !== 'true' } });
    if (b.dataset.act === 'remove') {
      if (!confirm(`Remove "${id}"? It will be disconnected and its link stops working.`)) return;
      await api(`devices/${id}`, { method: 'DELETE' });
    }
    refresh();
  } catch (err) { say($('#devMsg'), err.message, true); }
});

$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const roles = [...document.querySelectorAll('.roles input:checked')].map((i) => i.value);
  try {
    await api('devices', { method: 'POST', body: { id: $('#newId').value, name: $('#newName').value, owner: $('#newOwner').value, kind: $('#newKind').value, roles } });
    e.target.reset(); say($('#devMsg'), 'Device added. Press Pair to get its link.'); refresh();
  } catch (err) { say($('#devMsg'), err.message, true); }
});

refresh();
setInterval(() => { if (!$('#app').classList.contains('hidden')) refresh(); }, 5000);
