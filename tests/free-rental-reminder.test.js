// The Wednesday free-rental reminder (added 2026-12-02). On Wednesdays a
// member with benefits gets one email listing each free rental whose
// keep-until date is within the next 7 days or already past (final week,
// then weekly while the $5/week fee runs). Same member_emails switch and
// Email Log dedupe as the membership-ended notices. Every case runs
// inside block().
const { makeSandbox, suite } = require('./lib/sandbox');

const WED = '2026-12-09';          // a Wednesday
const OWNER = 'scifidojo@aol.com';
const ITEM = { item_id: 'SFD-0100', title: 'Solaris', replacement_cost: '25' };
const ITEM2 = { item_id: 'SFD-0101', title: 'Stalker', replacement_cost: '30' };
const ITEM3 = { item_id: 'SFD-0102', title: 'Mirror', replacement_cost: '20' };
const CUST = {
  customer_id: 'CUS-0001', customer_token: 'cus_tok', display_name: 'Rita Hayworth', email: 'rita@x.com',
  status: 'active', comp: '', tier: 'matinee', tier_status: 'active', past_due_since: '', return_deadline: '',
};
const free = (id, item, start, over) => Object.assign({
  rental_id: id, customer_id: 'CUS-0001', item_id: item, status: 'active', start_date: start,
  return_date: '', slot_type: 'free', hold_from: '', hold_until: '', hold_paused_ms: '', reminders_sent: '',
}, over);
// Keep-until = start + 30 days.
const DUE_SAT = free('RNT-1', 'SFD-0100', '2026-11-12T17:00:00Z'); // keep until Sat Dec 12: final week
const PAST = free('RNT-2', 'SFD-0101', '2026-11-01T17:00:00Z');    // keep until Tue Dec 1: past
const EARLY = free('RNT-3', 'SFD-0102', '2026-12-01T17:00:00Z');   // keep until Dec 31: quiet

function ctxWith(o) {
  o = o || {};
  const tabs = {
    Customers: o.customers || [Object.assign({}, CUST, o.cust)],
    Rentals: (o.rentals || [DUE_SAT]).map((r) => Object.assign({}, r)),
    Catalog: [ITEM, ITEM2, ITEM3],
    Transactions: [],
  };
  if (!o.noLog) tabs['Email Log'] = (o.log || []).slice();
  const ctx = makeSandbox(tabs);
  const settings = Object.assign({ member_emails: 'on' }, o.settings);
  ctx.getSettingValue = (k) => (k in settings ? String(settings[k]) : '');
  ctx.todayLocal_ = () => o.today || WED;
  return ctx;
}
const run = (ctx) => ctx.sendFreeRentalReminders();
const mails = (ctx) => ctx.__log.mails;
const toRita = (ctx) => mails(ctx).filter((m) => m.to === 'rita@x.com');

module.exports = () => suite('memberships: Wednesday free-rental reminder', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  block(() => {
    t.eq('2026-12-09 is a Wednesday', ctxWith().isWednesday_(WED), true);
    t.eq('2026-12-10 is not', ctxWith().isWednesday_('2026-12-10'), false);
    const thu = ctxWith({ today: '2026-12-10' });
    t.eq('not Wednesday: nothing goes out', [run(thu).skipped, mails(thu).length], ['not_wednesday', 0]);
  });

  block(() => {
    const ctx = ctxWith();
    run(ctx);
    const m = toRita(ctx)[0] || {};
    t.eq('final week: one email to the member', toRita(ctx).length, 1);
    t.eq('  ...a subject about passing it on', m.subject, 'When you are done with Solaris, bring it back for the next member');
    t.ok('  ...naming the disc and its keep-until date', /Solaris \(SFD-0100\): included until Saturday, December 12\./.test(m.body));
    t.ok('  ...leading with the next member', /When you are done, bring it back so the next member can watch it too/.test(m.body));
    t.ok('  ...and more time as a friendly option', /Need more time\? No problem\. Keep it as long as you like for \$5 a week plus tax, and it never costs more than the maximum charge\./.test(m.body));
    t.ok('  ...and that returning it frees the next free rental', /opens your free rental for your next movie/.test(m.body));
    t.ok('  ...with the account link', /scifidojo\.com\/rent\?token=cus_tok/.test(m.body));
    t.ok('  ...never "late fee", "replacement cost", a dash, or a pointer to staff', !/late fee|replacement cost|[–—]|staff|counter/i.test(m.subject + m.body));
    t.eq('  ...logged once', (ctx.__store['Email Log'] || []).map((r) => [r.email_type, r.send_key]),
      [['free_rental_wednesday', 'CUS-0001|wednesday|' + WED]]);
    t.ok('  ...under the lock', ctx.__log.appendsWhileUnlocked === 0 && ctx.__log.flushes >= 1);
    run(ctx);
    t.eq('a rerun the same day sends nothing more', toRita(ctx).length, 1);
    const nextWed = ctxWith({ today: '2026-12-16', log: ctx.__store['Email Log'] });
    run(nextWed);
    t.eq('the next Wednesday sends again (now past its date)', toRita(nextWed).length, 1);
    t.ok('  ...and says it is now on the weekly fee, up to the maximum charge', /included until Saturday, December 12\. It is now on the \$5 a week extended rental fee plus tax, up to its maximum charge of \$25\./.test(toRita(nextWed)[0].body));
  });

  block(() => {
    const quiet = ctxWith({ rentals: [EARLY] });
    run(quiet);
    t.eq('more than a week left: quiet', toRita(quiet).length, 0);
    const mixed = ctxWith({ rentals: [DUE_SAT, PAST, EARLY] });
    run(mixed);
    const m = toRita(mixed)[0] || {};
    t.ok('several out: one email listing only the ones due or past', /Solaris/.test(m.body) && /Stalker/.test(m.body) && !/Mirror/.test(m.body));
    t.eq('  ...worded in the plural', m.subject, 'When you are done, bring your free rentals back for the next member');
    t.ok('  ...the past one says it is on the weekly fee', /Stalker \(SFD-0101\): included until Tuesday, December 1\. It is now on the \$5 a week/.test(m.body));
    t.ok('  ...with its own maximum charge', /maximum charge of \$30/.test(m.body));
  });

  block(() => {
    const none = (o) => { const c = ctxWith(o); run(c); return toRita(c).length; };
    t.eq('a paid rental: no reminder (it has its own day 5/7/8 emails)', none({ rentals: [Object.assign({}, DUE_SAT, { slot_type: 'paid' })] }), 0);
    t.eq('a logged return: none', none({ rentals: [Object.assign({}, DUE_SAT, { status: 'return_pending', return_date: '2026-12-08T17:00:00Z' })] }), 0);
    t.eq('a disc already kept (paid_off): none', none({ rentals: [Object.assign({}, DUE_SAT, { status: 'paid_off' })] }), 0);
    t.eq('a disc on a fee hold: none', none({ rentals: [Object.assign({}, DUE_SAT, { hold_from: new Date(Date.now() - 86400000).toISOString(), hold_until: '2099-01-01' })] }), 0);
    t.eq('an ended member: none (the return notices cover it)', none({ cust: { tier_status: 'ended' } }), 0);
    t.eq('a paused member: none', none({ cust: { tier_status: 'paused' } }), 0);
    t.eq('a comp account: none', none({ cust: { comp: 'TRUE' } }), 0);
    t.eq('no email on file: none', none({ cust: { email: '' } }), 0);
    t.eq('another customer\'s rental never lands in this email', none({ rentals: [Object.assign({}, DUE_SAT, { customer_id: 'CUS-0002' })] }), 0);
    t.eq('past_due inside the grace still gets it', none({ cust: { tier_status: 'past_due', past_due_since: '2026-12-08T17:00:00Z' } }), 1);
  });

  block(() => {
    const off = ctxWith({ settings: { member_emails: 'off' } });
    t.eq('member_emails off: nothing', [run(off).sent, mails(off).length], [0, 0]);
    const dry = ctxWith({ settings: { member_emails: '' } });
    run(dry);
    const m = mails(dry)[0] || {};
    t.eq('blank is a dry run to the owner', m.to, OWNER);
    t.ok('  ...marked with who it was for', /^\[DRY RUN to rita@x\.com\] When you are done/.test(m.subject || ''));
    t.ok('  ...under a dry key', /^dry\|CUS-0001\|wednesday\|/.test(((dry.__store['Email Log'] || [])[0] || {}).send_key || ''));
    const noLog = ctxWith({ noLog: true });
    run(noLog);
    t.ok('no Email Log tab: nothing to the member, the owner is told', toRita(noLog).length === 0 && mails(noLog).some((x) => /Email Log tab missing/.test(x.subject)));
    const failed = ctxWith();
    failed.sendMail_ = () => false;
    run(failed);
    t.eq('a failed send is not logged', (failed.__store['Email Log'] || []).length, 0);
  });

  block(() => {
    // Rides the existing daily trigger, and a fault never stops the rest.
    const both = ctxWith();
    both.sendRentalReminders();
    t.eq('the daily trigger sends it', toRita(both).length, 1);
    const boom = ctxWith();
    let reminders = 0;
    boom.sendFreeRentalReminders = () => { throw new Error('boom'); };
    const realRead = boom.sheetToObjects;
    boom.sheetToObjects = (tab) => { if (tab === 'Rentals') reminders++; return realRead(tab); };
    boom.sendRentalReminders();
    t.ok('a fault here still lets the rental reminders run', reminders >= 1);
    t.ok('  ...and alerts the owner', mails(boom).some((x) => /free rental reminders failed/.test(x.subject)));
  });
});
