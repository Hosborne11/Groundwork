// Credit card deep dive: every transaction on a credit card account (charges, payments, credits, journal entries),
// read from QuickBooks' General Ledger report for that account.
// GET /api/cards                 → the AmEx account (or the first credit card) for the last 13 months
// GET /api/cards?account=<id>    → that credit card account
const { requireSession, connection, qbo, qboQueryAll, fail } = require('./_lib/util');

const ymd = d => d.toISOString().slice(0, 10);
const num = v => { if (v == null || v === '') return null; const n = parseFloat(String(v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? null : n; };

module.exports = async (req, res) => {
  if (!requireSession(req, res)) return;
  try {
    const conn = await connection();
    const accounts = (await qboQueryAll(conn, "select Id, Name, FullyQualifiedName, CurrentBalance, Active from Account where AccountType = 'Credit Card'"))
      .filter(a => a.Active !== false)
      .map(a => ({ id: a.Id, name: a.FullyQualifiedName || a.Name, balance: Number(a.CurrentBalance) || 0 }));
    if (!accounts.length) return res.json({ accounts: [], account: null, rows: [] });
    const want = String((req.query && req.query.account) || '');
    const account = accounts.find(a => a.id === want) || accounts.find(a => /amex|american express/i.test(a.name)) || accounts[0];

    const now = new Date();
    const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1));
    const cols = 'tx_date,txn_type,doc_num,name,memo,split_acc,subt_nat_amount,rbal_nat_amount';
    const gl = await qbo(conn, `/reports/GeneralLedger?account=${encodeURIComponent(account.id)}&start_date=${ymd(from)}&end_date=${ymd(now)}` +
      `&columns=${cols}&accounting_method=Accrual&sort_by=tx_date`);

    // map report columns by their key, so the column order doesn't matter
    const keys = ((gl.Columns && gl.Columns.Column) || []).map(c => {
      const k = (c.MetaData || []).find(m => m.Name === 'ColKey');
      return k ? k.Value : (c.ColTitle || '').toLowerCase();
    });
    const at = (cd, key) => { const i = keys.indexOf(key); return i >= 0 && cd[i] ? cd[i].value : ''; };
    let begin = null; const rows = [];
    (function walk(list) {
      (list || []).forEach(r => {
        if (r.Rows && r.Rows.Row) walk(r.Rows.Row);
        if (r.type === 'Section' || !r.ColData) return;
        const cd = r.ColData, first = String(cd[0] && cd[0].value || '');
        if (/^beginning balance/i.test(first)) { begin = num(at(cd, 'rbal_nat_amount')); return; }
        const date = at(cd, 'tx_date'); if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
        rows.push({ date, type: at(cd, 'txn_type'), doc: at(cd, 'doc_num'), name: at(cd, 'name'), memo: at(cd, 'memo'),
          split: at(cd, 'split_acc'), amount: num(at(cd, 'subt_nat_amount')) || 0, balance: num(at(cd, 'rbal_nat_amount')),
          id: (cd[1] && cd[1].id) || (cd[0] && cd[0].id) || '' });
      });
    })(gl.Rows && gl.Rows.Row);

    res.setHeader('Cache-Control', 'no-store');
    res.json({ fetchedAt: Date.now(), from: ymd(from), to: ymd(now), accounts, account, begin, rows });
  } catch (e) { fail(res, e); }
};
