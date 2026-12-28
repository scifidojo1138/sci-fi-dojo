// Staff WAIVE / ADJUST FEE on a returned rental (rental_adjust, backend
// 2026.12.26). The staff terminal (onboarding repo) lowers what a
// return_pending rental still owes, then runs charge-rental as usual. The
// contract: afterwards rental_billing and rent_charge_lookup report
// owed_now_cents = charge_cents (tax on it), and onboarding only charges
// when this action's reply says owed_now_cents === the charge_cents it
// sent. Every case is about money, so each runs inside block(): an
// unexpected throw counts as a failure instead of ending the suite.
const { makeSandbox, suite } = require('./lib/sandbox');

const PIN = '4321';
const DAY = 86400000;
const NOW = Date.now();
const iso = (msAgo) => new Date(NOW - msAgo + 60000).toISOString();

const ITEM = { item_id: 'SFD-0100', title: 'Solaris', rental_price: '3', replacement_cost: '50', status: 'return_pending', in_rotation: 'TRUE' };
const CUST = { customer_id: 'CUS-0001', customer_token: 'cus_tok', display_name: 'Rita', email: 'r@x.com', status: 'active', comp: '', stripe_customer_id: 'cus_stripe' };
// Out 20 days, returned yesterday (day 19): $3 base (paid) + 11 extended
// days at $1 = $14 total, $11 owed now.
const BASE = {
  rental_id: 'RNT-1', customer_id: 'CUS-0001', item_id: 'SFD-0100', status: 'return_pending',
  start_date: iso(20 * DAY), base_price: 3, daily_rate: '', base_paid_date: iso(20 * DAY),
  extra_charged: 0, last_charge_date: '', return_date: iso(DAY), reminders_sent: '', notes: '',
  hold_from: '', hold_until: '', hold_note: '', hold_paused_ms: '',
  adjusted_total: '', adjusted_from: '', adjust_note: '',
};

function ctxWith(rentalOver, opts) {
  const o = opts || {};
  const r = Object.assign({}, BASE, rentalOver);
  (o.drop || []).forEach((k) => { delete r[k]; });
  const ctx = makeSandbox({
    Rentals: [r],
    Catalog: [Object.assign({}, ITEM)],
    Customers: [Object.assign({}, CUST, o.cust || {})],
    Transactions: [],
  });
  ctx.getSettingValue = (k) => (k === 'staff_pin' ? PIN : '');
  return ctx;
}
const rental = (ctx) => ctx.__store.Rentals[0];
const billing = (ctx) => ctx.getRentalBilling().rentals[0];
const lookup = (ctx) => ctx.doRentChargeLookup({ rental_id: 'RNT-1' });
const adjust = (ctx, charge, extra) => ctx.doRentalAdjust(Object.assign(
  { staff_pin: PIN, rental_id: 'RNT-1', charge_cents: charge, note: 'Shop was closed' }, extra || {}));

module.exports = () => suite('fee adjust: lower what a returned rental owes, then charge & close', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  block(() => {
    const ctx = ctxWith({});
    t.eq('baseline: a returned rental owes $11 now', billing(ctx).owed_now_cents, 1100);
    t.eq('  ...and carries no adjustment', billing(ctx).adjusted_from_cents, 0);
  });

  // --- the happy path -----------------------------------------------------
  block(() => {
    const ctx = ctxWith({});
    const res = adjust(ctx, 400);
    t.eq('the reply reads back the new amount', [res.ok, res.rental_id, res.owed_now_cents, res.was_cents], [true, 'RNT-1', 400, 1100]);
    const b = billing(ctx);
    t.eq('rental_billing reports the adjusted amount', b.owed_now_cents, 400);
    t.eq('  ...with what it was, for the badge', b.adjusted_from_cents, 1100);
    t.eq('  ...and the note', b.adjust_note, 'Shop was closed');
    const l = lookup(ctx);
    t.eq('rent_charge_lookup reports the adjusted amount', l.owed_now_cents, 400);
    t.eq('  ...with tax on that amount, not the old one', l.tax_cents, ctx.taxCents_(400));
    t.eq('  ...and the badge figure', l.adjusted_from_cents, 1100);
    const tx = ctx.__log.txns;
    t.ok('an audit row is written', tx.length === 1 && tx[0][4] === 'rental_fee_adjusted' &&
      /\$11\.00 -> \$4\.00: Shop was closed/.test(tx[0][7]) && /^AJ/.test(tx[0][0]));
  });
  block(() => {
    // charge-rental then charges the $4 and records it with close:true.
    const ctx = ctxWith({});
    adjust(ctx, 400);
    const rec = ctx.doRentChargeRecorded({ rental_id: 'RNT-1', amount_cents: 400, close: true });
    t.eq('charging the adjusted amount closes the rental', [rec.closed, rec.status], [true, 'closed']);
    t.eq('  ...and re-shelves the disc', ctx.__store.Catalog[0].status, 'available');
    t.eq('  ...with nothing left owed', ctx.computeAccrued_(rental(ctx), ITEM).owed_now_cents, 0);
  });
  block(() => {
    const ctx = ctxWith({});
    const res = adjust(ctx, 0);
    t.eq('waiving it all reads back 0', [res.owed_now_cents, res.was_cents], [0, 1100]);
    t.eq('  ...rental_billing reports 0', billing(ctx).owed_now_cents, 0);
    t.eq('  ...the lookup reports 0 and no tax', [lookup(ctx).owed_now_cents, lookup(ctx).tax_cents], [0, 0]);
    const rec = ctx.doRentChargeRecorded({ rental_id: 'RNT-1', amount_cents: 0, close: true });
    t.eq('  ...and a $0 charge & close still closes and re-shelves', [rec.status, ctx.__store.Catalog[0].status], ['closed', 'available']);
  });
  block(() => {
    const ctx = ctxWith({});
    adjust(ctx, 0);
    ctx.doRentalClose({ rental_id: 'RNT-1' });
    t.eq('waive & close after a waiver re-shelves too', ctx.__store.Catalog[0].status, 'available');
  });
  block(() => {
    // A second, lower adjustment: the badge keeps the original amount.
    const ctx = ctxWith({});
    adjust(ctx, 600);
    const res = adjust(ctx, 200, { note: 'Even less' });
    t.eq('a second adjustment lowers it again', [res.owed_now_cents, res.was_cents], [200, 600]);
    t.eq('  ...the badge still shows the first amount', billing(ctx).adjusted_from_cents, 1100);
    t.eq('  ...the note is the latest', billing(ctx).adjust_note, 'Even less');
  });
  block(() => {
    // Partly paid already (a sweep charged $5 while it was out).
    const ctx = ctxWith({ extra_charged: 5 });
    t.eq('baseline: $6 owed after a $5 sweep charge', billing(ctx).owed_now_cents, 600);
    const res = adjust(ctx, 100);
    t.eq('adjusting a part-paid rental reads back the new amount', res.owed_now_cents, 100);
    t.eq('  ...stored as a ceiling on the total: paid + charge', rental(ctx).adjusted_total, 9);
  });
  block(() => {
    const ctx = ctxWith({});
    const res = adjust(ctx, '250');
    t.eq('charge_cents as a digit string is accepted', res.owed_now_cents, 250);
  });
  block(() => {
    const ctx = ctxWith({});
    const res = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(
      { action: 'rental_adjust', staff_pin: PIN, rental_id: 'RNT-1', charge_cents: 300, note: '' }) } }).getContent());
    t.eq('routed through doPost', [res.ok, res.owed_now_cents, res.was_cents], [true, 300, 1100]);
  });

  // --- refusals: nothing is written ---------------------------------------
  const refuses = (label, ctx, fn, matcher) => {
    t.threw(label, fn, matcher);
    t.ok('  ...and stores nothing', rental(ctx).adjusted_total === '' && ctx.__log.txns.length === 0);
  };
  block(() => { const c = ctxWith({}); refuses('a wrong PIN is refused', c, () => adjust(c, 100, { staff_pin: '0000' }), 'PIN'); });
  block(() => { const c = ctxWith({}); refuses('an increase is refused', c, () => adjust(c, 1500), 'only lower'); });
  block(() => { const c = ctxWith({}); refuses('the same amount is refused (must be lower)', c, () => adjust(c, 1100), 'only lower'); });
  block(() => { const c = ctxWith({}); refuses('a negative amount is refused', c, () => adjust(c, -1), 'whole number'); });
  block(() => { const c = ctxWith({}); refuses('a fractional amount is refused', c, () => adjust(c, 3.5), 'whole number'); });
  block(() => { const c = ctxWith({}); refuses('a missing amount is refused', c, () => adjust(c, undefined), 'whole number'); });
  block(() => { const c = ctxWith({}); refuses('a dollar string is refused', c, () => adjust(c, '4.00'), 'whole number'); });
  block(() => {
    const c = ctxWith({ status: 'active', return_date: '' });
    refuses('an active rental is refused', c, () => adjust(c, 100), 'still out');
  });
  block(() => { const c = ctxWith({ status: 'closed' }); refuses('a closed rental is refused', c, () => adjust(c, 100), 'closed'); });
  block(() => { const c = ctxWith({ status: 'paid_off' }); refuses('a kept disc is refused', c, () => adjust(c, 100), 'paid_off'); });
  block(() => { const c = ctxWith({}, { cust: { comp: 'TRUE' } }); refuses('a comp (staff) rental is refused', c, () => adjust(c, 0), 'staff account'); });
  block(() => {
    const c = ctxWith({ extra_charged: 11 });
    refuses('a rental with nothing owed is refused', c, () => adjust(c, 0), 'Nothing is owed');
  });
  block(() => {
    const c = ctxWith({}, { drop: ['adjusted_total'] });
    t.threw('a missing column is refused by name', () => adjust(c, 100), 'adjusted_total');
    t.ok('  ...before anything is written', c.__log.txns.length === 0);
  });
  block(() => {
    const c = ctxWith({});
    t.threw('an unknown rental is refused', () => c.doRentalAdjust({ staff_pin: PIN, rental_id: 'RNT-9', charge_cents: 0 }), 'not found');
  });

  // --- the adjustment stays with the logged return --------------------------
  block(() => {
    const ctx = ctxWith({});
    adjust(ctx, 200);
    ctx.doRentalUndoReturn({ staff_pin: PIN, rental_id: 'RNT-1' });
    const r = rental(ctx);
    t.eq('undoing the return clears the adjustment', [r.adjusted_total, r.adjusted_from, r.adjust_note], ['', '', '']);
    t.ok('  ...so fees accrue again', ctx.computeAccrued_(r, ITEM).owed_now_cents > 200);
  });
  block(() => {
    // Defensive: an active rental carrying a stale ceiling ignores it.
    const ctx = ctxWith({ status: 'active', return_date: '', adjusted_total: 3, adjusted_from: 11 });
    t.ok('an active rental never reads an adjustment', billing(ctx).owed_now_cents > 0 && billing(ctx).adjusted_from_cents === 0);
  });
  block(() => {
    // The date-format trap: a Date in the cell reads as no adjustment, and
    // the read-back refuses rather than replying with the wrong amount.
    const ctx = ctxWith({ adjusted_total: new Date(0) });
    t.eq('a date-formatted adjusted_total reads as no adjustment', billing(ctx).owed_now_cents, 1100);
  });
});
