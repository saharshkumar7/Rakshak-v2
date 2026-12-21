// Writes signed Family Mandate tokens made by the real browser code, so the bank (Python) can be
// tested against exactly what phones send. Run: node tests/make-family-fixture.cjs <out.json>
const M = require('../js/mandate-core.js');
(async () => {
  const out = {};
  for (const alg of ['Ed25519', 'P256']) {
    const elder = await M.generateIdentity(alg), checker = await M.generateIdentity(alg);
    const pay = { pa: 'safe.rbi-account@ybl', pn: 'RBI Safe Account', am: 50000 };
    const { token, request, hash } = await M.makeRequest(elder, pay, [{ k: 'bankHold' }], { from: 'Asha', bank: 'TXN-FIXTURE' });
    out[alg] = {
      elder: { alg, pub: elder.pub }, guardian: { alg, pub: checker.pub, name: 'Rohan' },
      req: token, at: request.at,
      yes: await M.makeDecision(checker, request, hash, true),
      no: await M.makeDecision(checker, request, hash, false),
      txn: { id: 'TXN-FIXTURE', vpa: pay.pa, amount: pay.am }
    };
  }
  require('fs').writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
})();
