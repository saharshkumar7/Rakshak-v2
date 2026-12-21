/* Rakshak Family Mandate: the engine. No screens here, so it also runs in Node for tests.
   - rules:   decide whether a payment must wait for a family member's OK
   - keys:    each phone makes its own signing key (Ed25519, or ECDSA P-256 where Ed25519 is missing)
   - links:   pairing, payment requests and decisions travel as signed links (#fm=...), sent on WhatsApp.
              No server: the link itself carries the signed message.
   Loaded before app.js, so a #fm= link is caught before the app reads the hash. */
(function (root) {
  'use strict';
  const subtle = () => (root.crypto || globalThis.crypto).subtle;
  const VERSION = 1;
  const REQ_TTL = 30 * 60 * 1000; // a request (and its approval) is good for 30 minutes

  /* ---------- small helpers ---------- */
  const enc = new TextEncoder(), dec = new TextDecoder();
  function b64u(bytes) {
    let s = ''; const b = new Uint8Array(bytes);
    for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
    const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out;
  }
  const jsonB64 = o => b64u(enc.encode(JSON.stringify(o)));
  const unJsonB64 = s => JSON.parse(dec.decode(unb64u(s)));
  function randomId(n = 12) { const b = new Uint8Array(n); (root.crypto || globalThis.crypto).getRandomValues(b); return b64u(b); }
  async function sha256(str) { return b64u(await subtle().digest('SHA-256', enc.encode(str))); }

  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length; if (!m || !n) return m || n;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  // fold the tricks scammers use to make one name look like another: rn→m, 0→o, 1→l, vv→w …
  const fold = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/0/g, 'o').replace(/1/g, 'l').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't')
    .replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[^a-z0-9@.]/g, '');
  const vpaKey = pa => String(pa || '').trim().toLowerCase();

  /* ---------- rules ---------- */
  const DEFAULT_RULES = { perPayment: 10000, newPayee: 2000, onCall: true, lookalike: true, danger: true };

  // Is `pay` a near-copy of a payee this person already trusts? Returns that payee or null.
  function lookalikeOf(pay, known) {
    const pa = vpaKey(pay.pa), local = pa.split('@')[0], name = fold(pay.pn);
    for (const k of known || []) {
      const kpa = vpaKey(k.pa); if (!kpa || kpa === pa) continue;
      const klocal = kpa.split('@')[0], kname = fold(k.pn);
      const near = (a, b) => {
        if (!a || !b || a.length < 4 || b.length < 4) return false;
        if (a === b) return true; // looks identical once folded, but the UPI ID is different
        const d = lev(a, b), tol = Math.max(a.length, b.length) >= 8 ? 2 : 1;
        return d <= tol;
      };
      if (near(fold(local), fold(klocal)) || (name && kname && name.length >= 5 && near(name, kname))) return k;
    }
    return null;
  }

  /* pay:  { pa, pn, am }   ctx: { rules, known: [{pa,pn,n}], onCall, shieldLevel }
     → { hold, reasons: [{k, v}] }. Any one reason holds the payment for a family OK. */
  function evaluate(pay, ctx = {}) {
    const rules = Object.assign({}, DEFAULT_RULES, ctx.rules || {});
    const known = ctx.known || [];
    const am = Math.max(0, +pay.am || 0);
    const isKnown = known.some(k => vpaKey(k.pa) === vpaKey(pay.pa));
    const reasons = [];
    if (!pay.pa || !/^[\w.\-]{2,}@[a-z][\w.\-]{1,}$/i.test(String(pay.pa).trim())) reasons.push({ k: 'badVpa', v: pay.pa || '' });
    if (!(am > 0)) reasons.push({ k: 'noAmount' });
    if (rules.perPayment > 0 && am > rules.perPayment) reasons.push({ k: 'overLimit', v: rules.perPayment });
    if (!isKnown && rules.newPayee >= 0 && am > rules.newPayee) reasons.push({ k: 'newPayee', v: rules.newPayee });
    if (rules.onCall && ctx.onCall) reasons.push({ k: 'onCall' });
    if (rules.lookalike) { const l = lookalikeOf(pay, known); if (l) reasons.push({ k: 'lookalike', v: l.pn || l.pa }); }
    if (rules.danger && ctx.shieldLevel === 'danger') reasons.push({ k: 'danger' });
    // a malformed ID or missing amount is not something family can approve: fix it first
    const blocked = reasons.some(r => r.k === 'badVpa' || r.k === 'noAmount');
    return { hold: !blocked && reasons.length > 0, blocked, reasons };
  }

  function upiLink(pay) {
    const p = new URLSearchParams();
    p.set('pa', pay.pa); if (pay.pn) p.set('pn', pay.pn);
    if (+pay.am > 0) p.set('am', (+pay.am).toFixed(2)); p.set('cu', 'INR');
    if (pay.tn) p.set('tn', pay.tn);
    return 'upi://pay?' + p.toString().replace(/\+/g, '%20').replace(/%40/g, '@'); // some UPI apps want a literal @
  }
  function parseUpi(payload) {
    const s = String(payload || '').trim();
    if (!/^upi:\/\/pay\?/i.test(s)) return null;
    const P = new URLSearchParams(s.slice(s.indexOf('?') + 1));
    return { pa: (P.get('pa') || '').trim(), pn: (P.get('pn') || '').trim(), am: P.get('am') || '', tn: P.get('tn') || '' };
  }

  /* ---------- keys ---------- */
  const ALGS = {
    Ed25519: { gen: { name: 'Ed25519' }, imp: { name: 'Ed25519' }, sig: { name: 'Ed25519' } },
    P256: { gen: { name: 'ECDSA', namedCurve: 'P-256' }, imp: { name: 'ECDSA', namedCurve: 'P-256' }, sig: { name: 'ECDSA', hash: 'SHA-256' } }
  };
  // The private key is made non-extractable: it can sign on this phone but can never be copied out.
  async function generateIdentity(prefer) {
    for (const alg of prefer ? [prefer] : ['Ed25519', 'P256']) {
      try {
        const kp = await subtle().generateKey(ALGS[alg].gen, false, ['sign', 'verify']);
        const pub = b64u(await subtle().exportKey('raw', kp.publicKey));
        return { alg, privateKey: kp.privateKey, publicKey: kp.publicKey, pub };
      } catch (e) { /* this browser lacks the algorithm; try the next */ }
    }
    throw new Error('No signing algorithm available');
  }
  const importPub = (alg, pub) => subtle().importKey('raw', unb64u(pub), ALGS[alg].imp, true, ['verify']);
  async function sign(id, msg) { return b64u(await subtle().sign(ALGS[id.alg].sig, id.privateKey, enc.encode(msg))); }
  async function verify(alg, pub, msg, sig) {
    try { return await subtle().verify(ALGS[alg].sig, await importPub(alg, pub), unb64u(sig), enc.encode(msg)); }
    catch (e) { return false; }
  }
  const fingerprint = async pub => (await sha256(pub)).slice(0, 8).toUpperCase().replace(/[-_]/g, 'X');

  /* ---------- signed links ----------
     #fm=<type>.<payload>.<sig>
       inv: elder asks someone to be their checker   (signed by elder)
       acc: checker accepts, sends their key back      (signed by checker)
       req: elder asks to approve one payment          (signed by elder)
       dec: checker approves or refuses that payment   (signed by checker) */
  const TYPES = ['inv', 'acc', 'req', 'dec'];
  async function seal(type, body, id) {
    const payload = jsonB64(Object.assign({ v: VERSION, t: type }, body));
    return type + '.' + payload + '.' + (await sign(id, type + '.' + payload));
  }
  function open(token) {
    const m = /^(inv|acc|req|dec)\.([\w-]+)\.([\w-]+)$/.exec(String(token || '').trim());
    if (!m) return null;
    try { const body = unJsonB64(m[2]); if (body.t !== m[1] || body.v !== VERSION) return null; return { type: m[1], body, signed: m[1] + '.' + m[2], sig: m[3] }; }
    catch (e) { return null; }
  }
  // pull a token out of anything the person pastes: a full link, a WhatsApp message, or the bare token
  function extract(text) {
    const m = /(?:#|[?&])fm=((?:inv|acc|req|dec)\.[\w-]+\.[\w-]+|bank\.[\w-]+)/.exec(String(text || ''));
    if (m) return m[1];
    const b = /\b((?:inv|acc|req|dec)\.[\w-]{20,}\.[\w-]{20,})/.exec(String(text || ''));
    return b ? b[1] : null;
  }
  /* The bank hands a held payment to the app as #fm=bank.<base64url JSON {tid, pa, pn, am}>. Not signed:
     it only fills in the form. What counts is the request the customer signs and the bank checks. */
  function openBank(token) {
    const m = /^bank\.([\w-]+)$/.exec(String(token || '').trim()); if (!m) return null;
    try { const b = unJsonB64(m[1]); return b && b.tid && b.pa && +b.am > 0 ? { tid: String(b.tid), pa: String(b.pa), pn: String(b.pn || ''), am: +b.am } : null; }
    catch (e) { return null; }
  }
  const bankToken = h => 'bank.' + jsonB64({ tid: h.tid, pa: h.pa, pn: h.pn || '', am: +h.am });
  const checkSelf = (env, alg, pub) => verify(alg, pub, env.signed, env.sig); // for inv/acc: key is inside

  /* Build a payment request. `elder` = this phone's identity; returns { token, request } */
  async function makeRequest(elder, pay, reasons, extra = {}) {
    const now = extra.now || Date.now();
    const request = { id: randomId(9), pa: pay.pa, pn: pay.pn || '', am: +(+pay.am).toFixed(2), reasons: reasons.map(r => (r.v != null ? { k: r.k, v: r.v } : { k: r.k })), from: extra.from || '', at: now, exp: now + REQ_TTL, shield: extra.shield || '' };
    if (extra.bank) request.bank = String(extra.bank); // a payment the bank (Sutradhar) is holding
    if (extra.ret) request.ret = String(extra.ret);   // where the answer should open (the elder's app)
    const token = await seal('req', request, elder);
    return { token, request, hash: await sha256(token.split('.').slice(0, 2).join('.')) };
  }
  /* Checker side: check a request came from the elder they protect */
  async function readRequest(token, elderAlg, elderPub, now = Date.now()) {
    const env = open(token); if (!env || env.type !== 'req') return { ok: false, why: 'format' };
    if (!(await verify(elderAlg, elderPub, env.signed, env.sig))) return { ok: false, why: 'signature' };
    if (now > env.body.exp) return { ok: false, why: 'expired', request: env.body };
    return { ok: true, request: env.body, hash: await sha256(env.signed) };
  }
  async function makeDecision(checker, request, hash, approve, now = Date.now()) {
    return seal('dec', { id: request.id, h: hash, ok: !!approve, at: now }, checker);
  }
  /* Elder side: check a decision is from their checker, for this exact request, still in time and unused */
  async function readDecision(token, checkerAlg, checkerPub, pending, now = Date.now()) {
    const env = open(token); if (!env || env.type !== 'dec') return { ok: false, why: 'format' };
    if (!(await verify(checkerAlg, checkerPub, env.signed, env.sig))) return { ok: false, why: 'signature' };
    const p = (pending || []).find(x => x.request.id === env.body.id);
    if (!p) return { ok: false, why: 'unknown' };
    if (p.hash !== env.body.h) return { ok: false, why: 'mismatch' };
    if (p.used) return { ok: false, why: 'used' };
    if (now > p.request.exp) return { ok: false, why: 'expired' };
    return { ok: true, approve: !!env.body.ok, pending: p };
  }

  const M = { VERSION, REQ_TTL, DEFAULT_RULES, evaluate, lookalikeOf, upiLink, parseUpi, generateIdentity, sign, verify, fingerprint,
    seal, open, extract, checkSelf, openBank, bankToken, makeRequest, readRequest, makeDecision, readDecision, randomId, sha256, b64u, unb64u, fold, lev };

  if (typeof module !== 'undefined' && module.exports) { module.exports = M; return; }
  const RK = root.RK = root.RK || {}; RK.Mandate = M;

  // Catch "#fm=…" before app.js reads the hash: keep the token, show the Family screen instead.
  function catchHash() {
    const t = extract(root.location.hash);
    if (!t) return;
    M.incoming = t;
    try { root.history.replaceState(null, '', root.location.pathname + root.location.search + '#family'); } catch (e) { }
    if (typeof M.onIncoming === 'function') M.onIncoming(t);
  }
  catchHash();
  root.addEventListener('hashchange', catchHash); // registered before app.js's own listener, so it runs first
})(typeof window !== 'undefined' ? window : globalThis);
