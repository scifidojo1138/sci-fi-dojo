// The membership 7-day return clock (added 2026-12-01). When a membership
// ends, or a failed payment's 3-day grace runs out, a member has 7 days to
// return FREE rentals still out (decision 2026-12-01: free rentals only;
// paid rentals keep their $1/day terms). After the deadline day, each is
// owed its maximum charge less what has been paid; the ordinary sweep
// collects it and the existing paid_off path closes it. Every case is
// about money, so each runs inside block(): an unexpected throw counts as
// a failure instead of ending the suite.
const { makeSandbox, suite } = require('./lib/sandbox');

const PIN = '4321';
const DAY = 86400000;
const NOW = Date.now();
const iso = (msAgo) => new Date(NOW - msAgo + 60000).toISOString();
const shopDay = (offsetDays) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(NOW + offsetDays * DAY));
const TODAY = shopDay(0);

const ITEM = { item_id: 'SFD-0100', title: 'Solaris', format: 'DVD', in_rotation: 'TRUE', status: 'checked_out',
  collection: 'general', rental_price: '3', replacement_cost: '25' };
const CUST = {
  customer_id: 'CUS-0001', customer_token: 'cus_tok', display_name: 'Rita', email: 'r@x.com',
  status: 'active', payment_status: 'ok', stripe_customer_id: 'cus_stripe', comp: '', rental_limit: 2,
  tier: 'matinee', tier_status: 'ended', founding: 'TRUE', stripe_subscription_id: 'sub_1', member_since: '',
  paused_until: '', past_due_since: '', return_deadline: '', tier_event_at: '', notes: '',
};
// A free-slot rental out 10 days: inside its 30 days, so nothing owed yet.
const FREE = {
  rental_id: 'RNT-1', customer_id: 'CUS-0001', item_id: 'SFD-0100', status: 'active',
  start_date: iso(10 * DAY), base_price: 0, daily_rate: '', base_paid_date: iso(10 * DAY),
  extra_charged: 0, last_charge_date: '', return_date: '', closed_date: '', notes: '', reminders_sent: '',
  tier_at_checkout: 'matinee', slot_type: 'free', discount_cents: 0, extended_fee_start: '',
  hold_from: '', hold_until: '', hold_note: '', hold_paused_ms: '',
};
// A paid member rental out 3 days: $2.50 paid, inside its 7 days.
const PAID = Object.assign({}, FREE, { rental_id: 'RNT-2', start_date: iso(3 * DAY), base_price: 2.5,
  base_paid_date: iso(3 * DAY), slot_type: 'paid', discount_cents: 50 });

function ctxWith(o) {
  o = o || {};
  const ctx = makeSandbox({
    Rentals: (o.rentals || [FREE]).map((r) => Object.assign({}, r)),
    Catalog: [Object.assign({}, ITEM)],
    Customers: [Object.assign({}, CUST, o.cust)],
    Transactions: [],
  });
  ctx.getSettingValue = (k) => (k === 'staff_pin' ? PIN : '');
  ctx.todayLocal_ = () => o.today || TODAY;
  return ctx;
}
const cust = (ctx) => ctx.__store.Customers[0];
const rentalRow = (ctx, i) => ctx.__store.Rentals[i || 0];
const accrue = (ctx, i) => ctx.computeAccrued_(rentalRow(ctx, i), ITEM, cust(ctx));
const billing = (ctx, i) => ctx.getRentalBilling().rentals[i || 0];

module.exports = () => suite('memberships: the 7-day return clock', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  // --- when the clock runs ---------------------------------------------
  block(() => {
    const d = (over) => { const c = ctxWith({ cust: over }); return c.memberReturnDeadline_(cust(c)); };
    t.eq('an active member has no deadline', d({ tier_status: 'active', return_deadline: shopDay(-1) }), '');
    t.eq('an ended member with a stamped deadline has it', d({ return_deadline: shopDay(3) }), shopDay(3));
    t.eq('a paused member (self-pause) has none', d({ tier_status: 'paused' }), '');
    t.eq('  ...unless staff set one (the 60-day long-out clause)', d({ tier_status: 'paused', return_deadline: shopDay(5) }), shopDay(5));
    t.eq('past_due inside its 3-day grace: no clock yet', d({ tier_status: 'past_due', past_due_since: iso(2 * DAY) }), '');
    t.eq('past_due past its grace: 7 days from the end of the grace',
      d({ tier_status: 'past_due', past_due_since: iso(4 * DAY) }), shopDay(-4 + 3 + 7));
    t.eq('  ...a staff extension wins over the computed date',
      d({ tier_status: 'past_due', past_due_since: iso(4 * DAY), return_deadline: shopDay(20) }), shopDay(20));
    t.eq('a free account has none', d({ tier: '', tier_status: '', return_deadline: shopDay(-5) }), '');
    t.eq('a comp account has none', d({ comp: 'TRUE', return_deadline: shopDay(-5) }), '');
  });

  // --- the charge ------------------------------------------------------
  block(() => {
    const before = ctxWith({ cust: { return_deadline: TODAY } });
    t.eq('on the deadline day itself, nothing extra is owed', accrue(before).owed_now_cents, 0);
    t.eq('  ...and it is not swept', billing(before).due_for_sweep, false);
    t.eq('  ...the staff terminal sees the deadline', billing(before).return_deadline, TODAY);

    const after = ctxWith({ cust: { return_deadline: shopDay(-1) } });
    t.eq('the day after: the whole maximum charge is owed', accrue(after).owed_total_cents, 2500);
    t.eq('  ...less what was paid ($0 on a free rental)', accrue(after).owed_now_cents, 2500);
    t.eq('  ...flagged', accrue(after).return_window_passed, true);
    t.eq('  ...and the sweep picks it up', billing(after).due_for_sweep, true);
    t.eq('  ...and the charge lookup agrees', after.doRentChargeLookup({ rental_id: 'RNT-1' }).owed_now_cents, 2500);
  });
  block(() => {
    // A free rental that had already been charged a week of the weekly fee.
    const ctx = ctxWith({ cust: { return_deadline: shopDay(-1) },
      rentals: [Object.assign({}, FREE, { start_date: iso(33 * DAY), extra_charged: 5 })] });
    t.eq('anything already paid comes off the maximum charge', accrue(ctx).owed_now_cents, 2000);
    // Under $10 owed and charged recently: only the window makes it due.
    const small = ctxWith({ cust: { return_deadline: shopDay(-1) },
      rentals: [Object.assign({}, FREE, { start_date: iso(33 * DAY), extra_charged: 18, last_charge_date: iso(1 * DAY) })] });
    t.ok('  ...and a small remainder is still swept the next morning', billing(small).owed_now_cents === 700 && billing(small).due_for_sweep === true);
  });
  block(() => {
    const ctx = ctxWith({ cust: { return_deadline: shopDay(-1) }, rentals: [FREE, PAID] });
    t.eq('a paid rental keeps its own terms (free rentals only)', accrue(ctx, 1).owed_now_cents, 0);
    t.eq('  ...and is not flagged', accrue(ctx, 1).return_window_passed, false);
    t.eq('  ...and not swept', billing(ctx, 1).due_for_sweep, false);
    t.eq('  ...and shows no deadline', billing(ctx, 1).return_deadline, '');
  });
  block(() => {
    const ctx = ctxWith({ cust: { return_deadline: shopDay(-1) },
      rentals: [Object.assign({}, FREE, { status: 'return_pending', return_date: iso(2 * DAY) })] });
    t.eq('a logged return is never charged this way', accrue(ctx).owed_now_cents, 0);
    const late = ctxWith({ cust: { return_deadline: shopDay(-3) },
      rentals: [Object.assign({}, FREE, { status: 'return_pending', return_date: iso(1 * DAY) })] });
    t.eq('  ...even one logged after the deadline', accrue(late).owed_now_cents, 0);
  });
  block(() => {
    const ctx = ctxWith({ cust: { return_deadline: shopDay(-1) },
      rentals: [Object.assign({}, FREE, { hold_from: iso(1 * DAY), hold_until: shopDay(3) })] });
    t.eq('a staff fee hold in force postpones it', accrue(ctx).owed_now_cents, 0);
    t.eq('  ...and the sweep leaves it alone', billing(ctx).due_for_sweep, false);
  });
  block(() => {
    const ctx = ctxWith({ cust: { tier_status: 'active', return_deadline: '' } });
    t.eq('an active member\'s free rental owes nothing', accrue(ctx).owed_now_cents, 0);
    t.eq('computeAccrued_ without a customer keeps the ordinary terms',
      ctxWith({ cust: { return_deadline: shopDay(-1) } }).computeAccrued_(FREE, ITEM).owed_now_cents, 0);
  });

  // --- collecting it reuses the kept-disc path --------------------------
  block(() => {
    const ctx = ctxWith({ cust: { return_deadline: shopDay(-1) } });
    const owed = ctx.doRentChargeLookup({ rental_id: 'RNT-1' }).owed_now_cents;
    const res = ctx.doRentChargeRecorded({ rental_id: 'RNT-1', amount_cents: owed });
    t.eq('the sweep\'s charge closes it as kept (paid_off)', [res.closed, rentalRow(ctx).status], [true, 'paid_off']);
    t.eq('  ...pulls the disc from rotation', [ctx.__store.Catalog[0].status, String(ctx.__store.Catalog[0].in_rotation)], ['sold', 'FALSE']);
    t.eq('  ...and pauses the account', cust(ctx).status, 'paused');
  });

  // --- the customer payload ---------------------------------------------
  block(() => {
    const ctx = ctxWith({ cust: { return_deadline: shopDay(4) } });
    const p = ctx.getCustomer('cus_tok');
    t.eq('the app is told the return deadline', p.customer.membership.return_deadline, shopDay(4));
    const act = ctxWith({ cust: { tier_status: 'active' } }).getCustomer('cus_tok');
    t.eq('  ...and an active member has none', act.customer.membership.return_deadline, '');
    const past = ctxWith({ cust: { return_deadline: shopDay(-1) } }).getCustomer('cus_tok');
    const open = past.customer.rentals || [];
    const r = open.find((x) => x.rental_id === 'RNT-1');
    t.ok('  ...and an open rental past it shows the maximum charge owed', !!r && r.owed_now === 2500 && r.return_window_passed === true);
  });

  // --- membership_update stamps and clears it ---------------------------
  block(() => {
    const upd = (over, payload) => {
      const c = ctxWith({ cust: over });
      const res = c.doMembershipUpdate(Object.assign({ stripe_subscription_id: 'sub_1' }, payload));
      return [res, cust(c)];
    };
    const [r1, c1] = upd({ tier_status: 'active' }, { tier_status: 'ended' });
    t.eq('ending a membership starts a 7-day window', [c1.return_deadline, r1.return_deadline], [shopDay(7), shopDay(7)]);
    const [, c2] = upd({ tier_status: 'past_due', past_due_since: iso(12 * DAY) }, { tier_status: 'ended' });
    t.eq('ending after a lapsed grace keeps the clock that was already running', c2.return_deadline, shopDay(-12 + 3 + 7));
    const [, c3] = upd({ tier_status: 'past_due', past_due_since: iso(1 * DAY) }, { tier_status: 'ended' });
    t.eq('ending inside the grace starts the window today', c3.return_deadline, shopDay(7));
    const [, c4] = upd({ tier_status: 'ended', return_deadline: shopDay(20) }, { tier_status: 'ended' });
    t.eq('a redelivered ended event never moves a staff extension', c4.return_deadline, shopDay(20));
    const [, c5] = upd({ tier_status: 'past_due', past_due_since: iso(5 * DAY), return_deadline: shopDay(9) }, { tier_status: 'active' });
    t.eq('paying up stops the clock', [c5.return_deadline, c5.past_due_since], ['', '']);
  });
  block(() => {
    const c = ctxWith({ cust: { tier_status: 'active' } });
    delete c.__store.Customers[0].return_deadline;
    let msg = '';
    try { c.doMembershipUpdate({ stripe_subscription_id: 'sub_1', tier_status: 'ended' }); } catch (e) { msg = e.message; }
    t.ok('a missing return_deadline column refuses by name', /return_deadline/.test(msg));
  });

  // --- staff extension --------------------------------------------------
  block(() => {
    const ext = (over, payload) => {
      const c = ctxWith({ cust: over });
      let res, err = '';
      try { res = c.doMemberReturnExtend(Object.assign({ staff_pin: PIN, customer_id: 'CUS-0001' }, payload)); }
      catch (e) { err = e.message; }
      return { c, res, err };
    };
    const ok = ext({ return_deadline: shopDay(2) }, { return_deadline: shopDay(10), note: 'away' });
    t.eq('staff can move the deadline out', [ok.err, cust(ok.c).return_deadline, ok.res && ok.res.was], ['', shopDay(10), shopDay(2)]);
    t.ok('  ...with an audit row', ok.c.__log.txns.some((x) => x[4] === 'member_return_extend'));
    t.ok('  ...which un-charges a disc whose deadline had just passed',
      (() => { const c = ctxWith({ cust: { return_deadline: shopDay(-1) } });
        c.doMemberReturnExtend({ staff_pin: PIN, customer_id: 'CUS-0001', return_deadline: shopDay(3) });
        return accrue(c).owed_now_cents === 0; })());
    t.ok('a wrong PIN is refused', /unauthorized/.test(ext({}, { staff_pin: '0000', return_deadline: shopDay(3) }).err));
    t.ok('a past date is refused', /past/.test(ext({}, { return_deadline: shopDay(-1) }).err));
    t.ok('a nonsense date is refused', /real date/.test(ext({}, { return_deadline: '2026-02-31' }).err));
    t.ok('more than 60 days out is refused', /at most 60/.test(ext({}, { return_deadline: shopDay(61) }).err));
    t.ok('an active membership is refused', /active/.test(ext({ tier_status: 'active' }, { return_deadline: shopDay(3) }).err));
    t.ok('a free account is refused', /not a member/.test(ext({ tier: '', tier_status: '' }, { return_deadline: shopDay(3) }).err));
    t.ok('setting one on a paused member starts the clock by hand (long-out clause)',
      (() => { const r = ext({ tier_status: 'paused' }, { return_deadline: shopDay(7) });
        return !r.err && r.c.memberReturnDeadline_(cust(r.c)) === shopDay(7); })());
  });
});
