// rent.html's side of the Vault (added 2026-12-02): the Rent screen shows
// the Vault code to members who have it, even though the general cabinet
// code stays hidden (SHOW_CABINET_CODES is false, the shelf is open); and
// the Membership card names the Vault for the tiers that include it.
const path = require('path');
const { suite } = require('./lib/sandbox');
const { loadPage } = require('./lib/browser-stub');

const RENT = path.join(__dirname, '..', 'rent.html');
const text = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&middot;/g, '·').replace(/\s+/g, ' ');

function rig(over) {
  const page = loadPage(RENT, '?token=cus_x');
  const ctx = page.ctx;
  ctx.token = 'cus_x';
  ctx.member = Object.assign({ customer_id: 'CUS-0001', comp: false, active: true, has_card: true, payment_status: 'ok',
    rentals: [], return_pending: [], all_open: [], rental_history: [{ rental_id: 'R0' }], rental_limit: 3, tier_limit: 3,
    promo_redeemed: true, free_rental_credits: 0, cabinet_code: '1111',
    membership: { tier: 'matinee', tier_status: 'active', benefits: true, slots: 3, free_slots: 1, discount_cents: 50, vault: true } }, over);
  ctx.catalogCache = []; ctx.catalogByIdCache = {}; ctx.catalogStatus = 'ready';
  ctx.reportClientError = () => {}; ctx.appBusy = () => {};
  const el = (id) => ctx.document.getElementById(id);
  return { page, ctx, el };
}

module.exports = () => suite('rent.html: the Vault', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  block(() => {
    const r = rig({ vault_access: true, vault_code: '7734' });
    r.ctx.goCode();
    const c = text(r.el('codeContent').innerHTML);
    t.eq('a Vault member sees the code section', r.el('cabinetCodeSection').style.display, '');
    t.ok('  ...headed VAULT CODE', r.el('cabinetCodeHdr').textContent === 'VAULT CODE');
    t.ok('  ...with the Vault code', /The Vault 7734/.test(c));
    t.ok('  ...and never the general cabinet code while the shelf is open', !/1111/.test(c) && !/General Collection/.test(c));
    t.ok('  ...the code is escaped', (() => { const x = rig({ vault_access: true, vault_code: '<b>9</b>' }); x.ctx.goCode(); return !/<b>9<\/b>/.test(x.el('codeContent').innerHTML); })());

    for (const [label, over] of [['no Vault access', { vault_access: false, vault_code: null }],
      ['access but no code set', { vault_access: true, vault_code: null }],
      ['a stale saved account with a code but no access', { vault_access: false, vault_code: '7734' }]]) {
      const x = rig(over);
      x.ctx.goCode();
      t.eq(label + ': no code section', x.el('cabinetCodeSection').style.display, 'none');
    }

    const both = rig({ vault_access: true, vault_code: '7734' });
    both.ctx.SHOW_CABINET_CODES = true;
    both.ctx.goCode();
    const bc = text(both.el('codeContent').innerHTML);
    t.ok('with cabinet codes switched back on, both show', /General Collection 1111/.test(bc) && /The Vault 7734/.test(bc) && both.el('cabinetCodeHdr').textContent === 'CABINET CODE');
  });

  block(() => {
    const r = rig({});
    t.ok('Matinee\'s Includes line names the Vault', / · the Vault$/.test(text(r.ctx.tierPerksText_({ slots: 3, free_slots: 1, discount_cents: 50, vault: true }, 'matinee')).trim()));
    t.ok('Admit One\'s does not', !/Vault/.test(r.ctx.tierPerksText_({ slots: 3, free_slots: 0, discount_cents: 50, vault: false }, 'supporting_cast')));
    t.ok('an older backend without the field: by tier', /the Vault/.test(r.ctx.tierPerksText_({ slots: 4, free_slots: 2, discount_cents: 100 }, 'double_feature')) &&
      !/Vault/.test(r.ctx.tierPerksText_({ slots: 3, free_slots: 0, discount_cents: 50 }, 'supporting_cast')));
  });
});
