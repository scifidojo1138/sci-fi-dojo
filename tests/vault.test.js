// The Vault (added 2026-12-02): a locked cabinet of member-only titles.
// Matinee and Double Feature members with benefits see Vault titles in the
// catalog, get the Vault code, and can rent them like any other disc (free
// slot included). Admit One, free accounts, comp, paused and ended members
// get none of it. /collection lists Vault titles, flagged members only. Every case runs
// inside block().
const { makeSandbox, suite } = require('./lib/sandbox');

const ITEM = { item_id: 'SFD-0100', title: 'Alien', format: 'DVD', in_rotation: 'TRUE', status: 'available',
  collection: 'general', rental_price: '3', replacement_cost: '25' };
const VAULT = { item_id: 'SFD-0900', title: 'Videodrome', format: '4K', in_rotation: 'TRUE', status: 'available',
  collection: 'vault', rental_price: '4', replacement_cost: '40' };
const CUST = {
  customer_id: 'CUS-0001', customer_token: 'cus_tok', display_name: 'Rita', email: 'r@x.com',
  status: 'active', payment_status: 'ok', stripe_customer_id: 'cus_stripe', comp: '', rental_limit: 2,
  free_rental_credits: 0, promo_redeemed_date: '', credit_requires_paid_rental: '',
  tier: 'matinee', tier_status: 'active', founding: 'TRUE', stripe_subscription_id: 'sub_1', member_since: '',
  paused_until: '', past_due_since: '', return_deadline: '', tier_event_at: '', notes: '',
};
const BLANK_RENTAL = { rental_id: '', customer_id: '', item_id: '', status: '', start_date: '', base_price: '',
  daily_rate: '', base_paid_date: '', extra_charged: '', last_charge_date: '', return_date: '', closed_date: '',
  notes: '', reminders_sent: '', tier_at_checkout: '', slot_type: '', discount_cents: '', extended_fee_start: '' };

function ctxWith(over, settings) {
  const ctx = makeSandbox({
    Customers: [Object.assign({}, CUST, over)],
    Catalog: [ITEM, VAULT].map((c) => Object.assign({}, c)),
    Rentals: [Object.assign({}, BLANK_RENTAL)],
    Transactions: [],
    Members: [],
    'Membership Holds': [],
  });
  const s = Object.assign({ current_vault_code: '7734', current_general_code: '1111' }, settings);
  ctx.getSettingValue = (k) => (k in s ? String(s[k]) : '');
  ctx.getActiveRentalPromo_ = () => null;
  return ctx;
}
const ids = (cat) => cat.catalog.map((i) => i.item_id);
const tryIt = (fn) => { try { return { res: fn(), err: '' }; } catch (e) { return { res: null, err: e.message }; } };

module.exports = () => suite('memberships: the Vault', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  block(() => {
    for (const [label, over] of [['Matinee', {}], ['Double Feature', { tier: 'double_feature' }],
      ['past_due inside the grace', { tier_status: 'past_due', past_due_since: new Date(Date.now() - 86400000).toISOString() }]]) {
      const ctx = ctxWith(over);
      const c = ctx.getCustomer('cus_tok').customer;
      t.eq(label + ': has the Vault and its code', [c.vault_access, c.vault_code], [true, '7734']);
      t.ok('  ...and sees Vault titles in the catalog', ids(ctx.getCatalog('cus_tok')).indexOf('SFD-0900') !== -1);
    }
    for (const [label, over] of [
      ['Admit One', { tier: 'supporting_cast' }],
      ['a free account', { tier: '', tier_status: '' }],
      ['a paused member', { tier_status: 'paused' }],
      ['an ended member', { tier_status: 'ended' }],
      ['past_due past the grace', { tier_status: 'past_due', past_due_since: new Date(Date.now() - 5 * 86400000).toISOString() }],
      ['a paused comp account', { comp: 'TRUE', status: 'paused' }],
      ['an inactive account', { status: 'paused' }],
    ]) {
      const ctx = ctxWith(over);
      const c = ctx.getCustomer('cus_tok').customer;
      t.eq(label + ': no Vault, no code', [c.vault_access, c.vault_code], [false, null]);
      t.ok('  ...and no Vault titles in the catalog', ids(ctx.getCatalog('cus_tok')).indexOf('SFD-0900') === -1 &&
        ids(ctx.getCatalog('cus_tok')).indexOf('SFD-0100') !== -1);
    }
    // Staff (comp) accounts get the Vault so they can explain it (2026-12-14),
    // with or without a tier written on the row.
    for (const [label, over] of [['a comp account', { comp: 'TRUE', tier: '', tier_status: '' }],
      ['a comp account with a tier on it', { comp: 'TRUE' }]]) {
      const ctx = ctxWith(over);
      const c = ctx.getCustomer('cus_tok').customer;
      t.eq(label + ': has the Vault and its code', [c.vault_access, c.vault_code], [true, '7734']);
      t.ok('  ...and sees Vault titles in the catalog', ids(ctx.getCatalog('cus_tok')).indexOf('SFD-0900') !== -1);
      const r = tryIt(() => ctx.doRentStart({ token: 'cus_tok', item_id: 'SFD-0900' }));
      t.ok('  ...and can rent one', r.err === '' && !!(r.res && r.res.rental_id));
    }
    const blankCode = ctxWith({}, { current_vault_code: '' }).getCustomer('cus_tok').customer;
    t.eq('no code set in Settings: access but a null code (the app shows nothing)', [blankCode.vault_access, blankCode.vault_code], [true, null]);
    const widened = ctxWith({ tier: 'supporting_cast' }, { vault_tiers: 'matinee,double_feature,supporting_cast' });
    t.eq('Settings vault_tiers can change who gets it', widened.getCustomer('cus_tok').customer.vault_access, true);
  });

  block(() => {
    const m = ctxWith({});
    const r = tryIt(() => m.doRentStart({ token: 'cus_tok', item_id: 'SFD-0900' }));
    t.ok('a Matinee member can rent a Vault title', r.err === '' && !!(r.res && r.res.rental_id));
    const row = m.__store.Rentals[m.__store.Rentals.length - 1];
    t.eq('  ...using the free rental, like any other disc', row.slot_type, 'free');
    const a = tryIt(() => ctxWith({ tier: 'supporting_cast' }).doRentStart({ token: 'cus_tok', item_id: 'SFD-0900' }));
    t.ok('Admit One cannot, and is told why', /in the Vault, for Matinee and Double Feature members/.test(a.err));
    const f = tryIt(() => ctxWith({ tier: '', tier_status: '' }).doRentStart({ token: 'cus_tok', item_id: 'SFD-0900' }));
    t.ok('a free account cannot', /in the Vault/.test(f.err));
    const g = tryIt(() => ctxWith({ tier: '', tier_status: '' }).doRentStart({ token: 'cus_tok', item_id: 'SFD-0100' }));
    t.ok('general titles are unaffected', g.err === '');
  });

  block(() => {
    const ctx = ctxWith({});
    const avail = ctx.getMembershipAvailability();
    t.eq('the Join card is told which tiers include the Vault',
      [avail.tiers.matinee.vault, avail.tiers.double_feature.vault, avail.tiers.supporting_cast.vault], [true, true, false]);
    t.eq('a member\'s own card is told too', ctx.getCustomer('cus_tok').customer.membership.vault, true);
    const pub = ctx.getPublicCatalog();
    const pubIds = (pub.catalog || pub.items || []).map((i) => i.id || i.item_id);
    t.ok('/collection lists the Vault title', pubIds.indexOf('SFD-0900') !== -1 && pubIds.indexOf('SFD-0100') !== -1);
    const v = (pub.catalog || []).find((i) => i.id === 'SFD-0900') || {};
    t.eq('  ...flagged as Vault', v.vault, true);
  });
});
