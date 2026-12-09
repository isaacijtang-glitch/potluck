/* Potluck receipt reader: free, in-browser text recognition (Tesseract) + receipt rules. No AI. */
(function (root) {
  const PRICE_WORD = /^\$?\d{1,4}[.,]\d{2}-?H?$/i;
  const HEADER = /\*{3,}|count|bottom|basket|member|wholesale|costco/i;
  const END = /S.?B.?TOT|SUBT|BTOTAL|SUBTOTAL/i;
  const TOTAL = /TOTAL/i;
  const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))]; };

  function linesOf(data) {
    const out = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
      const text = (l.text || '').replace(/\s+$/, '');
      if (text.trim()) out.push({ text, bbox: l.bbox, conf: l.confidence, words: l.words || [] });
    }
    return out.sort((a, b) => a.bbox.y0 - b.bbox.y0);
  }

  // Where is the price column, and where do the items start/stop?
  function findLayout(lines, W, H) {
    const pw = [], hx = [];
    for (const l of lines) for (const w of l.words) {
      const t = w.text.replace(/[,;:'"`]+$/, '');
      if (PRICE_WORD.test(t)) pw.push(w);
      else if (/^H$/i.test(t)) hx.push(w.bbox.x1);
    }
    if (pw.length < 3) return null;
    const x0s = pw.map(w => w.bbox.x0), x1s = pw.map(w => w.bbox.x1);
    const charW = median(pw.map(w => (w.bbox.x1 - w.bbox.x0) / Math.max(1, w.text.length)));
    const lineH = median(lines.map(l => l.bbox.y1 - l.bbox.y0));
    const px0 = Math.max(0, pct(x0s, 0.1) - 2.5 * charW);
    const right = Math.max(pct(x1s, 0.9), ...hx.filter(x => x > pct(x1s, 0.5) && x < pct(x1s, 0.9) + 6 * charW));
    const px1 = Math.min(W, right + 3 * charW);
    const isItem = l => /\d{3,}\s*\/?\s*[A-Za-z]{2,}|\d{4,}\s*\/\s*\d{3,}/.test(l.text) && !HEADER.test(l.text);
    const first = lines.find(isItem);
    const firstPrice = pw.reduce((m, w) => Math.min(m, w.bbox.y0), H);
    let yTop = Math.min(first ? first.bbox.y0 : H, firstPrice) - 0.6 * lineH;
    const tot = lines.find(l => TOTAL.test(l.text) && !END.test(l.text) && l.bbox.y0 > yTop);
    const lastPrice = pw.reduce((m, w) => Math.max(m, w.bbox.y1), 0);
    let yBot = tot ? tot.bbox.y1 + 1.2 * lineH : lastPrice + 1.5 * lineH;
    yTop = Math.max(0, yTop); yBot = Math.min(H, yBot);
    const codes = [];
    for (const l of lines) for (const w of l.words) if (/^\d{4,}$/.test(w.text.replace(/[^\d]/g, '')) && w.bbox.x1 < px0) codes.push(w.bbox.x0);
    const nx0 = codes.length >= 3 ? Math.max(0, pct(codes, 0.05) - 3 * charW) : 0;
    return { px0, px1, yTop, yBot, lineH, nx0 };
  }

  // Turn OCR lines into row slots; fill rows the reader skipped (judged by line spacing).
  function toSlots(lines, isSpacer) {
    const ls = lines.filter(l => l.text.trim()).sort((a, b) => a.bbox.y0 - b.bbox.y0);
    const cy = l => (l.bbox.y0 + l.bbox.y1) / 2;
    const hs = median(ls.map(l => l.bbox.y1 - l.bbox.y0));
    const diffs = [];
    for (let i = 1; i < ls.length; i++) { const d = cy(ls[i]) - cy(ls[i - 1]); if (d > 0.5 * hs) diffs.push(d); }
    const pitch = median(diffs) || hs * 1.3;
    const out = [];
    for (let i = 0; i < ls.length; i++) {
      if (i) {
        const gaps = Math.round((cy(ls[i]) - cy(ls[i - 1])) / pitch) - 1;
        for (let g = 1; g <= gaps && g <= 3; g++) out.push({ blank: true, y: cy(ls[i - 1]) + g * pitch });
      }
      out.push({ text: ls[i].text.trim(), conf: ls[i].conf, y: cy(ls[i]), spacer: isSpacer(ls[i].text) });
    }
    return { slots: out, pitch };
  }

  function parsePrice(text, conf) {
    const t = String(text || '').replace(/\s+/g, '').replace(/,/g, '.');
    let m = null;
    const re = /(\d{1,4})\.(\d{2})(?!\d)/g; let x;
    while ((x = re.exec(t))) m = x; // rightmost clean match
    let sure = /^\$?\d{1,4}\.\d{2}-?H?$/i.test(t);
    let c = null, after = '';
    if (m) { c = +m[1] * 100 + +m[2]; after = t.slice(m.index + m[0].length); }
    else if ((x = t.match(/(\d{1,4})\.(\d{2})/))) { c = +x[1] * 100 + +x[2]; after = t.slice(x.index + x[0].length); sure = false; }
    else if ((x = t.match(/^(\d{3,5})(-?H?)$/))) { c = +x[1]; after = x[2]; sure = false; }
    if (c == null) return null;
    return { c, neg: after.startsWith('-'), tx: /H/i.test(after), sure };
  }

  function nameKind(text, started) {
    const t = text.replace(/^[^A-Za-z0-9]+/, '').trim();
    if (END.test(t)) return { kind: 'end' };
    if (/(^|\s)TAX\b/i.test(t) || (TOTAL.test(t) && !END.test(t))) return { kind: 'end' };
    if (HEADER.test(t) || /([^\d\s])\1{3,}|[X*#]{3,}/i.test(t)) return { kind: 'spacer' };
    const tok = t.split(/\s+/);
    for (let j = 0; j < tok.length - 1; j++) {
      const a = tok[j].replace(/[^0-9A-Za-z\/]/g, '');
      if ((a.match(/\d/g) || []).length < 3) continue;
      const restT = tok.slice(j + 1).join(' ');
      const d = restT.match(/^\/?\s*(\d{3,})/);
      if ((d && /\//.test(restT.slice(0, 3))) || (/\/$/.test(tok[j]) && d)) {
        if (!/[A-Za-z]{3,}/.test(restT.slice(d[0].length))) return { kind: 'disc', code: d[1] };
      }
      const nm = t.slice(t.indexOf(tok[j]) + tok[j].length).replace(/^\s*\/?\s*/, '');
      if (/[A-Za-z]{2,}/.test(tok[j + 1]) || /^[A-Za-z]/.test(nm)) {
        return { kind: 'item', code: a.replace(/\D/g, ''), name: nm.replace(/\s{3,}.*$/, '').replace(/[^A-Za-z0-9&'%.\/ -]+$/, '').replace(/^[^A-Za-z0-9]+/, '').trim() };
      }
    }
    const digits = (t.match(/\d/g) || []).length, letters = (t.match(/[A-Za-z]/g) || []).length;
    if (started && (digits >= 3 || letters >= 4)) return { kind: 'item', code: '', name: t.replace(/^\S*\d\S*\s*/, '').trim() || 'Item' };
    return { kind: 'spacer' };
  }

  // Pair item names with prices by order (crumpled paper shifts rows, so order beats position).
  function assemble(nameLines, priceLines, opts = {}) {
    const rate = opts.taxRate ?? 0.13;
    const N = toSlots(nameLines, t => nameKind(t, true).kind === 'spacer');
    const names = [];
    let endY = Infinity;
    for (const s of N.slots) {
      if (s.blank) { if (!names.length) continue; names.push({ kind: 'item', name: '', code: '', y: s.y, unsure: true }); continue; }
      const k = nameKind(s.text, names.length > 0);
      if (opts.debug) console.error('N', JSON.stringify(s.text), k.kind);
      if (k.kind === 'end') { endY = s.y; break; }
      if (k.kind === 'spacer') continue;
      names.push({ ...k, y: s.y });
    }
    const spacerYs = N.slots.filter(s => !s.blank && s.spacer).map(s => s.y);
    const P = toSlots(priceLines, t => !/\d/.test(t));
    const prices = [];
    for (const s of P.slots) {
      if (s.spacer) continue;
      if (s.blank) {
        // a row with no price because it's a header line (e.g. "*** Count 3 ***")? then skip it
        if (spacerYs.some(y => Math.abs(y * opts.nameToPrice - s.y) < 0.6 * P.pitch)) continue;
        if (opts.debug) console.error('P blank');
        if (prices.some(Boolean)) prices.push(null); continue;
      }
      const pp = parsePrice(s.text, s.conf);
      if (opts.debug) console.error('P', JSON.stringify(s.text), pp && pp.c);
      if (!pp && !prices.some(Boolean)) continue; // junk above the first price
      prices.push(pp || { c: null, sure: false, raw: s.text });
    }
    const n = names.length;
    const items = [];
    for (let i = 0; i < n; i++) {
      const nm = names[i], pr = prices[i];
      let c = pr && pr.c != null ? pr.c : null;
      let name = nm.name, tx = !!(pr && pr.tx), unsure = !!nm.unsure || !pr || !pr.sure;
      if (nm.kind === 'disc' || (pr && pr.neg)) {
        if (c != null) c = -Math.abs(c);
        const base = [...items].reverse().find(x => x.code && x.code === nm.code) || items[items.length - 1];
        name = 'Discount' + (base ? ': ' + base.name : '');
        if (!(pr && pr.tx) && base) tx = base.tx;
      }
      items.push({ name: name || '', code: nm.code || '', cents: c, tx, unsure });
    }
    const rest = prices.slice(n).filter(Boolean);
    const sub = rest[0] && rest[0].c != null ? rest[0].c : null;
    const readTax = rest[1] && rest[1].c != null && rest[1].sure ? rest[1].c : null;
    const taxedSum = items.filter(i => i.tx && i.cents != null).reduce((a, i) => a + i.cents, 0);
    const estTax = Math.round(taxedSum * rate);
    let tax = readTax, taxGuessed = false;
    if (tax == null || (sub && tax > sub * 0.25)) { tax = estTax; taxGuessed = true; }
    const readTotal = rest[2] && rest[2].c != null ? rest[2].c : null;
    const total = sub != null && readTotal != null && Math.abs(readTotal - (sub + tax)) <= 2 ? readTotal : (sub != null ? sub + tax : null);
    // one missing price and a trusted subtotal? solve for it
    const missing = items.filter(i => i.cents == null);
    const known = items.reduce((a, i) => a + (i.cents || 0), 0);
    if (missing.length === 1 && sub != null) { missing[0].cents = sub - known; missing[0].unsure = true; }
    return { items, subtotal: sub, tax, taxGuessed, total, names: n, prices: prices.length };
  }

  // Full pipeline. env: {Tesseract, makeCanvas(w,h), toInput(canvas), onProgress(text, frac)}
  async function readReceipt(img, env, opts = {}) {
    const say = env.onProgress || (() => {});
    const MAX = 2400, k0 = Math.min(1, MAX / Math.max(img.width, img.height));
    const W = Math.round(img.width * k0), H = Math.round(img.height * k0);
    const prep = (x, y, w, h, s) => {
      const c = env.makeCanvas(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, x / k0, y / k0, w / k0, h / k0, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height), p = d.data, hist = new Uint32Array(256);
      for (let i = 0; i < p.length; i += 4) { const v = (p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114) | 0; p[i] = v; hist[v]++; }
      const tot = p.length / 4; let lo = 0, hi = 255, acc = 0;
      while (lo < 255 && (acc += hist[lo]) < tot * 0.02) lo++;
      acc = 0; while (hi > 0 && (acc += hist[hi]) < tot * 0.02) hi--;
      const span = Math.max(1, hi - lo);
      for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, ((p[i] - lo) * 255) / span)); p[i] = p[i + 1] = p[i + 2] = v; }
      g.putImageData(d, 0, 0);
      return c;
    };
    const worker = await env.Tesseract.createWorker('eng', 1, env.workerOptions || {});
    try {
      const run = async (canvas, params) => {
        await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1', tessedit_char_whitelist: '', ...params });
        const r = await worker.recognize(env.toInput(canvas), {}, { blocks: true, text: true });
        return linesOf(r.data);
      };
      say('Finding the lines…', 0.15);
      const full = await run(prep(0, 0, W, H, 1), {});
      const L = findLayout(full, W, H);
      if (!L) return { items: [], error: 'Could not find any prices in this photo.' };
      say('Reading prices…', 0.45);
      const ph = L.yBot - L.yTop, sP = Math.min(3, Math.max(1.5, 400 / (L.px1 - L.px0)));
      const priceLines = await run(prep(L.px0, L.yTop, L.px1 - L.px0, ph, sP), { tessedit_char_whitelist: '0123456789.-H' });
      say('Reading item names…', 0.75);
      const sN = 1.5;
      const nameLines = await run(prep(L.nx0, L.yTop, L.px0 + 4 - L.nx0, ph, sN), {});
      say('Checking the math…', 0.95);
      const res = assemble(nameLines, priceLines, { ...opts, nameToPrice: sP / sN });
      res.store = /costco/i.test(full.slice(0, 6).map(l => l.text).join(' ')) || /wholesale/i.test(full.slice(0, 6).map(l => l.text).join(' ')) ? 'Costco' : '';
      return res;
    } finally { await worker.terminate(); }
  }

  const api = { readReceipt, assemble, parsePrice, nameKind, findLayout, toSlots };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PotluckReader = api;
})(typeof self !== 'undefined' ? self : this);
