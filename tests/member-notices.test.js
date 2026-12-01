// Membership-ended notices (added 2026-12-01). While the 7-day return
// clock runs and a member still has an included free rental out, the
// daily trigger sends up to three notices (started, two_days, last_day),
// one per run, logged in the Email Log tab so a rerun never sends twice.
// Settings member_emails: off / dry_run (default; everything to the
// owner) / on. Every case runs inside block(), so an unexpected throw
// counts as a failure instead of ending the suite.
const { makeSandbox, suite } = require('./lib/sandbox');

const DAY = 86400000;
const NOW = Date.now();
const iso = (msAgo) => new Date(NOW - msAgo + 60000).toISOString();
const ymd = (base, n) => new Date(Date.parse(base + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);
const TODAY = '2026-12-10';
const OWNER = 'scifidojo@aol.com';

const ITEM = { item_id: 'SFD-0100', title: 'Solaris', replacement_cost: '25' };
const ITEM2 = { item_id: 'SFD-0101', title: 'Stalker', replacement_cost: '30' };
const CUST = {
  customer_id: 'CUS-0001', customer_token: 'cus_tok', display_name: 'Rita Hayworth', email: 'rita@x.com',
  status: 'active', comp: '', tier: 'matinee', tier_status: 'ended', past_due_since: '',
  return_deadline: ymd(TODAY, 7),
};
const FREE = {
  rental_id: 'RNT-1', customer_id: 'CUS-0001', item_id: 'SFD-0100', status: 'active', start_date: iso(10 * DAY),
  return_date: '', slot_type: 'free', hold_from: '', hold_until: '', hold_paused_ms: '', reminders_sent: '',
};
const LOG_HEADER_ROW = [];

function ctxWith(o) {
  o = o || {};
  const tabs = {
    Customers: (o.customers || [Object.assign({}, CUST, o.cust)]),
    Rentals: o.rentals || [FREE],
    Catalog: [ITEM, ITEM2],
    Transactions: [],
  };
  if (!o.noLog) tabs['Email Log'] = (o.log || LOG_HEADER_ROW).slice();
  const ctx = makeSandbox(tabs);
  const settings = Object.assign({ member_emails: 'on' }, o.settings);
  ctx.getSettingValue = (k) => (k in settings ? String(settings[k]) : '');
  ctx.todayLocal_ = () => o.today || TODAY;
  return ctx;
}
const run = (ctx) => ctx.sendMemberReturnNotices();
const mails = (ctx) => ctx.__log.mails;
const logRows = (ctx) => ctx.__store['Email Log'] || [];

module.exports = () => suite('memberships: membership-ended notices', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  // --- which notice, when ----------------------------------------------
  block(() => {
    const stage = (today, dl) => ctxWith().memberNoticeStage_(today, dl);
    t.eq('the day the clock starts: started', stage(TODAY, ymd(TODAY, 7)), 'started');
    t.eq('two days before the deadline: two_days', stage(TODAY, ymd(TODAY, 2)), 'two_days');
    t.eq('the deadline day: last_day', stage(TODAY, TODAY), 'last_day');
    t.eq('the day before the deadline: started (only if nothing went yet)', stage(TODAY, ymd(TODAY, 1)), 'started');
    t.eq('after the deadline: nothing (the sweep has it)', stage(TODAY, ymd(TODAY, -1)), '');
    t.eq('no deadline: nothing', stage(TODAY, ''), '');
  });

  // --- the started notice, live ----------------------------------------
  block(() => {
    const ctx = ctxWith();
    const res = run(ctx);
    const m = mails(ctx)[0] || {};
    t.eq('one notice goes to the member', [res.sent, mails(ctx).length, m.to], [1, 1, 'rita@x.com']);
    t.ok('  ...subject names the date', /Please return your Sci-Fi Dojo free rental by Thursday, December 17/.test(m.subject));
    t.ok('  ...says the membership ended, with the tier', /Your Matinee membership has ended\./.test(m.body));
    t.ok('  ...lists the disc and its maximum charge', /Solaris \(SFD-0100\), maximum charge \$25/.test(m.body));
    t.ok('  ...says what happens after, in plain terms', /If it is still out after that date, it is charged its maximum charge, less anything already paid on it, to the card on file, and the disc is yours to keep/.test(m.body));
    t.ok('  ...offers more time by email, never staff on site', /Reply to this email before then/.test(m.body) && !/staff|counter/i.test(m.body));
    t.ok('  ...carries the account link', /scifidojo\.com\/rent\?token=cus_tok/.test(m.body));
    t.ok('  ...greets by first name', /^Hi Rita,/.test(m.body));
    t.ok('  ...never "replacement cost", "late fee" or a dash', !/replacement cost|late fee|[–—]/i.test(m.subject + m.body));
    t.eq('  ...and is logged', logRows(ctx).map((r) => [r.customer_id, r.email_type, r.send_key]),
      [['CUS-0001', 'member_return_started', 'CUS-0001|started|' + ymd(TODAY, 7)]]);
    t.ok('  ...under the lock, then flushed', ctx.__log.appendsWhileUnlocked === 0 && ctx.__log.flushes >= 1);
    run(ctx);
    t.eq('a rerun the same day sends nothing more', mails(ctx).length, 1);
    const next = ctxWith({ today: ymd(TODAY, 1), log: logRows(ctx) });
    run(next);
    t.eq('  ...nor the next day', mails(next).length, 0);
  });

  // --- two days, last day ---------------------------------------------
  block(() => {
    const dl = ymd(TODAY, 2);
    const ctx = ctxWith({ cust: { return_deadline: dl }, log: [{ sent_at: '', customer_id: 'CUS-0001', email_type: 'member_return_started', send_key: 'CUS-0001|started|' + dl }] });
    run(ctx);
    const m = mails(ctx)[0] || {};
    t.ok('two days out: the reminder goes', /^2 days left to return your Sci-Fi Dojo free rental$/.test(m.subject || ''));
    t.ok('  ...and is complete on its own (reason and date)', /two days left/.test(m.body) && /has ended/.test(m.body) && /by Saturday, December 12/.test(m.body));
    const last = ctxWith({ cust: { return_deadline: TODAY }, log: logRows(ctx) });
    run(last);
    t.ok('the deadline day: the last-day notice goes', /^Last day to return/.test((mails(last)[0] || {}).subject || ''));
    t.ok('  ...saying today is the last day', /Today is the last day/.test((mails(last)[0] || {}).body || ''));
    const after = ctxWith({ cust: { return_deadline: ymd(TODAY, -1) } });
    run(after);
    t.eq('after the deadline: no notice', mails(after).length, 0);
  });
  block(() => {
    // A clock that starts with two days left sends one notice, not two.
    const ctx = ctxWith({ cust: { return_deadline: ymd(TODAY, 2) } });
    run(ctx);
    t.eq('a late start sends one notice, the latest that applies', [mails(ctx).length, logRows(ctx)[0] && logRows(ctx)[0].email_type], [1, 'member_return_two_days']);
    const tomorrow = ctxWith({ cust: { return_deadline: ymd(TODAY, 2) }, today: ymd(TODAY, 1), log: logRows(ctx) });
    run(tomorrow);
    t.eq('  ...and never sends "started" after it', mails(tomorrow).length, 0);
  });

  // --- who gets one -----------------------------------------------------
  block(() => {
    const none = (o) => { const c = ctxWith(o); run(c); return mails(c).length; };
    t.eq('no free rental out: no notice', none({ rentals: [] }), 0);
    t.eq('only a paid rental out: no notice', none({ rentals: [Object.assign({}, FREE, { slot_type: 'paid' })] }), 0);
    t.eq('a logged return: no notice', none({ rentals: [Object.assign({}, FREE, { status: 'return_pending', return_date: iso(DAY) })] }), 0);
    t.eq('a disc already kept (paid_off): no notice', none({ rentals: [Object.assign({}, FREE, { status: 'paid_off' })] }), 0);
    t.eq('a disc on a fee hold: no notice', none({ rentals: [Object.assign({}, FREE, { hold_from: iso(DAY), hold_until: ymd(TODAY, 5) })] }), 0);
    t.eq('an active member: no notice', none({ cust: { tier_status: 'active' } }), 0);
    t.eq('no email on file: no notice', none({ cust: { email: '' } }), 0);
    t.eq('past_due still inside its grace: no notice', none({ cust: { tier_status: 'past_due', return_deadline: '', past_due_since: new Date(Date.parse(TODAY + 'T17:00:00Z') - 1 * DAY).toISOString() } }), 0);
  });
  block(() => {
    const ctx = ctxWith({ rentals: [FREE, Object.assign({}, FREE, { rental_id: 'RNT-2', item_id: 'SFD-0101' })] });
    run(ctx);
    const m = mails(ctx)[0] || {};
    t.ok('two discs: both listed, worded in the plural', /Solaris/.test(m.body) && /Stalker \(SFD-0101\), maximum charge \$30/.test(m.body) && /free rentals by/.test(m.subject) && /each one still out is charged its maximum charge/.test(m.body));
  });
  block(() => {
    // past_due past its grace: the clock was computed, nothing stored.
    const since = new Date(Date.parse(TODAY + 'T17:00:00Z') - 4 * DAY).toISOString();
    const ctx = ctxWith({ cust: { tier_status: 'past_due', return_deadline: '', past_due_since: since } });
    run(ctx);
    const m = mails(ctx)[0] || {};
    t.ok('past_due past its grace: a notice goes', mails(ctx).length === 1);
    t.ok('  ...saying the payment has not gone through', /payment for your Matinee membership has not gone through/.test(m.body));
    t.ok('  ...and that updating the payment stops it', /Updating your payment in Manage Membership/.test(m.body));
  });
  block(() => {
    // A staff extension is a new deadline, so it opens a fresh notice.
    const old = ymd(TODAY, 3);
    const ctx = ctxWith({ cust: { return_deadline: ymd(TODAY, 14) },
      log: [{ sent_at: '', customer_id: 'CUS-0001', email_type: 'member_return_started', send_key: 'CUS-0001|started|' + old }] });
    run(ctx);
    t.ok('a moved deadline gets its own notice, with the new date', mails(ctx).length === 1 && /December 24/.test(mails(ctx)[0].subject));
  });

  // --- the switch -------------------------------------------------------
  block(() => {
    const off = ctxWith({ settings: { member_emails: 'off' } });
    t.eq('member_emails off: nothing sent', [run(off).sent, mails(off).length], [0, 0]);

    const dry = ctxWith({ settings: { member_emails: '' } });
    const r = run(dry);
    const m = mails(dry)[0] || {};
    t.eq('blank means dry run', r.mode, 'dry_run');
    t.eq('  ...which goes to the owner only', m.to, OWNER);
    t.ok('  ...marked with who it was for', /^\[DRY RUN to rita@x\.com\] Please return/.test(m.subject || ''));
    t.ok('  ...logged under a dry key', /^dry\|CUS-0001\|started\|/.test((logRows(dry)[0] || {}).send_key || ''));
    const live = ctxWith({ log: logRows(dry) });
    run(live);
    t.eq('switching to on still sends the real one', [mails(live).length, (mails(live)[0] || {}).to], [1, 'rita@x.com']);
  });

  // --- failure modes ----------------------------------------------------
  block(() => {
    const ctx = ctxWith({ noLog: true });
    const r = run(ctx);
    t.eq('no Email Log tab: nothing goes to the member', mails(ctx).filter((m) => m.to === 'rita@x.com').length, 0);
    t.ok('  ...the owner is told why', r.ok === false && mails(ctx).some((m) => m.to === OWNER && /Email Log tab missing/.test(m.subject)));
    const quiet = ctxWith({ noLog: true, rentals: [] });
    run(quiet);
    t.eq('  ...but with nobody due a notice, no alert either', mails(quiet).length, 0);
  });
  block(() => {
    const ctx = ctxWith();
    ctx.sendMail_ = () => false;
    run(ctx);
    t.eq('a failed send is not logged, so the next run tries again', logRows(ctx).length, 0);
  });
  block(() => {
    // The daily trigger runs the notices first, and a fault there never
    // stops the rental reminders.
    const ctx = ctxWith();
    let reminders = 0;
    ctx.sendMemberReturnNotices = () => { throw new Error('boom'); };
    const realRead = ctx.sheetToObjects;
    ctx.sheetToObjects = (tab) => { if (tab === 'Rentals') reminders++; return realRead(tab); };
    ctx.sendRentalReminders();
    t.ok('a notices fault still lets the rental reminders run', reminders >= 1);
    t.ok('  ...and alerts the owner', mails(ctx).some((m) => /membership notices failed/.test(m.subject)));
    const both = ctxWith();
    both.sendRentalReminders();
    t.eq('the daily trigger sends the notices', mails(both).filter((m) => m.to === 'rita@x.com').length, 1);
  });
});
