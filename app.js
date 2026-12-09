// Potluck app: local bill editing, receipt reading (reader.js), and live claim links (Supabase).
const COLORS = ['#ffd166', '#a8d5ff', '#f7b2bd', '#b8e0d2', '#c3b8ff', '#ffb38a', '#d6e8a0', '#e9c8a8'];
const KEY = 'potluck.bill.v1', NKEY = 'potluck.names', RKEY = 'potluck.recent';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cents = v => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isFinite(n) ? Math.round(n * 100) : 0; };
const money = c => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toFixed(2);
const num = c => (c / 100).toFixed(2);
const rid = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
const initials = n => (n || '?').trim().slice(0, 1).toUpperCase();
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

let toastT;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

const blankBill = (people = [], payer = '', kind = 'grocery') => ({ kind, store: '', people, payer, rate: '13', tax: '', extra: '', total: '', items: [] });
let S = lsGet(KEY, null);
if (!S || !Array.isArray(S.items) || !Array.isArray(S.people)) S = blankBill();
let names = lsGet(NKEY, []);
const save = () => lsSet(KEY, S);
function remember(n) { names = [n, ...names.filter(x => x.toLowerCase() !== n.toLowerCase())].slice(0, 12); lsSet(NKEY, names); }

// ---------- money math ----------
// split c cents across weights, exact to the cent (largest remainder)
function alloc(c, w) {
  const tot = w.reduce((a, b) => a + b, 0); if (!tot || !c) return w.map(() => 0);
  const raw = w.map(x => c * x / tot), base = raw.map(Math.trunc); let left = c - base.reduce((a, b) => a + b, 0);
  const ord = raw.map((r, i) => [Math.abs(r - base[i]), i]).sort((a, b) => b[0] - a[0]); const step = Math.sign(left);
  for (let k = 0; left !== 0; k++) { base[ord[k % ord.length][1]] += step; left -= step; }
  return base;
}
// items: per-person item totals; tax goes only to people with taxed lines (by share); fees by item share
function compute(st) {
  const P = st.people.map(p => p.id), idx = Object.fromEntries(P.map((p, i) => [p, i]));
  const items = P.map(() => 0), taxed = P.map(() => 0); let sub = 0, taxSub = 0;
  for (const it of st.items) {
    const c = cents(it.price); sub += c;
    const who = it.who.filter(w => w in idx), tgt = who.length ? who : P; if (!tgt.length) continue;
    const parts = alloc(c, tgt.map(() => 1));
    tgt.forEach((p, k) => { items[idx[p]] += parts[k]; if (it.tx) taxed[idx[p]] += parts[k]; });
    if (it.tx) taxSub += c;
  }
  const tax = cents(st.tax), extra = cents(st.extra);
  const taxS = alloc(tax, taxSub > 0 ? taxed.map(v => Math.max(v, 0)) : items.map(v => Math.max(v, 0)));
  const exS = alloc(extra, items.map(v => Math.max(v, 0)));
  return { sub, tax, extra, taxSub, items, taxS, exS, tot: P.map((_, i) => items[i] + taxS[i] + exS[i]) };
}
const colorOf = (people, pid) => COLORS[Math.max(0, people.findIndex(p => p.id === pid)) % COLORS.length];

function summary(st, extraNote = '') {
  const r = compute(st), P = st.people, pn = pid => P.find(p => p.id === pid)?.name || '?';
  const out = [`${st.store || 'Receipt'}: ${money(r.sub + r.tax + r.extra)} total, paid by ${pn(st.payer)}`];
  P.forEach((p, i) => { if (p.id !== st.payer) out.push(`${p.name} owes ${pn(st.payer)} ${money(r.tot[i])}`); });
  const pi = P.findIndex(p => p.id === st.payer); if (pi >= 0) out.push(`(${pn(st.payer)}'s own share: ${money(r.tot[pi])})`);
  if (extraNote) out.push(extraNote);
  out.push('Split with Potluck');
  return out.join('\n');
}
async function copyText(txt, ok) { try { await navigator.clipboard.writeText(txt); toast(ok); } catch (e) { prompt('Copy this:', txt); } }
function oweHTML(st, r) {
  const P = st.people, payer = P.find(p => p.id === st.payer);
  if (P.length < 2) return '<p class="empty">Add at least two people to split.</p>';
  return P.filter(p => p.id !== st.payer).map(p => { const i = P.indexOf(p);
    return `<div class="owe"><span class="av" style="background:${colorOf(P, p.id)}">${esc(initials(p.name))}</span><span class="who"><b>${esc(p.name)}</b> owes ${esc(payer?.name || '?')}</span><span class="amt">${money(r.tot[i])}</span></div>`; }).join('');
}
function sharesHTML(st, r) {
  const P = st.people; if (!P.length) return '';
  return `<tr><th>Person</th><th>Items</th><th>Tax</th>${r.extra ? `<th>${st.kind === 'meal' ? 'Tip' : 'Fees'}</th>` : ''}<th>Total</th></tr>` +
    P.map((p, i) => `<tr><td>${esc(p.name)}</td><td>${num(r.items[i])}</td><td>${num(r.taxS[i])}</td>${r.extra ? `<td>${num(r.exS[i])}</td>` : ''}<td><b>${num(r.tot[i])}</b></td></tr>`).join('');
}

// ---------- home: people ----------
function renderPeople() {
  $('people').innerHTML = S.people.length ? S.people.map(p => `<span class="chip"><span class="av" style="background:${colorOf(S.people, p.id)}">${esc(initials(p.name))}</span>${esc(p.name)}<button class="x" type="button" data-rm="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">×</button></span>`).join('')
    : '<p class="empty">Nobody at the table yet. Add everyone splitting this, including you.</p>';
  const have = new Set(S.people.map(p => p.name.toLowerCase())), sg = names.filter(n => !have.has(n.toLowerCase()));
  $('sugg').innerHTML = sg.length ? '<span>Recent</span>' + sg.map(n => `<button type="button" data-add="${esc(n)}">+ ${esc(n)}</button>`).join('') : '';
  if (!S.people.some(p => p.id === S.payer)) S.payer = S.people[0]?.id || '';
  $('payer').innerHTML = S.people.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join(''); $('payer').value = S.payer;
}
function addPerson(n) {
  n = n.trim().slice(0, 24); if (!n || S.people.some(p => p.name.toLowerCase() === n.toLowerCase())) return;
  S.people.push({ id: rid(5), name: n }); remember(n); renderPeople(); renderItems(); renderTotals();
}
$('addp').addEventListener('submit', e => { e.preventDefault(); addPerson($('pname').value); $('pname').value = ''; $('pname').focus(); });
$('sugg').addEventListener('click', e => { const b = e.target.closest('[data-add]'); if (b) addPerson(b.dataset.add); });
$('people').addEventListener('click', e => { const b = e.target.closest('[data-rm]'); if (!b) return; const pid = b.dataset.rm;
  S.people = S.people.filter(p => p.id !== pid); S.items.forEach(it => it.who = it.who.filter(w => w !== pid)); renderPeople(); renderItems(); renderTotals(); });
$('payer').addEventListener('change', e => { S.payer = e.target.value; renderTotals(); });

// ---------- home: lines ----------
function eachText(it) { const n = it.who.length || S.people.length; return n > 1 ? money(Math.round(cents(it.price) / n)) + ' each' : ''; }
function lineHTML(it) {
  const allOn = !it.who.length;
  return `<div class="line${it.unsure ? ' unsure' : ''}" data-id="${esc(it.id)}">
  <div class="hd"><input class="nm" value="${esc(it.name)}" placeholder="Item" aria-label="Item name"><input class="pr" value="${esc(it.price)}" inputmode="decimal" placeholder="0.00" aria-label="Price"><button class="del" type="button" aria-label="Delete line">×</button></div>
  ${it.unsure ? '<div class="flag">Couldn\'t read this one clearly. Check it against the receipt.</div>' : ''}
  <div class="tags"><button type="button" class="tag all${allOn ? ' on' : ''}" data-all>Everyone</button>${S.people.map(p => { const on = it.who.includes(p.id);
    return `<button type="button" class="tag${on ? ' on' : ''}" data-p="${esc(p.id)}" aria-pressed="${on}" style="${on ? 'background:' + colorOf(S.people, p.id) : ''}">${esc(p.name)}</button>`; }).join('')}
  <span class="each">${eachText(it)}</span><button type="button" class="tag tx${it.tx ? ' on' : ''}" data-tx aria-pressed="${!!it.tx}" title="This line is taxed">TAX</button></div></div>`;
}
function renderItems() { $('items').innerHTML = S.items.length ? S.items.map(lineHTML).join('') : '<p class="empty">No lines yet. Snap the receipt above, or add lines by hand.</p>'; }
function renderTotals() {
  const r = compute(S); $('sub').textContent = num(r.sub);
  const expect = r.sub + r.tax + r.extra, given = cents(S.total), ck = $('check');
  const flagged = S.items.filter(i => i.unsure).length;
  if (S.total === '' || S.total == null) { ck.className = 'check'; ck.textContent = `Lines + tax + ${S.kind === 'meal' ? 'tip' : 'fees'} = ${money(expect)}. Type the receipt total to double-check.`; }
  else if (given === expect) { ck.className = 'check ok'; ck.textContent = `Matches the receipt total of ${money(given)}.` + (flagged ? ' You can clear the orange flags.' : ''); }
  else { ck.className = 'check bad'; ck.textContent = `${money(Math.abs(expect - given))} ${expect > given ? 'over' : 'under'} the receipt. Lines + tax + ${S.kind === 'meal' ? 'tip' : 'fees'} = ${money(expect)}, receipt says ${money(given)}.` + (flagged ? ` Check the ${flagged} orange line${flagged > 1 ? 's' : ''} first.` : ' Look for a missed line or discount.'); }
  $('owe').innerHTML = oweHTML(S, r); $('shares').innerHTML = sharesHTML(S, r);
  save();
}
const KIND = {
  grocery: { h: "Who's it for?", hint: "Tap whose it is. Tap more than one to split it. Leave it alone and the whole house shares it.", store: 'Store name', extra: 'Fees', bill: "Tap your name on what's yours. You can tag someone else too." },
  meal: { h: 'Who ate what?', hint: 'Tap who had each dish. Tap more than one to share it. Leave it alone and the whole table splits it.', store: 'Restaurant name', extra: 'Tip', bill: 'Tap your name on what you ate. You can tag someone else too.' }
};
function applyKind() {
  const k = KIND[S.kind] ? S.kind : 'grocery', t = KIND[k];
  document.querySelectorAll('[data-kind]').forEach(b => b.setAttribute('aria-checked', b.dataset.kind === k));
  $('s3t').textContent = t.h; $('s3h').textContent = t.hint; $('store').placeholder = t.store; $('extraL').textContent = t.extra; $('tips').hidden = k !== 'meal';
}
document.querySelector('.kind').addEventListener('click', e => { const b = e.target.closest('[data-kind]'); if (!b) return; S.kind = b.dataset.kind; applyKind(); save(); });
$('tips').addEventListener('click', e => { const b = e.target.closest('[data-tip]'); if (!b) return;
  const items = S.items.reduce((a, i) => a + cents(i.price), 0); S.extra = num(Math.round(items * +b.dataset.tip / 100)); $('extra').value = S.extra; renderTotals();
  toast(`${b.dataset.tip}% tip on ${money(items)} before tax`); });
function renderAll() { applyKind(); $('store').value = S.store || ''; $('tax').value = S.tax || ''; $('extra').value = S.extra || ''; $('total').value = S.total || ''; $('rate').value = S.rate ?? '13'; renderPeople(); renderItems(); renderTotals(); }

$('items').addEventListener('click', e => {
  const row = e.target.closest('.line'), b = e.target.closest('button'); if (!row || !b) return;
  const it = S.items.find(x => x.id === row.dataset.id); if (!it) return;
  if (b.classList.contains('del')) { S.items = S.items.filter(x => x !== it); renderItems(); renderTotals(); return; }
  if (b.hasAttribute('data-all')) it.who = [];
  else if (b.hasAttribute('data-tx')) it.tx = !it.tx;
  else if (b.dataset.p) { const p = b.dataset.p; it.who = it.who.includes(p) ? it.who.filter(w => w !== p) : [...it.who, p]; }
  row.outerHTML = lineHTML(it); renderTotals();
});
$('items').addEventListener('input', e => {
  const row = e.target.closest('.line'), it = row && S.items.find(x => x.id === row.dataset.id); if (!it) return;
  if (e.target.classList.contains('nm')) it.name = e.target.value;
  else { it.price = e.target.value; row.querySelector('.each').textContent = eachText(it); }
  if (it.unsure) { it.unsure = false; row.classList.remove('unsure'); row.querySelector('.flag')?.remove(); }
  renderTotals();
});
$('addi').addEventListener('click', () => { const it = { id: rid(6), name: '', price: '', who: [], tx: false }; S.items.push(it); renderItems(); renderTotals(); $('items').lastElementChild.querySelector('.nm').focus(); });
for (const k of ['tax', 'extra', 'total']) $(k).addEventListener('input', e => { S[k] = e.target.value; renderTotals(); });
$('store').addEventListener('input', e => { S.store = e.target.value; save(); });
$('rate').addEventListener('change', e => { S.rate = e.target.value; save(); });
$('estTax').addEventListener('click', () => {
  const taxed = S.items.filter(i => i.tx).reduce((a, i) => a + cents(i.price), 0);
  S.tax = num(Math.round(taxed * (+S.rate || 0) / 100)); $('tax').value = S.tax; renderTotals();
  toast(taxed ? `${S.rate}% of ${money(taxed)} in taxed lines` : 'No lines are marked TAX yet');
});

const dlg = $('dlg');
const clear = () => { S = blankBill(S.people, S.payer, S.kind); $('readNote').textContent = ''; renderAll(); };
$('reset').addEventListener('click', () => { dlg.classList.add('open'); $('dOk').focus(); });
$('dNo').addEventListener('click', () => dlg.classList.remove('open'));
$('dOk').addEventListener('click', () => { dlg.classList.remove('open'); clear(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.classList.remove('open'); });
$('blank').addEventListener('click', () => { if (S.items.length && !confirmClear()) return; S = blankBill(S.people, S.payer, S.kind); renderAll(); $('addi').click(); });
function confirmClear() { return confirm('Replace the current lines?'); }
$('copy').addEventListener('click', () => copyText(summary(S), 'Copied. Paste it in the group chat.'));

// ---------- receipt reading (free, on-device) ----------
let tessLoad = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return tessLoad ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => res(window.Tesseract); s.onerror = () => { tessLoad = null; rej(new Error('Could not load the text reader. Check your connection.')); }; document.head.appendChild(s); });
}
function loadImage(file) {
  return new Promise((res, rej) => { const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => res(img); img.onerror = () => rej(new Error('That file is not a photo this browser can open.')); img.src = url; });
}
$('pick').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  if (S.items.length && !confirmClear()) return;
  const box = $('reading'), msg = $('readMsg'), bar = $('meterBar'), note = $('readNote');
  const step = (t, f) => { msg.textContent = t; bar.style.width = Math.round(f * 100) + '%'; };
  box.hidden = false; note.className = 'hint'; note.textContent = ''; step('Loading the reader (first time takes a few seconds)…', 0.05);
  try {
    const [T, img] = await Promise.all([loadTesseract(), loadImage(file)]);
    const res = await PotluckReader.readReceipt(img, {
      Tesseract: T,
      makeCanvas: (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },
      toInput: c => c, onProgress: step
    }, { taxRate: (+S.rate || 0) / 100 });
    if (!res.items.length) throw new Error(res.error || 'No lines found.');
    const f = c => c == null ? '' : num(c);
    S = { ...blankBill(S.people, S.payer, res.store ? 'grocery' : S.kind), rate: S.rate, store: res.store || '', tax: f(res.tax), total: f(res.total),
      items: res.items.map(x => ({ id: rid(6), name: (x.name || '').toLowerCase(), price: f(x.cents), who: [], tx: !!x.tx, unsure: !!x.unsure })) };
    renderAll(); step('Done', 1);
    const sum = S.items.reduce((a, i) => a + cents(i.price), 0), fl = S.items.filter(i => i.unsure).length;
    note.textContent = `Found ${S.items.length} lines.` + (res.subtotal != null ? (sum === res.subtotal ? ` They add up to the printed subtotal of ${money(res.subtotal)}.` : ` The receipt's subtotal is ${money(res.subtotal)}; the lines add up to ${money(sum)}.`) : '') +
      (fl ? ` ${fl} line${fl > 1 ? 's are' : ' is'} marked orange: check ${fl > 1 ? 'those' : 'it'} against the paper.` : '') + (res.taxGuessed && S.tax ? ` Tax was estimated at ${S.rate}% of the taxed lines.` : '');
    setTimeout(() => { box.hidden = true; }, 700);
    $('s3').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    box.hidden = true; note.className = 'hint err'; note.textContent = (err?.message || 'Could not read that photo.') + ' Try a flatter, brighter photo, or type the lines in.';
  }
});

// ---------- live claim links (Supabase) ----------
const CFG = window.POTLUCK_CONFIG || {};
let sbP = null;
function sb() {
  if (!CFG.SUPABASE_URL || !CFG.SUPABASE_KEY) return Promise.resolve(null);
  return sbP ||= import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm').then(m => m.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, { auth: { persistSession: false } }));
}
const billLink = id => location.origin + location.pathname + '#b-' + id;
const billId = () => (location.hash.match(/^#b-([a-z0-9]{6,16})$/) || [])[1] || null;
function addRecent(b) { const list = lsGet(RKEY, []).filter(x => x.id !== b.id); list.unshift({ id: b.id, store: b.store || 'Receipt', created: b.created || Date.now(), n: b.n }); lsSet(RKEY, list.slice(0, 10)); }

$('share').addEventListener('click', async () => {
  if (S.people.length < 2) return toast('Add at least two people first');
  if (!S.items.length) return toast('Add the receipt lines first');
  const db = await sb(); if (!db) return toast('Claim links aren’t set up yet on this site');
  const btn = $('share'); btn.disabled = true; btn.textContent = 'Making the link…';
  try {
    const id = rid(10), items = S.items.map(it => ({ id: it.id, name: it.name || 'Item', price: num(cents(it.price)), tx: !!it.tx }));
    const data = { kind: S.kind || 'grocery', store: S.store || 'Receipt', people: S.people, payer: S.payer, tax: S.tax || '', extra: S.extra || '', total: S.total || '', items, created: Date.now() };
    let { error } = await db.from('bills').insert({ id, data }); if (error) throw error;
    const claims = S.items.flatMap(it => it.who.map(p => ({ bill_id: id, item_id: it.id, person_id: p })));
    if (claims.length) { ({ error } = await db.from('claims').insert(claims)); if (error) throw error; }
    addRecent({ id, store: data.store, created: data.created, n: items.length });
    const text = `Claim your stuff from ${data.store}: ${billLink(id)}`;
    if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ title: 'Potluck', text: `Claim your stuff from ${data.store}`, url: billLink(id) }); } catch (e) {} }
    else await copyText(text, 'Link copied. Paste it in the group chat.');
    location.hash = 'b-' + id;
  } catch (e) { toast('Could not make the link: ' + (e?.message || 'network error')); }
  finally { btn.disabled = false; btn.textContent = 'Send to the group to claim'; }
});

function renderRecent() {
  const list = lsGet(RKEY, []); $('recentBox').hidden = !list.length;
  $('recent').innerHTML = list.map(b => `<a href="#b-${esc(b.id)}"><span>${esc(b.store)}</span><span>${esc(new Date(b.created).toLocaleDateString())}${b.n ? ' · ' + esc(b.n) + ' lines' : ''}</span></a>`).join('');
}

// shared bill view
let B = null, filt = 'all';
const ck = (i, p) => i + '|' + p;
function billState() {
  const d = B.data; return { kind: d.kind, store: d.store, people: d.people, payer: d.payer, tax: d.tax, extra: d.extra,
    items: d.items.map(it => ({ ...it, who: d.people.map(p => p.id).filter(p => B.claims.has(ck(it.id, p))) })) };
}
function renderBill() {
  if (!B?.data) return;
  const st = billState(), P = st.people, d = B.data;
  $('bTitle').textContent = d.store || 'Shared bill';
  $('bHint').textContent = (KIND[d.kind] || KIND.grocery).bill;
  const open = st.items.filter(it => !it.who.length), done = st.items.length > 0 && !open.length;
  $('bSub').textContent = `${st.items.length} lines · paid by ${P.find(p => p.id === d.payer)?.name || '?'}` + (d.total ? ` · $${d.total}` : '');
  $('bMe').innerHTML = P.map(p => `<button type="button" class="chip${B.me === p.id ? ' me' : ''}" data-me="${esc(p.id)}" aria-pressed="${B.me === p.id}"><span class="av" style="background:${colorOf(P, p.id)}">${esc(initials(p.name))}</span>${esc(p.name)}</button>`).join('');
  $('bBar').style.width = (st.items.length ? 100 * (st.items.length - open.length) / st.items.length : 0) + '%';
  $('bBar').closest('.progress').classList.toggle('done', done);
  $('bProg').textContent = done ? 'All claimed' : `${st.items.length - open.length} of ${st.items.length} claimed`;
  document.querySelectorAll('.tabs button').forEach(t => t.classList.toggle('on', t.dataset.f === filt));
  const shown = st.items.filter(it => filt === 'all' || (filt === 'open' ? !it.who.length : it.who.includes(B.me)));
  $('bItems').innerHTML = shown.length ? shown.map(it => { const c = cents(it.price), n = it.who.length, allOn = n === P.length && n > 0;
    return `<div class="bl${n ? '' : ' open'}" data-id="${esc(it.id)}"><div class="hd"><span>${esc(it.name)}${it.tx ? '<span class="small-tx">TAX</span>' : ''}</span><b>${money(c)}</b></div>
    <div class="tags"><button type="button" class="tag all${allOn ? ' on' : ''}" data-all>Everyone</button>${P.map(p => { const on = it.who.includes(p.id);
      return `<button type="button" class="tag${on ? ' on' : ''}${p.id === B.me ? ' me' : ''}" data-p="${esc(p.id)}" aria-pressed="${on}" style="${on ? 'background:' + colorOf(P, p.id) : ''}">${esc(p.name)}</button>`; }).join('')}<span class="each">${n > 1 ? money(Math.round(c / n)) + ' each' : ''}</span></div></div>`; }).join('')
    : `<p class="empty">${filt === 'mine' ? (B.me ? 'Nothing claimed by you yet.' : 'Pick your name above first.') : 'Plates cleared. Everything is claimed.'}</p>`;
  $('bPayer').innerHTML = P.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join(''); $('bPayer').value = d.payer;
  const r = compute(st);
  $('bDoneH').textContent = done ? 'All claimed. Settle up' : 'Settle up (so far)';
  $('bOwe').innerHTML = (done ? '' : `<p class="hint">${open.length} unclaimed line${open.length > 1 ? 's' : ''} (${money(open.reduce((a, it) => a + cents(it.price), 0))}) ${open.length > 1 ? 'are' : 'is'} split between everyone for now.</p>`) + oweHTML(st, r);
  $('bShares').innerHTML = sharesHTML(st, r);
}
async function refreshClaims() {
  if (!B) return; const id = B.id, db = await sb();
  const { data, error } = await db.from('claims').select('item_id,person_id').eq('bill_id', id);
  if (!error && B?.id === id) { B.claims = new Set(data.map(x => ck(x.item_id, x.person_id))); renderBill(); }
}
async function refreshBill() {
  if (!B) return; const id = B.id, db = await sb();
  const { data, error } = await db.from('bills').select('data').eq('id', id).maybeSingle();
  if (B?.id !== id) return;
  if (error) { $('bTitle').textContent = 'Could not load this bill'; $('bSub').textContent = error.message; return false; }
  if (!data) { $('bTitle').textContent = 'Bill not found'; $('bSub').textContent = 'The link may be cut off. Ask for it again.'; return false; }
  B.data = data.data; renderBill(); return true;
}
function stopBill() { if (B?.chan) B.chan.unsubscribe(); if (B?.poll) clearInterval(B.poll); B = null; }
async function openBill(id) {
  stopBill(); $('home').hidden = true; $('billv').hidden = false; window.scrollTo(0, 0);
  $('bTitle').textContent = 'Loading…'; $('bSub').textContent = ''; $('bItems').innerHTML = ''; $('bOwe').innerHTML = ''; $('bShares').innerHTML = ''; $('bMe').innerHTML = '';
  B = { id, data: null, claims: new Set(), me: lsGet('potluck.me.' + id, '') };
  const db = await sb();
  if (!db) { $('bTitle').textContent = 'Claim links aren’t set up yet'; return; }
  if (!(await refreshBill())) return;
  await refreshClaims();
  addRecent({ id, store: B.data.store, created: B.data.created, n: B.data.items.length });
  let t; const soon = () => { clearTimeout(t); t = setTimeout(refreshClaims, 150); };
  B.chan = db.channel('bill-' + id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'claims' }, p => { if ((p.new && p.new.bill_id === id) || (p.old && p.old.bill_id === id) || !p.old?.bill_id) soon(); })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'bills', filter: 'id=eq.' + id }, p => { if (B?.id === id && p.new?.data) { B.data = p.new.data; renderBill(); } })
    .subscribe();
  B.poll = setInterval(() => { if (!document.hidden) refreshClaims(); }, 20000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && B) { refreshBill(); refreshClaims(); } });

async function setClaim(i, p, on) {
  const k = ck(i, p); if (on) B.claims.add(k); else B.claims.delete(k); renderBill();
  const db = await sb(); const row = { bill_id: B.id, item_id: i, person_id: p };
  const { error } = on ? await db.from('claims').upsert(row, { onConflict: 'bill_id,item_id,person_id', ignoreDuplicates: true })
    : await db.from('claims').delete().match(row);
  if (error) { toast('That didn’t save. Check your connection.'); refreshClaims(); }
}
$('bItems').addEventListener('click', e => {
  const b = e.target.closest('button'), row = e.target.closest('.bl'); if (!b || !row || !B?.data) return; const i = row.dataset.id;
  if (b.dataset.p) { if (!B.me) toast('Tip: pick which one you are at the top'); setClaim(i, b.dataset.p, !B.claims.has(ck(i, b.dataset.p))); }
  else if (b.hasAttribute('data-all')) { const P = B.data.people.map(p => p.id), all = P.every(p => B.claims.has(ck(i, p))); P.forEach(p => { if (all || !B.claims.has(ck(i, p))) setClaim(i, p, !all); }); }
});
$('bMe').addEventListener('click', e => { const b = e.target.closest('[data-me]'); if (!b || !B) return; B.me = B.me === b.dataset.me ? '' : b.dataset.me; lsSet('potluck.me.' + B.id, B.me); if (B.me && filt === 'all') filt = 'open'; renderBill(); });
document.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { filt = b.dataset.f; renderBill(); } });
async function saveBill(ch) {
  if (!B?.data) return; const db = await sb();
  const { data: cur } = await db.from('bills').select('data').eq('id', B.id).maybeSingle(); // merge onto latest
  B.data = { ...(cur?.data || B.data), ...ch(cur?.data || B.data) }; renderBill();
  const { error } = await db.from('bills').update({ data: B.data }).eq('id', B.id);
  if (error) toast('That didn’t save.');
}
$('bPayer').addEventListener('change', e => { const v = e.target.value; saveBill(() => ({ payer: v })); });
$('bAddP').addEventListener('submit', e => { e.preventDefault(); const n = $('bPname').value.trim().slice(0, 24); if (!n || !B?.data) return; $('bPname').value = ''; remember(n);
  const pid = rid(5); saveBill(d => d.people.some(p => p.name.toLowerCase() === n.toLowerCase()) ? {} : { people: [...d.people, { id: pid, name: n }] }).then(() => { B.me = pid; lsSet('potluck.me.' + B.id, pid); renderBill(); }); });
$('bCopy').addEventListener('click', () => { if (!B?.data) return; const st = billState(), open = st.items.filter(it => !it.who.length).length;
  copyText(summary(st, open ? `(${open} lines still unclaimed, split evenly for now)` : ''), 'Copied. Paste it in the group chat.'); });
$('bLink').addEventListener('click', () => { if (B) copyText(`Claim your stuff from ${B.data?.store || 'the receipt'}: ${billLink(B.id)}`, 'Link copied'); });

// ---------- routing ----------
function route() {
  const id = billId();
  if (id) { if (B?.id !== id) openBill(id); }
  else { stopBill(); $('billv').hidden = true; $('home').hidden = false; renderRecent(); }
}
window.addEventListener('hashchange', route);
renderAll(); route();
