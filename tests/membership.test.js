// Paid memberships, Phase 1 (added 2026-11-30): tier slots and discounts
// on renting, the free-slot fee (no fee to day 31, $5 per started week
// from day 32), spot holds under the lock so a founding spot cannot be
// sold twice, and the actions the Netlify side calls. Comp accounts are
// deliberately unchanged. Every case runs inside block(), so an
// unexpected throw counts as a failure instead of ending the suite.
const { makeSandbox, suite } = require('./lib/sandbox');

const DAY = 86400000;
const NOW = Date.now();
const iso = (msAgo) => new Date(NOW - msAgo + 60000).toISOString();
const TODAY = '2026-11-30';

const ITEM = { item_id: 'SFD-0100', title: 'Alien', format: 'DVD', in_rotation: 'TRUE', status: 'available',
  collection: 'general', rental_price: '3', replacement_cost: '25' };
const ITEM2 = Object.assign({}, ITEM, { item_id: 'SFD-0101', title: 'Aliens' });
const ITEM3 = Object.assign({}, ITEM, { item_id: 'SFD-0102', title: 'Alien 3' });

const CUST = {
  customer_id: 'CUS-0001', customer_token: 'cus_tok', display_name: 'Rita', email: 'r@x.com',
  status: 'active', payment_status: 'ok', stripe_customer_id: 'cus_stripe', comp: '', rental_limit: 2,
  free_rental_credits: 0, promo_redeemed_date: '', credit_requires_paid_rental: '',
  tier: '', tier_status: '', founding: '', stripe_subscription_id: '', member_since: '',
  paused_until: '', past_due_since: '', return_deadline: '', tier_event_at: '', notes: '',
};
const MATINEE = { tier: 'matinee', tier_status: 'active', founding: 'TRUE', stripe_subscription_id: 'sub_1' };
const DOUBLE  = { tier: 'double_feature', tier_status: 'active', founding: 'TRUE', stripe_subscription_id: 'sub_1' };

// An open rental for CUS-0001. slot: 'free' | 'paid' | '' (non-member).
const rental = (id, item, slot, over) => Object.assign({
  rental_id: id, customer_id: 'CUS-0001', item_id: item, status: 'active', start_date: iso(2 * DAY),
  base_price: slot === 'free' ? 0 : 3, daily_rate: '', base_paid_date: iso(2 * DAY), extra_charged: 0,
  last_charge_date: '', return_date: '', closed_date: '', notes: '', reminders_sent: '',
  tier_at_checkout: slot ? 'matinee' : '', slot_type: slot || '', discount_cents: 0, extended_fee_start: '',
}, over);

function ctxWith(o) {
  o = o || {};
  const ctx = makeSandbox({
    Customers: (o.customers || [Object.assign({}, CUST, o.cust)]).map((c) => Object.assign({}, c)),
    Catalog: [ITEM, ITEM2, ITEM3].map((c) => Object.assign({}, c)),
    // An empty placeholder row still carries every Rentals column, so the
    // header check sees the real schema.
    Rentals: (o.rentals && o.rentals.length ? o.rentals : [rental('', '', '', { customer_id: '', status: '' })])
      .map((r) => Object.assign({}, r)),
    Transactions: [],
    'Membership Holds': (o.holds || []).map((h) => Object.assign({}, h)),
  });
  const settings = Object.assign({ owner_alerts: 'on' }, o.settings);
  if (o.realSettings) {
    // The backend's own getSettingValue, reading a real Settings tab, so a
    // suite can count how many times the tab is read.
    ctx.__store.Settings = Object.keys(settings).map((k) => ({ key: k, value: String(settings[k]) }));
  } else {
    ctx.getSettingValue = (k) => (k in settings ? String(settings[k]) : '');
  }
  ctx.getActiveRentalPromo_ = () => o.promo || null;
  ctx.todayLocal_ = () => o.today || TODAY;
  if (o.noHoldsTab) delete ctx.__store['Membership Holds'];
  return ctx;
}
const cust = (ctx) => ctx.__store.Customers[0];
const start = (ctx, item) => ctx.doRentStart({ token: 'cus_tok', item_id: item || 'SFD-0100' });
const lastRental = (ctx) => ctx.__store.Rentals[ctx.__store.Rentals.length - 1];

module.exports = () => suite('memberships: slots, free-slot fee, spot holds, Stripe actions', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  // --- who is a member, and how many slots ------------------------------
  block(() => {
    const st = (over) => { const c = ctxWith({ cust: over }); return [c.memberState_(cust(c)), c.rentalLimitFor_(cust(c))]; };
    t.eq('a free account keeps its rental_limit column', st({})[1], 2);
    t.eq('  ...and is not a member', st({})[0], null);
    t.eq('Matinee active: 3 slots', st(MATINEE)[1], 3);
    t.eq('Double Feature active: 4 slots', st(DOUBLE)[1], 4);
    t.eq('a tier written with spaces still reads', st({ tier: 'Double Feature', tier_status: 'active' })[1], 4);
    t.eq('paused: no member slots, back to the column', st(Object.assign({}, DOUBLE, { tier_status: 'paused' }))[1], 2);
    t.eq('ended: back to the column', st(Object.assign({}, DOUBLE, { tier_status: 'ended' }))[1], 2);
    t.eq('past_due inside the 3-day grace keeps benefits',
      st(Object.assign({}, DOUBLE, { tier_status: 'past_due', past_due_since: '2026-11-28T15:00:00Z' }))[1], 4);
    t.eq('past_due after the grace loses them',
      st(Object.assign({}, DOUBLE, { tier_status: 'past_due', past_due_since: '2026-11-20T15:00:00Z' }))[1], 2);
    t.eq('comp is untouched even with a tier written on it',
      st(Object.assign({}, DOUBLE, { comp: 'TRUE', rental_limit: 5 })), [null, 5]);
  });

  // --- slot choice and price at rent_start --------------------------------
  block(() => {
    const ctx = ctxWith({ cust: MATINEE });
    const res = start(ctx);
    t.eq('Matinee, nothing out: the free slot, $0', [res.slot_type, res.base_cents, res.discount_cents], ['free', 0, 0]);
    t.eq('  ...not a promo credit', res.free_credit, false);
    const row = lastRental(ctx);
    t.eq('  ...snapshot stamped on the rental', [row.tier_at_checkout, row.slot_type, row.discount_cents, row.base_price],
      ['matinee', 'free', 0, 0]);
  });
  block(() => {
    const ctx = ctxWith({ cust: MATINEE, rentals: [rental('R1', 'SFD-0101', 'free')] });
    const res = start(ctx);
    t.eq('Matinee, free slot in use: a paid slot at $0.50 off ($3 -> $2.50)',
      [res.slot_type, res.base_cents, res.discount_cents], ['paid', 250, 50]);
  });
  block(() => {
    const ctx = ctxWith({ cust: DOUBLE, rentals: [rental('R1', 'SFD-0101', 'free')] });
    t.eq('Double Feature has a second free slot', start(ctx).slot_type, 'free');
  });
  block(() => {
    const ctx = ctxWith({ cust: DOUBLE, rentals: [rental('R1', 'SFD-0101', 'free'), rental('R2', 'SFD-0102', 'free')] });
    const res = start(ctx);
    t.eq('Double Feature, both free slots in use: paid at $1 off ($2.00)', [res.slot_type, res.base_cents], ['paid', 200]);
  });
  block(() => {
    const ctx = ctxWith({ cust: MATINEE, rentals: [rental('R1', 'SFD-0101', 'free', { status: 'return_pending' })] });
    t.eq('a logged return reopens the free slot', start(ctx).slot_type, 'free');
  });
  block(() => {
    const ctx = ctxWith({ cust: MATINEE, rentals: [rental('R1', 'SFD-0101', 'free'), rental('R2', 'SFD-0102', 'paid'),
      rental('R3', 'SFD-0103', 'paid')] });
    t.threw('Matinee with 3 out is at its limit', () => start(ctx), 'Rental limit reached \\(3');
  });
  block(() => {
    const ctx = ctxWith({ rentals: [rental('R1', 'SFD-0101', ''), rental('R2', 'SFD-0102', '')] });
    t.threw('a free account with 2 out is at its limit', () => start(ctx), 'Rental limit reached \\(2');
  });
  block(() => {
    const res = start(ctxWith({}));
    t.eq('a free account rents exactly as before', [res.slot_type, res.base_cents, res.discount_cents], ['none', 300, 0]);
  });
  block(() => {
    const res = start(ctxWith({ cust: Object.assign({}, DOUBLE, { tier_status: 'paused' }) }));
    t.eq('a paused member rents as a free account, full price', [res.slot_type, res.base_cents], ['none', 300]);
  });
  block(() => {
    const res = start(ctxWith({ cust: Object.assign({}, DOUBLE, { comp: 'TRUE' }) }));
    t.eq('comp keeps today\'s rules (no member slot)', [res.slot_type, res.comp], ['none', true]);
  });

  // --- discounts never stack ----------------------------------------------
  const promo = (cents) => ({ title: 'Sale', daily_cents: 0, base_discount_cents: cents });
  block(() => {
    const ctx = ctxWith({ cust: DOUBLE, promo: promo(150),
      rentals: [rental('R1', 'SFD-0101', 'free'), rental('R2', 'SFD-0102', 'free')] });
    const res = start(ctx);
    t.eq('a bigger store promo beats the member discount ($1.50 vs $2.00)', [res.base_cents, res.discount_cents], [150, 0]);
  });
  block(() => {
    const ctx = ctxWith({ cust: MATINEE, promo: promo(10), rentals: [rental('R1', 'SFD-0101', 'free')] });
    const res = start(ctx);
    t.eq('a bigger member discount beats a small promo ($2.50 vs $2.90)', [res.base_cents, res.discount_cents], [250, 50]);
  });
  block(() => {
    // A tie goes to the promo, so discount_cents only ever names a discount
    // that actually set the price.
    const ctx = ctxWith({ cust: DOUBLE, promo: promo(100),
      rentals: [rental('R1', 'SFD-0101', 'free'), rental('R2', 'SFD-0102', 'free')] });
    t.eq('a tie with a store promo records no member discount', start(ctx).discount_cents, 0);
  });
  block(() => {
    const ctx = ctxWith({ cust: MATINEE });
    t.eq('the member price never drops below $1', [ctx.memberPriceCents_(125, 100), ctx.memberPriceCents_(150, 50), ctx.memberPriceCents_(100, 100), ctx.memberPriceCents_(75, 50)],
      [100, 100, 100, 75]);
    t.eq('  ...and a $5 box set is $4 for Double Feature', ctx.memberPriceCents_(500, 100), 400);
  });

  // --- promo credits and free slots ------------------------------------------
  block(() => {
    const ctx = ctxWith({ cust: Object.assign({}, MATINEE, { free_rental_credits: 1 }) });
    const res = start(ctx);
    t.eq('with a credit and a free slot open, the free slot is used, not the credit',
      [res.slot_type, res.free_credit], ['free', false]);
    ctx.doRentConfirm({ rental_id: res.rental_id });
    t.eq('  ...and confirming it leaves the credit alone', cust(ctx).free_rental_credits, 1);
  });
  block(() => {
    const ctx = ctxWith({ cust: Object.assign({}, MATINEE, { free_rental_credits: 1 }),
      rentals: [rental('R1', 'SFD-0101', 'free')] });
    const res = start(ctx);
    t.eq('with the free slot used, the credit covers the paid slot',
      [res.slot_type, res.base_cents, res.discount_cents, res.free_credit], ['paid', 0, 0, true]);
    ctx.doRentConfirm({ rental_id: res.rental_id });
    t.eq('  ...and is spent on confirm', cust(ctx).free_rental_credits, 0);
  });
  block(() => {
    // A rental from before memberships has no slot_type: unchanged behaviour.
    const ctx = ctxWith({ cust: { free_rental_credits: 1 },
      rentals: [rental('R9', 'SFD-0101', '', { status: 'pending', base_price: 0, base_paid_date: '' })] });
    ctx.doRentConfirm({ rental_id: 'R9' });
    t.eq('a legacy $0 rental still spends the credit (unchanged)', cust(ctx).free_rental_credits, 0);
  });

  block(() => {
    const ctx = ctxWith({ cust: MATINEE });
    ctx.__setHeaders('Rentals', ['rental_id', 'customer_id', 'item_id', 'status', 'start_date', 'base_price']);
    t.threw('a member cannot rent while the Rentals snapshot columns are missing',
      () => start(ctx), 'Rentals tab needs these columns.*slot_type');
    const free = ctxWith({});
    free.__setHeaders('Rentals', ['rental_id', 'customer_id', 'item_id', 'status', 'start_date', 'base_price']);
    t.eq('  ...but a free account still can (nothing to snapshot)', start(free).slot_type, 'none');
  });

  // --- the fee date stamped on confirm ---------------------------------------
  block(() => {
    const ctx = ctxWith({ cust: MATINEE });
    const res = start(ctx);
    ctx.doRentConfirm({ rental_id: res.rental_id });
    const want = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(new Date(Date.now() + 31 * DAY));
    t.eq('a free-slot rental records its first possible fee day (day 32)', lastRental(ctx).extended_fee_start, want);
  });

  // --- the free-slot fee ----------------------------------------------------
  block(() => {
    const ctx = ctxWith({});
    const acc = (days, over) => ctx.computeAccrued_(rental('R', 'SFD-0100', 'free',
      Object.assign({ start_date: iso(days * DAY), base_paid_date: iso(days * DAY) }, over)), ITEM);
    t.eq('day 9 on a free slot: nothing (no $2/day)', acc(9).owed_total_cents, 0);
    t.eq('day 31: still nothing (30 days plus the grace day)', acc(31).owed_total_cents, 0);
    t.eq('day 32: one started week, $5', acc(32).owed_total_cents, 500);
    t.eq('day 38: still one week', acc(38).owed_total_cents, 500);
    t.eq('day 39: two weeks, $10', acc(39).owed_total_cents, 1000);
    t.eq('far out: capped at the replacement cost ($25)', acc(200).owed_total_cents, 2500);
    t.eq('reports its fee mode for the app', [acc(32).fee_mode, acc(32).weekly_cents], ['weekly', 500]);
    t.eq('a returned free-slot disc stops accruing at the return',
      acc(60, { status: 'return_pending', return_date: iso(28 * DAY) }).owed_total_cents, 500);
  });
  block(() => {
    const ctx = ctxWith({});
    const paid = ctx.computeAccrued_(rental('R', 'SFD-0100', 'paid',
      { base_price: 2.7, start_date: iso(9 * DAY), base_paid_date: iso(9 * DAY) }), ITEM);
    t.eq('a paid-slot rental keeps the normal rules on its discounted base ($2.70 + $1)', paid.owed_total_cents, 370);
    t.eq('  ...the discount never touches the day rate', paid.daily_cents, 100);
  });
  block(() => {
    const ctx = ctxWith({ settings: { member_keep_days: 14, extended_fee_cents_per_week: 300 } });
    const acc = ctx.computeAccrued_(rental('R', 'SFD-0100', 'free', { start_date: iso(16 * DAY) }), ITEM);
    t.eq('keep days and weekly fee come from Settings', acc.owed_total_cents, 300);
  });

  // --- the sweep and reminders -------------------------------------------------
  block(() => {
    const ctx = ctxWith({ cust: MATINEE, rentals: [
      rental('RF', 'SFD-0100', 'free', { start_date: iso(32 * DAY), base_paid_date: iso(32 * DAY) }),
      rental('RE', 'SFD-0101', 'free', { start_date: iso(20 * DAY), base_paid_date: iso(20 * DAY) }),
    ] });
    const rows = ctx.getRentalBilling().rentals;
    const by = (id) => rows.find((r) => r.rental_id === id);
    t.eq('the daily sweep picks up a day-32 free-slot rental', [by('RF').due_for_sweep, by('RF').owed_now_cents], [true, 500]);
    t.eq('  ...but never a day-20 one', by('RE').due_for_sweep, false);
    t.eq('the staff terminal sees the slot', [by('RF').slot_type, by('RF').tier_at_checkout], ['free', 'matinee']);
  });
  block(() => {
    const day7 = (slot) => rental('R7', 'SFD-0100', slot, { start_date: iso(6.5 * DAY), base_paid_date: iso(6.5 * DAY) });
    const free = ctxWith({ cust: MATINEE, rentals: [day7('free')] });
    free.getSettingValue = (k) => (k === 'reminder_emails' ? '' : '');
    free.sendRentalReminders();
    t.eq('no "due back today" email for a free-slot rental', free.__log.mails.length, 0);
    const paid = ctxWith({ rentals: [day7('')] });
    paid.sendRentalReminders();
    t.eq('  ...a normal rental still gets it', paid.__log.mails.length, 1);
  });

  // --- the trusted upgrade is retired -------------------------------------------
  block(() => {
    const done = (id) => rental(id, 'SFD-0101', '', { status: 'closed', start_date: iso(5 * DAY), return_date: iso(3 * DAY) });
    const ctx = ctxWith({ rentals: [done('A'), done('B'), done('C'), done('D')],
      settings: { trusted_on_time_threshold: 3, trusted_rental_limit: 3 } });
    ctx.maybeUpgradeToTrusted_('CUS-0001');
    t.eq('on-time returns no longer raise the limit', cust(ctx).rental_limit, 2);
  });

  // --- what the rent app and staff app read ---------------------------------------
  block(() => {
    const ctx = ctxWith({ cust: Object.assign({}, MATINEE, { member_since: '2026-11-02T15:00:00Z' }),
      rentals: [rental('R1', 'SFD-0101', 'free')] });
    const c = ctx.getCustomer('cus_tok').customer;
    t.eq('the account payload carries the membership', [c.membership.tier, c.membership.benefits, c.membership.slots,
      c.membership.free_slots, c.membership.free_slots_used, c.membership.discount_cents, c.membership.founding],
      ['matinee', true, 3, 1, 1, 50, true]);
    t.eq('  ...and the limit the app shows is the tier\'s', c.rental_limit, 3);
    t.eq('  ...and each rental says how its fee works', [c.rentals[0].slot_type, c.rentals[0].fee_mode], ['free', 'weekly']);
    t.eq('a free account says so plainly', ctxWith({}).getCustomer('cus_tok').customer.membership, { tier: 'none' });
    const staff = ctx.getAllCustomers().customers[0];
    t.eq('the staff list carries the tier badge data', [staff.tier, staff.tier_status, staff.founding, staff.slots],
      ['matinee', 'active', true, 3]);
  });

  // --- spot holds -----------------------------------------------------------------
  const member = (n, over) => Object.assign({}, CUST, { customer_id: 'CUS-1' + String(n).padStart(3, '0'),
    customer_token: 'cus_m' + n, tier: 'matinee', tier_status: 'active', founding: 'TRUE',
    stripe_subscription_id: 'sub_m' + n }, over);
  const holdCtx = (others, o) => ctxWith(Object.assign({ customers: [Object.assign({}, CUST)].concat(others || []) }, o));
  const hold = (ctx, tier) => ctx.doMembershipHold({ token: 'cus_tok', tier: tier || 'matinee' });
  block(() => {
    const ctx = holdCtx([]);
    const res = hold(ctx);
    t.ok('a hold is granted with an id and the founding price key',
      res.ok && /^MH-/.test(res.hold_id) && res.price_key === 'matinee_founding' && res.phase === 'founding');
    t.eq('  ...written under the script lock', ctx.__log.appendsWhileUnlocked, 0);
    t.eq('a double tap reuses the same hold', hold(ctx).hold_id, res.hold_id);
    t.eq('  ...and takes no second spot', ctx.__store['Membership Holds'].length, 1);
  });
  block(() => {
    t.eq('from 2027-01-01 it is the standard price', hold(holdCtx([], { today: '2027-01-01' })).price_key, 'matinee_standard');
    t.eq('Double Feature tiers resolve', hold(holdCtx([]), 'Double Feature').price_key, 'double_feature_founding');
  });
  block(() => {
    const ten = []; for (let i = 0; i < 10; i++) ten.push(member(i, { tier_status: ['active', 'paused', 'past_due'][i % 3] }));
    const res = hold(holdCtx(ten));
    t.eq('10 founding Matinee members (active, paused, past_due) fill it', [res.ok, res.code], [false, 'tier_full']);
  });
  block(() => {
    const nine = []; for (let i = 0; i < 9; i++) nine.push(member(i));
    t.eq('9 members leave one spot', hold(holdCtx(nine)).ok, true);
    const ended = nine.concat([member(9, { tier_status: 'ended' })]);
    t.eq('an ended member does not hold a spot', hold(holdCtx(ended)).ok, true);
    const std = nine.concat([member(9, { founding: 'FALSE' })]);
    t.eq('a standard-price member does not count toward the founding cap', hold(holdCtx(std)).ok, true);
    const comp = nine.concat([member(9, { comp: 'TRUE' })]);
    t.eq('comp never counts toward a cap', hold(holdCtx(comp)).ok, true);
  });
  block(() => {
    const nine = []; for (let i = 0; i < 9; i++) nine.push(member(i));
    const live = { hold_id: 'MH-x', tier: 'matinee', phase: 'founding', customer_id: 'CUS-0999',
      created_at: iso(0), expires_at: new Date(Date.now() + 10 * 60000).toISOString(), status: 'held' };
    t.eq('someone else\'s live hold takes the last spot', hold(holdCtx(nine, { holds: [live] })).code, 'tier_full');
    const expired = Object.assign({}, live, { expires_at: new Date(Date.now() - 60000).toISOString() });
    t.eq('an expired hold frees it again', hold(holdCtx(nine, { holds: [expired] })).ok, true);
  });
  block(() => {
    t.eq('an existing member is told so', hold(holdCtx([], { customers: [Object.assign({}, CUST, MATINEE)] })).code, 'already_member');
    t.threw('comp cannot join', () => hold(holdCtx([], { customers: [Object.assign({}, CUST, { comp: 'TRUE' })] })), 'Staff accounts');
    t.threw('a paused or flagged account cannot join', () => hold(holdCtx([], { customers: [Object.assign({}, CUST, { status: 'paused' })] })), 'inactive');
    t.threw('an unknown tier is refused', () => hold(holdCtx([]), 'premiere'), 'Unknown membership tier');
    const noCol = Object.assign({}, CUST); delete noCol.founding;
    t.threw('a missing Customers column refuses by name, before any money moves',
      () => hold(holdCtx([], { customers: [noCol] })), 'founding');
    t.threw('a missing holds tab refuses by name', () => hold(holdCtx([], { noHoldsTab: true })), 'Membership Holds');
  });

  // --- activation (the paid webhook) ----------------------------------------------
  const activate = (ctx, holdId, sub) => ctx.doMembershipActivate({ hold_id: holdId, stripe_subscription_id: sub || 'sub_new',
    stripe_customer_id: 'cus_stripe', event_created: 1764500000 });
  block(() => {
    const ctx = holdCtx([]);
    const h = hold(ctx);
    const res = activate(ctx, h.hold_id);
    const c = cust(ctx);
    t.eq('activation makes a founding Matinee member', [res.ok, c.tier, c.tier_status, c.founding, c.stripe_subscription_id],
      [true, 'matinee', 'active', 'TRUE', 'sub_new']);
    t.ok('  ...with a member_since date', !!c.member_since);
    t.eq('  ...and uses up the hold', ctx.__store['Membership Holds'][0].status, 'used');
    t.ok('  ...audited', ctx.__log.txns.some((r) => /^MJ-/.test(r[0]) && r[4] === 'membership_joined'));
    t.ok('  ...and the owner hears about it', ctx.__log.mails.some((m) => /new member/.test(m.subject)));
    const again = activate(ctx, h.hold_id);
    t.eq('a redelivered webhook changes nothing', again.already, true);
    t.eq('  ...and names the recorded subscription', again.stripe_subscription_id, 'sub_new');
    const second = activate(ctx, h.hold_id, 'sub_other');
    t.eq('a second tab\'s payment on the same hold gets the first subscription back',
      [second.already, second.stripe_subscription_id], [true, 'sub_new']);
    t.eq('  ...and the member keeps the first', cust(ctx).stripe_subscription_id, 'sub_new');
    t.eq('  ...and writes no second audit row', ctx.__log.txns.filter((r) => r[4] === 'membership_joined').length, 1);
  });
  block(() => {
    // Two tabs that ended up on different holds (the first had expired).
    const ctx = holdCtx([]);
    const h1 = hold(ctx);
    activate(ctx, h1.hold_id, 'sub_a');
    ctx.__store['Membership Holds'].push({ hold_id: 'MH-two', tier: 'matinee', phase: 'founding', customer_id: 'CUS-0001',
      created_at: iso(0), expires_at: new Date(Date.now() + 10 * 60000).toISOString(), status: 'held', stripe_subscription_id: '' });
    const res = activate(ctx, 'MH-two', 'sub_b');
    t.eq('a member paying on a second hold is not overwritten', [res.already, res.stripe_subscription_id, cust(ctx).stripe_subscription_id],
      [true, 'sub_a', 'sub_a']);
    t.eq('  ...and that hold is marked duplicate', ctx.__store['Membership Holds'][1].status, 'duplicate');
  });
  block(() => {
    const ctx = holdCtx([], { customers: [Object.assign({}, CUST, { stripe_customer_id: 'cus_sheet' })] });
    activate(ctx, hold(ctx).hold_id);
    t.eq('a different Stripe customer never replaces the sheet\'s', cust(ctx).stripe_customer_id, 'cus_sheet');
    t.ok('  ...and the owner is alerted', ctx.__log.mails.some((m) => /different Stripe customer/.test(m.subject)));
    const same = holdCtx([], { customers: [Object.assign({}, CUST, { stripe_customer_id: 'cus_stripe' })] });
    activate(same, hold(same).hold_id);
    t.ok('the matching customer sends no such alert', !same.__log.mails.some((m) => /different Stripe customer/.test(m.subject)));
    const blank = holdCtx([]);
    activate(blank, hold(blank).hold_id);
    t.eq('a blank one is filled in', cust(blank).stripe_customer_id, 'cus_stripe');
  });
  block(() => {
    const ctx = holdCtx([], { today: '2027-01-02' });
    activate(ctx, hold(ctx).hold_id);
    t.eq('a standard-phase join is not founding', cust(ctx).founding, 'FALSE');
  });
  block(() => {
    const exp = { hold_id: 'MH-old', tier: 'matinee', phase: 'founding', customer_id: 'CUS-0001',
      created_at: iso(DAY), expires_at: new Date(Date.now() - 60000).toISOString(), status: 'held' };
    const ok = holdCtx([], { holds: [exp] });
    t.eq('a payment after its hold expired still goes through if a spot is free', activate(ok, 'MH-old').ok, true);
    const ten = []; for (let i = 0; i < 10; i++) ten.push(member(i));
    const full = holdCtx(ten, { holds: [exp] });
    const res = activate(full, 'MH-old');
    t.eq('  ...but not if the tier filled meanwhile (refund and cancel)', [res.ok, res.code], [false, 'tier_full']);
    t.eq('  ...and the customer is left untouched', cust(full).tier, '');
    t.eq('  ...and the hold is marked rejected', full.__store['Membership Holds'][0].status, 'rejected');
  });

  // --- status updates (the other webhooks) ------------------------------------------
  const upd = (ctx, status, over) => ctx.doMembershipUpdate(Object.assign({ stripe_subscription_id: 'sub_1', tier_status: status }, over));
  block(() => {
    const ctx = ctxWith({ cust: MATINEE });
    upd(ctx, 'past_due', { event_created: 100 });
    t.ok('past_due records when it started', !!cust(ctx).past_due_since);
    // Backdate it, so a restart would be visible.
    cust(ctx).past_due_since = '2026-11-28T15:00:00Z';
    upd(ctx, 'past_due', { event_created: 101 });
    t.eq('  ...and a repeat does not restart the grace', cust(ctx).past_due_since, '2026-11-28T15:00:00Z');
    upd(ctx, 'active', { event_created: 102 });
    t.eq('paying again clears it', [cust(ctx).tier_status, cust(ctx).past_due_since], ['active', '']);
    upd(ctx, 'paused', { paused_until: '2027-02-01', event_created: 103 });
    t.eq('a pause records its end', [cust(ctx).tier_status, cust(ctx).paused_until], ['paused', '2027-02-01']);
    // Stripe's pause has no resume date in its API, so the event can arrive without one.
    const noDate = ctxWith({ cust: MATINEE });
    const res0 = upd(noDate, 'paused', { event_created: 200 });
    t.eq('a pause with no paused_until is still recorded, date left blank', [res0.ok, cust(noDate).tier_status, cust(noDate).paused_until], [true, 'paused', '']);
    t.eq('  ...and the member keeps their spot but loses benefits', [noDate.memberState_(cust(noDate)).benefits, noDate.rentalLimitFor_(cust(noDate))], [false, 2]);
    const res = upd(ctx, 'active', { event_created: 50 });
    t.eq('an older event arriving late is ignored', [res.ignored, cust(ctx).tier_status], ['stale_event', 'paused']);
  });
  block(() => {
    const ctx = ctxWith({ cust: MATINEE });
    const res = upd(ctx, 'ended');
    t.eq('ending starts the 7-day return window', [cust(ctx).tier_status, res.return_deadline], ['ended', '2026-12-07']);
    const kept = ctxWith({ cust: Object.assign({}, MATINEE, { return_deadline: '2026-12-20' }) });
    upd(kept, 'ended');
    t.eq('  ...without overwriting a staff extension', kept.__store.Customers[0].return_deadline, '2026-12-20');
  });
  block(() => {
    const ctx = ctxWith({ cust: MATINEE });
    t.threw('an unknown status is refused', () => upd(ctx, 'cancelled'), 'Unknown tier_status');
    const unk = upd(ctx, 'active', { stripe_subscription_id: 'sub_zzz' });
    t.eq('an unknown subscription answers ok:false so Netlify retries', [unk.ok, unk.code], [false, 'unknown_subscription']);
    t.eq('  ...and changes nothing', cust(ctx).tier_status, 'active');
    const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
    const before = ctx.__log.mails.length;
    const viaPost = post({ action: 'membership_update', server_key: ctx.SERVER_KEY, stripe_subscription_id: 'sub_zzz', tier_status: 'active' });
    t.eq('  ...through doPost too', [viaPost.ok, viaPost.code], [false, 'unknown_subscription']);
    t.eq('  ...without an ops alert on every retry', ctx.__log.mails.length, before);
  });

  // --- 2026-12-01: hold length, extension, price check, tax switch -----------------
  block(() => {
    const ctx = holdCtx([]);
    // Real sheet reads hand back fresh objects, not the stored rows, so a
    // reply built from the read row would carry the old end time.
    const read = ctx.sheetToObjects;
    ctx.sheetToObjects = (tab) => read(tab).map((r) => Object.assign({}, r));
    const t0 = Date.now();
    const h = hold(ctx);
    const mins = (new Date(h.expires_at).getTime() - t0) / 60000;
    t.ok('a hold lasts 45 minutes (Stripe needs 30+, plus webhook delay)', mins > 44.9 && mins < 45.1);
    t.eq('  ...and carries the price for Netlify to check', h.amount_cents, 800);
    t.eq('  ...and who it is for, so Netlify needs no second lookup',
      [h.customer_id, h.stripe_customer_id, h.email, h.display_name], ['CUS-0001', 'cus_stripe', 'r@x.com', 'Rita']);
    const again0 = hold(ctx);
    t.eq('  ...on a repeat tap too', [again0.customer_id, again0.stripe_customer_id], ['CUS-0001', 'cus_stripe']);
    t.eq('  ...and sales tax by default (added on top, like rentals)', h.tax_pct, 6.625);
    // Pretend the hold was taken 20 minutes ago.
    const row = ctx.__store['Membership Holds'][0];
    row.expires_at = new Date(Date.now() + 25 * 60000).toISOString();
    const again = hold(ctx);
    t.eq('a repeat tap reuses the same hold', again.hold_id, h.hold_id);
    const left = (new Date(again.expires_at).getTime() - Date.now()) / 60000;
    t.ok('  ...and pushes its end out to now + 45', left > 44.9 && left < 45.1);
    t.eq('  ...in the sheet as well', row.expires_at, again.expires_at);
    t.eq('  ...without a second row', ctx.__store['Membership Holds'].length, 1);
  });
  block(() => {
    const h = hold(holdCtx([], { customers: [Object.assign({}, CUST, { stripe_customer_id: '' })] }));
    t.eq('a customer who has never paid gets a blank stripe_customer_id, not an error', [h.ok, h.stripe_customer_id], [true, '']);
  });
  block(() => {
    t.eq('double feature founding price', hold(holdCtx([]), 'double_feature').amount_cents, 1400);
    t.eq('matinee standard price', hold(holdCtx([], { today: '2027-01-02' })).amount_cents, 900);
    t.eq('double feature standard price', hold(holdCtx([], { today: '2027-01-02' }), 'double_feature').amount_cents, 1600);
    const off = hold(holdCtx([], { settings: { membership_tax: 'off' } }));
    t.eq('membership_tax = off sends no tax_pct', 'tax_pct' in off, false);
    const rate = hold(holdCtx([], { settings: { sales_tax_rate: '7' } }));
    t.eq('  ...and the rate follows sales_tax_rate', rate.tax_pct, 7);
    const priced = hold(holdCtx([], { settings: { price_matinee_founding_cents: '850' } }));
    t.eq('the price comes from Settings when set', priced.amount_cents, 850);
  });

  // --- Admit One (key supporting_cast): $4, Matinee's slots and discount, no free rental -----
  const SUPPORT = { tier: 'supporting_cast', tier_status: 'active', founding: 'FALSE', stripe_subscription_id: 'sub_1' };
  block(() => {
    const ctx = ctxWith({ cust: SUPPORT });
    t.eq('Admit One (supporting_cast): 3 slots', ctx.rentalLimitFor_(cust(ctx)), 3);
    const res = start(ctx);
    t.eq('  ...never a free slot, even with nothing out: $0.50 off ($3 -> $2.50)',
      [res.slot_type, res.base_cents, res.discount_cents], ['paid', 250, 50]);
    t.eq('  ...and the rental is stamped with the tier', lastRental(ctx).tier_at_checkout, 'supporting_cast');
    t.eq('a tier written as words still reads', ctxWith({ cust: Object.assign({}, SUPPORT, { tier: 'Supporting Cast' }) }).rentalLimitFor_(
      { tier: 'Supporting Cast', tier_status: 'active' }), 3);
    t.eq('  ...and so does its display name, Admit One', ctx.normTier_('Admit One'), 'supporting_cast');
    t.eq('  ...but an unknown word is still no tier', ctx.normTier_('Admit Two'), '');
  });
  block(() => {
    const ctx = ctxWith({ cust: SUPPORT, rentals: [] , settings: {} });
    ctx.__store.Customers[0].free_rental_credits = 1;
    const res = start(ctx);
    t.eq('an Admit One member\'s promo credit still works (no free slot to protect)', res.base_cents, 0);
  });
  block(() => {
    const many = []; for (let i = 0; i < 200; i++) many.push(member(i, { tier: 'supporting_cast', founding: 'FALSE' }));
    const ctx = holdCtx(many);
    const h = hold(ctx, 'supporting_cast');
    t.eq('uncapped: 200 members and it is still open', h.ok, true);
    t.eq('  ...one Stripe price whatever the date', [h.price_key, h.amount_cents], ['supporting_cast', 400]);
    t.eq('  ...after the founding date too', hold(holdCtx([], { today: '2027-01-02' }), 'supporting_cast').price_key, 'supporting_cast');
    t.eq('  ...availability says open', ctx.getMembershipAvailability().supporting_cast, 'open');
    const capped = holdCtx([member(1, { tier: 'supporting_cast', founding: 'FALSE' })], { settings: { cap_supporting: '1' } });
    t.eq('  ...unless a cap_supporting row is added to Settings', hold(capped, 'supporting_cast').code, 'tier_full');
  });
  block(() => {
    const ctx = holdCtx([]);
    const res = activate(ctx, hold(ctx, 'supporting_cast').hold_id);
    t.eq('joining in December is never a founding membership', [res.founding, cust(ctx).founding, cust(ctx).tier], [false, 'FALSE', 'supporting_cast']);
    t.ok('  ...and the owner alert does not say founding', !ctx.__log.mails.some((m) => /founding/.test(m.body || m.text || '')));
  });

  // --- speed: membership_hold timed out Netlify at 10s (2026-12-01) ----------
  block(() => {
    const ctx = holdCtx([], { realSettings: true, settings: { price_matinee_founding_cents: '850', sales_tax_rate: '7' } });
    const h = hold(ctx);
    t.eq('membership_hold reads Settings once, not once per key', ctx.__log.reads.Settings, 1);
    t.eq('  ...and still honours the values it read', [h.amount_cents, h.tax_pct], [850, 7]);
    t.eq('  ...reads Customers once', ctx.__log.reads.Customers, 1);
    t.eq('  ...and reads it inside the lock, where the spot count must happen', ctx.__log.readsWhileUnlocked.Customers || 0, 0);
  });
  block(() => {
    const ctx = holdCtx([], { realSettings: true, settings: { owner_alerts: 'on' } });
    t.eq('a missing key still reads as null', ctx.getSettingValue('no_such_key'), null);
    ctx.__store.Settings.push({ key: 'owner_alerts', value: 'off' });
    t.eq('  ...and the first row wins for a duplicated key, as before', ctx.getSettingValue('owner_alerts'), 'on');
    ctx.__store.Settings[0].value = 'changed';
    t.eq('  ...within one request the cached value is reused', ctx.getSettingValue('owner_alerts'), 'on');
    try { ctx.setSettingValue_('last_sweep_at', 'x'); } catch (e) { /* the sandbox sheet has no setValue; only the cache matters here */ }
    t.eq('  ...but a Settings write clears the cache', ctx.settingsCache_, null);
    t.eq('  ...so the next read sees the sheet as it is now', ctx.getSettingValue('owner_alerts'), 'changed');
  });

  // --- lookup (portal and the pause check) -------------------------------------------
  block(() => {
    const ctx = ctxWith({ cust: MATINEE, rentals: [rental('R1', 'SFD-0101', 'free'),
      rental('R2', 'SFD-0102', 'paid', { status: 'return_pending' }), rental('R3', 'SFD-0100', 'paid', { status: 'paid_off' })] });
    const res = ctx.doMembershipLookup({ token: 'cus_tok' });
    t.eq('discs out counts active and the return bin, not kept discs', res.discs_out, 2);
    t.eq('  ...so pausing is not allowed yet', res.can_pause, false);
    const clear = ctxWith({ cust: MATINEE, rentals: [rental('R3', 'SFD-0100', 'paid', { status: 'paid_off' })] });
    t.eq('a kept disc alone does not block a pause', clear.doMembershipLookup({ token: 'cus_tok' }).can_pause, true);
  });

  // --- public availability -------------------------------------------------------------
  block(() => {
    const four = []; for (let i = 0; i < 5; i++) four.push(member(i, { tier: 'double_feature' }));
    const ctx = holdCtx(four);
    const res = ctx.getMembershipAvailability();
    t.eq('open/closed per tier, never counts', [res.ok, res.phase, res.matinee, res.double_feature], [true, 'founding', 'open', 'closed']);
    t.ok('  ...no seat counts anywhere in the reply', !/taken|seats|remaining|"count"|cap_/.test(JSON.stringify(res)));
    t.eq('  ...with what each tier includes, from Settings', res.tiers,
      { supporting_cast: { price_cents: 400, slots: 3, free_slots: 0, discount_cents: 50, founding_price: false, vault: false },
        matinee: { price_cents: 800, slots: 3, free_slots: 1, discount_cents: 50, founding_price: true, vault: true },
        double_feature: { price_cents: 1400, slots: 4, free_slots: 2, discount_cents: 100, founding_price: true, vault: true } });
    t.eq('  ...and the free-slot terms', [res.keep_days, res.weekly_cents], [30, 500]);
    const std = holdCtx([], { today: '2027-01-02' }).getMembershipAvailability();
    ctx.__store.Customers.splice(1, 5);
    t.eq('  ...served from the short cache', ctx.getMembershipAvailability().double_feature, 'closed');
    t.eq('  ...at standard prices after the founding date', [std.tiers.matinee.price_cents, std.tiers.double_feature.price_cents], [900, 1600]);
  });
  block(() => {
    const m = ctxWith({ cust: MATINEE }).getCustomer('cus_tok').customer.membership;
    t.eq('the account payload carries the free-slot terms', [m.keep_days, m.weekly_cents], [30, 500]);
  });

  // --- the gates ---------------------------------------------------------------------------
  block(() => {
    const ctx = holdCtx([]);
    const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
    ['membership_hold', 'membership_activate', 'membership_update', 'membership_lookup'].forEach((a) => {
      t.eq(a + ' needs the server key', post({ action: a, token: 'cus_tok', tier: 'matinee', api_key: ctx.API_KEY }).error, 'unauthorized');
    });
    t.eq('  ...and works with it', post({ action: 'membership_hold', token: 'cus_tok', tier: 'matinee', server_key: ctx.SERVER_KEY }).ok, true);
    const got = JSON.parse(ctx.doGet({ parameter: { action: 'membership_availability' } }).getContent());
    t.eq('availability is public, like the catalog feed', got.ok, true);
  });
});
