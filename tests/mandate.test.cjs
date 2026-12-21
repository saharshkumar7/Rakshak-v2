// Family Mandate engine tests. Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../js/mandate-core.js');

const known = [{ pa: 'freshmart@okaxis', pn: 'FreshMart', n: 4 }, { pa: 'sharmagrocery@okaxis', pn: 'Sharma Grocery Store', n: 2 }];
const ks = r => r.reasons.map(x => x.k).sort();

test('small payment to a known payee goes straight through', () => {
  const r = M.evaluate({ pa: 'freshmart@okaxis', pn: 'FreshMart', am: 450 }, { known });
  assert.equal(r.hold, false); assert.deepEqual(ks(r), []);
});

test('new payee above the new-payee limit is held', () => {
  const r = M.evaluate({ pa: 'priya.k@oksbi', pn: 'Priya', am: 2500 }, { known });
  assert.equal(r.hold, true); assert.deepEqual(ks(r), ['newPayee']);
});

test('new payee below the limit is fine', () => {
  assert.equal(M.evaluate({ pa: 'priya.k@oksbi', am: 1999 }, { known }).hold, false);
});

test('any payment above the per-payment limit is held, even to a known payee', () => {
  const r = M.evaluate({ pa: 'freshmart@okaxis', am: 12000 }, { known, rules: { perPayment: 10000 } });
  assert.deepEqual(ks(r), ['overLimit']);
});

test('paying while on a call is held', () => {
  const r = M.evaluate({ pa: 'freshmart@okaxis', am: 100 }, { known, onCall: true });
  assert.deepEqual(ks(r), ['onCall']);
});

test('the on-call rule can be switched off', () => {
  assert.equal(M.evaluate({ pa: 'freshmart@okaxis', am: 100 }, { known, onCall: true, rules: { onCall: false } }).hold, false);
});

test('look-alike payee IDs are caught (rn for m, digit swaps)', () => {
  for (const pa of ['freshrnart@okaxis', 'freshmart@ybl', 'fre5hmart@okaxis', 'freshmartt@okaxis']) {
    const r = M.evaluate({ pa, pn: 'Fresh Mart', am: 300 }, { known });
    assert.ok(ks(r).includes('lookalike'), pa);
  }
});

test('genuinely different payees are not called look-alikes', () => {
  for (const pa of ['ramesh.kumar@oksbi', 'cityelectric@okaxis', 'zomato@hdfcbank']) {
    assert.ok(!ks(M.evaluate({ pa, am: 100 }, { known })).includes('lookalike'), pa);
  }
});

test('a payment the Shield scored as danger is held', () => {
  assert.deepEqual(ks(M.evaluate({ pa: 'freshmart@okaxis', am: 50 }, { known, shieldLevel: 'danger' })), ['danger']);
});

test('a bad UPI ID or missing amount blocks instead of asking family', () => {
  const a = M.evaluate({ pa: 'not a vpa', am: 100 }, { known });
  assert.equal(a.blocked, true); assert.equal(a.hold, false);
  const b = M.evaluate({ pa: 'freshmart@okaxis', am: '' }, { known });
  assert.equal(b.blocked, true);
});

test('UPI links round-trip', () => {
  const link = M.upiLink({ pa: 'sharmagrocery@okaxis', pn: 'Sharma Grocery Store', am: 250 });
  assert.ok(link.startsWith('upi://pay?pa=sharmagrocery@okaxis&'), link);
  const p = M.parseUpi(link);
  assert.equal(p.pa, 'sharmagrocery@okaxis'); assert.equal(p.pn, 'Sharma Grocery Store'); assert.equal(+p.am, 250);
  assert.equal(M.parseUpi('https://example.com'), null);
});

for (const alg of ['Ed25519', 'P256']) {
  test(`full approval round trip with ${alg} keys`, async () => {
    const elder = await M.generateIdentity(alg), checker = await M.generateIdentity(alg);
    const pay = { pa: 'refunddesk@ybl', pn: 'SBI Refund Desk', am: 15000 };
    const ev = M.evaluate(pay, { known, onCall: true });
    const { token, request, hash } = await M.makeRequest(elder, pay, ev.reasons, { from: 'Dadi' });
    const pending = [{ request, hash }];

    const seen = await M.readRequest(token, elder.alg, elder.pub);
    assert.equal(seen.ok, true); assert.equal(seen.request.am, 15000); assert.equal(seen.hash, hash);

    const no = await M.makeDecision(checker, seen.request, seen.hash, false);
    const r1 = await M.readDecision(no, checker.alg, checker.pub, pending);
    assert.equal(r1.ok, true); assert.equal(r1.approve, false);

    const yes = await M.makeDecision(checker, seen.request, seen.hash, true);
    const r2 = await M.readDecision(yes, checker.alg, checker.pub, pending);
    assert.equal(r2.approve, true);
  });
}

test('a request signed by someone else is rejected', async () => {
  const elder = await M.generateIdentity(), scammer = await M.generateIdentity();
  const { token } = await M.makeRequest(scammer, { pa: 'x@ybl', am: 9000 }, []);
  assert.equal((await M.readRequest(token, elder.alg, elder.pub)).why, 'signature');
});

test('an edited request (amount changed in the link) fails the signature check', async () => {
  const elder = await M.generateIdentity();
  const { token } = await M.makeRequest(elder, { pa: 'x@ybl', am: 100 }, []);
  const [t, p, s] = token.split('.');
  const body = JSON.parse(Buffer.from(p, 'base64url').toString()); body.am = 50000;
  const forged = [t, Buffer.from(JSON.stringify(body)).toString('base64url'), s].join('.');
  assert.equal((await M.readRequest(forged, elder.alg, elder.pub)).why, 'signature');
});

test('an approval cannot be reused for a different payment', async () => {
  const elder = await M.generateIdentity(), checker = await M.generateIdentity();
  const small = await M.makeRequest(elder, { pa: 'a@ybl', am: 100 }, []);
  const big = await M.makeRequest(elder, { pa: 'b@ybl', am: 90000 }, []);
  const yes = await M.makeDecision(checker, small.request, small.hash, true);
  // pretend the approval was for the big one by swapping the id inside: signature breaks
  const r = await M.readDecision(yes, checker.alg, checker.pub, [{ request: big.request, hash: big.hash }]);
  assert.equal(r.ok, false); assert.equal(r.why, 'unknown');
});

test('a forged approval from a key that is not the checker is rejected', async () => {
  const elder = await M.generateIdentity(), checker = await M.generateIdentity(), scammer = await M.generateIdentity();
  const req = await M.makeRequest(elder, { pa: 'a@ybl', am: 5000 }, []);
  const fake = await M.makeDecision(scammer, req.request, req.hash, true);
  assert.equal((await M.readDecision(fake, checker.alg, checker.pub, [req])).why, 'signature');
});

test('expired requests and used approvals are refused', async () => {
  const elder = await M.generateIdentity(), checker = await M.generateIdentity();
  const req = await M.makeRequest(elder, { pa: 'a@ybl', am: 5000 }, [], { now: Date.now() - M.REQ_TTL - 1000 });
  assert.equal((await M.readRequest(req.token, elder.alg, elder.pub)).why, 'expired');
  const fresh = await M.makeRequest(elder, { pa: 'a@ybl', am: 5000 }, []);
  const yes = await M.makeDecision(checker, fresh.request, fresh.hash, true);
  assert.equal((await M.readDecision(yes, checker.alg, checker.pub, [Object.assign({ used: true }, fresh)])).why, 'used');
});

test('tokens are found inside pasted WhatsApp text and links', async () => {
  const id = await M.generateIdentity();
  const tok = await M.seal('inv', { name: 'Dadi', alg: id.alg, pub: id.pub }, id);
  assert.equal(M.extract(`Please be my Rakshak checker: https://x.github.io/Rakshak-v2/#fm=${tok} thanks`), tok);
  assert.equal(M.extract(tok), tok);
  const env = M.open(tok); assert.equal(env.body.name, 'Dadi');
  assert.equal(await M.checkSelf(env, id.alg, id.pub), true);
  assert.equal(M.extract('no token here'), null);
});

test('bank hand-off links round-trip and requests carry the bank reference', async () => {
  const t = M.bankToken({ tid: 't_abc', pa: 'safe@ybl', pn: 'Safe A/c', am: 50000 });
  assert.equal(M.extract('http://localhost:8000/shield/#fm=' + t), t);
  assert.deepEqual(M.openBank(t), { tid: 't_abc', pa: 'safe@ybl', pn: 'Safe A/c', am: 50000 });
  assert.equal(M.openBank('bank.!!'), null);
  const id = await M.generateIdentity();
  const { request } = await M.makeRequest(id, { pa: 'safe@ybl', am: 50000 }, [], { bank: 't_abc' });
  assert.equal(request.bank, 't_abc');
});
