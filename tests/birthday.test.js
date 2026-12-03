// Birthday month perks (added 2026-12-03). A member sets their birthday
// month once (set_birth_month). In that month, Matinee and Double Feature
// Every member with benefits gets an email inviting them to a free
// popcorn and candy from the snack shelf (honor system, tag us on
// Instagram), Admit One included. Nothing is granted in
// the system. Once a year, under the member_emails switch (blank = dry
// run to the owner). Every case runs inside block().
const { makeSandbox, suite } = require('./lib/sandbox');

const OWNER = 'scifidojo@aol.com';
const MARCH = '2026-03-05';
const CUST = {
  customer_id: 'CUS-0001', customer_token: 'cus_tok', display_name: 'Rita Hayworth', email: 'rita@x.com',
  status: 'active', payment_status: 'ok', stripe_customer_id: 'cus_s', comp: '', rental_limit: 2,
  free_rental_credits: 0, promo_redeemed_date: '', credit_requires_paid_rental: '',
  tier: 'matinee', tier_status: 'active', founding: '', stripe_subscription_id: 'sub_1', member_since: '',
  paused_until: '', past_due_since: '', return_deadline: '', tier_event_at: '', notes: '', birth_month: 3,
};

const BLANK_RENTAL = { rental_id: '', customer_id: '', item_id: '', status: '', start_date: '', base_price: '',
  daily_rate: '', base_paid_date: '', extra_charged: '', last_charge_date: '', return_date: '', closed_date: '',
  notes: '', reminders_sent: '', tier_at_checkout: '', slot_type: '', discount_cents: '', extended_fee_start: '' };

function ctxWith(o) {
  o = o || {};
  const cust = Object.assign({}, CUST, o.cust);
  if (o.noBirthCol) delete cust.birth_month;
  if (o.noCreditCol) delete cust.free_rental_credits;
  const tabs = {
    Customers: [cust],
    Catalog: [{ item_id: 'SFD-0100', title: 'Solaris', status: 'available', in_rotation: 'TRUE', collection: 'general', rental_price: '3', replacement_cost: '25' }],
    Rentals: (o.rentals || [{}]).map((r) => Object.assign({}, BLANK_RENTAL, r)),
    Transactions: [], Members: [], 'Membership Holds': [], Requests: [],
  };
  if (!o.noLog) tabs['Email Log'] = (o.log || []).slice();
  const ctx = makeSandbox(tabs);
  const settings = Object.assign({ member_emails: 'on' }, o.settings);
  ctx.getSettingValue = (k) => (k in settings ? String(settings[k]) : '');
  ctx.getActiveRentalPromo_ = () => null;
  ctx.todayLocal_ = () => o.today || MARCH;
  return ctx;
}
const cust = (ctx) => ctx.__store.Customers[0];
const toRita = (ctx) => ctx.__log.mails.filter((m) => m.to === 'rita@x.com');
const toOwner = (ctx) => ctx.__log.mails.filter((m) => m.to === OWNER);
const tryIt = (fn) => { try { return { res: fn(), err: '' }; } catch (e) { return { res: null, err: e.message }; } };

module.exports = () => suite('memberships: birthday month perks', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  // --- setting the month -------------------------------------------------
  block(() => {
    const ctx = ctxWith({ cust: { birth_month: '' }, today: '2026-06-10' });
    const r = tryIt(() => ctx.doSetBirthMonth({ token: 'cus_tok', birth_month: '3' }));
    t.eq('a member sets their birthday month', [r.err, r.res && r.res.birth_month, cust(ctx).birth_month], ['', 3, 3]);
    t.ok('  ...with an audit row', ctx.__log.txns.some((x) => x[4] === 'birth_month_set' && x[5] === '3'));
    t.eq('  ...outside that month no email yet', [r.res && r.res.perk_sent, toRita(ctx).length], [false, 0]);
    const again = tryIt(() => ctx.doSetBirthMonth({ token: 'cus_tok', birth_month: '7' }));
    t.ok('set once: a second try is refused, pointing to email', /already set\. To change it, email scifidojo@aol\.com/.test(again.err) && cust(ctx).birth_month === 3);
    for (const bad of ['0', '13', 'March', '3.5', '', '07x']) {
      const x = ctxWith({ cust: { birth_month: '' } });
      t.ok('refuses month ' + JSON.stringify(bad), /Please pick a month/.test(tryIt(() => x.doSetBirthMonth({ token: 'cus_tok', birth_month: bad })).err) &&
        cust(x).birth_month === '');
    }
    const noCol = ctxWith({ noBirthCol: true });
    const nc = tryIt(() => noCol.doSetBirthMonth({ token: 'cus_tok', birth_month: '3' }));
    t.ok('no birth_month column: refused by name, nothing written', /needs a birth_month column/.test(nc.err) && !('birth_month' in cust(noCol)));
    t.ok('unknown token: refused', /Customer not found/.test(tryIt(() => ctxWith().doSetBirthMonth({ token: 'nope', birth_month: '3' })).err));
    const now = ctxWith({ cust: { birth_month: '' } });
    const n = tryIt(() => now.doSetBirthMonth({ token: 'cus_tok', birth_month: '3' }));
    t.eq('set during the birthday month: the email goes right away', [n.res && n.res.perk_sent, toRita(now).length], [true, 1]);
  });

  block(() => {
    const read = (bm) => ctxWith({ cust: { birth_month: bm } }).getCustomer('cus_tok').customer.birth_month;
    t.eq('the account payload carries the month', read(3), 3);
    t.eq('  ...null until set', read(''), null);
    t.eq('  ...and null for anything that is not a month', [read('March'), read(13), read('3.5'), read(new Date('1899-12-31'))], [null, null, null, null]);
  });

  block(() => {
    const ctx = ctxWith({ cust: { birth_month: '' } });
    const post = (body) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());
    t.eq('the action needs the page key', post({ action: 'set_birth_month', api_key: 'wrong', token: 'cus_tok', birth_month: '3' }).ok, false);
    t.eq('  ...and works with it', post({ action: 'set_birth_month', api_key: ctx.API_KEY, token: 'cus_tok', birth_month: '4' }).ok, true);
  });

  // --- the perk ------------------------------------------------------------
  block(() => {
    const ctx = ctxWith();
    const res = ctx.sendBirthdayPerks();
    const m = toRita(ctx)[0] || {};
    t.eq('Matinee in March: one email', [res.sent, toRita(ctx).length], [1, 1]);
    t.eq('  ...subject', m.subject, 'Happy birthday month from Sci-Fi Dojo');
    t.ok('  ...a popcorn and a candy from the snack shelf, on us, this March', /this March, help yourself to a popcorn and a candy from the snack shelf, on us/.test(m.body));
    t.ok('  ...on the honor system', /honor system/.test(m.body));
    t.ok('  ...and an invitation to tag the shop', /tag us on Instagram, @scifi_dojo/.test(m.body));
    t.ok('  ...grants nothing in the system', cust(ctx).free_rental_credits === 0);
    t.ok('  ...no dash, staff or late fee', !/[–—]|staff|counter|late fee/i.test(m.subject + m.body));
    t.eq('  ...logged once, under the lock', [(ctx.__store['Email Log'] || []).map((l) => [l.email_type, l.send_key]), ctx.__log.appendsWhileUnlocked],
      [[['birthday_snack', 'CUS-0001|birthday|2026']], 0]);
    ctx.sendBirthdayPerks();
    ctx.todayLocal_ = () => '2026-03-28';
    ctx.sendBirthdayPerks();
    t.eq('later the same month: nothing more', toRita(ctx).length, 1);
    ctx.todayLocal_ = () => '2027-03-02';
    ctx.sendBirthdayPerks();
    t.eq('next March: again', toRita(ctx).length, 2);
  });

  block(() => {
    const df = ctxWith({ cust: { tier: 'double_feature' } });
    df.sendBirthdayPerks();
    t.ok('Double Feature: the snack email too', /popcorn and a candy/.test((toRita(df)[0] || {}).body || ''));
    const a1 = ctxWith({ cust: { tier: 'supporting_cast' } });
    a1.sendBirthdayPerks();
    t.ok('Admit One: the same snack email', /popcorn and a candy/.test((toRita(a1)[0] || {}).body || '') &&
      ((a1.__store['Email Log'] || [])[0] || {}).email_type === 'birthday_snack');
  });

  block(() => {
    const none = (o) => { const c = ctxWith(o); c.sendBirthdayPerks(); return toRita(c).length; };
    t.eq('not their month: nothing', none({ today: '2026-04-01' }), 0);
    t.eq('no month set: nothing', none({ cust: { birth_month: '' } }), 0);
    t.eq('a free account: nothing', none({ cust: { tier: '', tier_status: '' } }), 0);
    t.eq('a comp account: nothing', none({ cust: { comp: 'TRUE' } }), 0);
    t.eq('a paused member: nothing', none({ cust: { tier_status: 'paused' } }), 0);
    t.eq('an ended member: nothing', none({ cust: { tier_status: 'ended' } }), 0);
    t.eq('past_due past the grace: nothing', none({ cust: { tier_status: 'past_due', past_due_since: '2026-02-20T17:00:00Z' } }), 0);
    t.eq('past_due inside the grace: yes', none({ cust: { tier_status: 'past_due', past_due_since: '2026-03-04T17:00:00Z' } }), 1);
    t.eq('an account paused for a kept disc: nothing', none({ cust: { status: 'paused' } }), 0);
    t.eq('no email on file: nothing', none({ cust: { email: '' } }), 0);
  });

  block(() => {
    const off = ctxWith({ settings: { member_emails: 'off' } });
    off.sendBirthdayPerks();
    t.eq('member_emails off: nothing', off.__log.mails.length, 0);
    const dry = ctxWith({ settings: { member_emails: '' } });
    dry.sendBirthdayPerks();
    const m = toOwner(dry)[0] || {};
    t.ok('dry run: the email goes to the owner, marked', /^\[DRY RUN to rita@x\.com\] Happy birthday month/.test(m.subject || '') && toRita(dry).length === 0);
    t.ok('  ...under a dry key', /^dry\|CUS-0001\|birthday\|2026$/.test(((dry.__store['Email Log'] || [])[0] || {}).send_key || ''));
    const live = ctxWith({ log: dry.__store['Email Log'] });
    live.sendBirthdayPerks();
    t.eq('switching on later that month still emails the member', toRita(live).length, 1);
    const noLog = ctxWith({ noLog: true });
    noLog.sendBirthdayPerks();
    t.ok('no Email Log tab: nothing to the member, the owner is told', toRita(noLog).length === 0 && toOwner(noLog).some((x) => /Email Log tab missing/.test(x.subject)));
    const failed = ctxWith();
    failed.sendMail_ = () => false;
    failed.sendBirthdayPerks();
    t.eq('a failed send is not logged, so it retries', (failed.__store['Email Log'] || []).length, 0);
  });

  block(() => {
    const ctx = ctxWith();
    ctx.sendRentalReminders();
    t.ok('the daily trigger runs it', toRita(ctx).some((m) => /birthday/.test(m.subject)));
    const boom = ctxWith();
    let reminders = 0;
    boom.sendBirthdayPerks = () => { throw new Error('boom'); };
    const realRead = boom.sheetToObjects;
    boom.sheetToObjects = (tab) => { if (tab === 'Rentals') reminders++; return realRead(tab); };
    boom.sendRentalReminders();
    t.ok('a fault here still lets the rental reminders run, and alerts the owner',
      reminders >= 1 && toOwner(boom).some((x) => /birthday perks failed/.test(x.subject)));
  });
});
