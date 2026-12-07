// Back-on-the-shelf emails and request alerts (added 2026-12-03).
// NOTIFY ME promises "We will email you when it is back": once the disc
// is available and in rotation again, each customer who asked gets one
// email, sent right after the disc is put back and by the daily trigger
// as a backstop. Title requests and NOTIFY ME also alert the owner.
// Every case runs inside block().
const { makeSandbox, suite } = require('./lib/sandbox');

const OWNER = 'scifidojo@aol.com';
const recent = (days) => new Date(Date.now() - days * 86400000).toISOString();
const ITEM = { item_id: 'SFD-0100', title: 'Solaris', status: 'available', in_rotation: 'TRUE', collection: 'general', replacement_cost: '25' };
const CUST = { customer_id: 'CUS-0001', customer_token: 'cus_tok', display_name: 'Rita Hayworth', email: 'rita@x.com',
  status: 'active', comp: '', tier: '', tier_status: '' };
const notify = (over) => Object.assign({ request_id: 'REQ-1', timestamp: recent(3), member_id: 'CUS-0001',
  item_id: 'SFD-0100', request_type: 'notify', title_text: '', status: 'pending', staff_notes: '' }, over);

function ctxWith(o) {
  o = o || {};
  const tabs = {
    Customers: o.customers || [Object.assign({}, CUST, o.cust)],
    Catalog: (o.catalog || [Object.assign({}, ITEM, o.item)]),
    Rentals: (o.rentals || []).map((r) => Object.assign({}, r)),
    Requests: o.requests || [notify()],
    Transactions: [],
    Members: [],
  };
  if (!o.noLog) tabs['Email Log'] = (o.log || []).slice();
  const ctx = makeSandbox(tabs);
  const settings = Object.assign({ member_emails: 'on' }, o.settings);
  ctx.getSettingValue = (k) => (k in settings ? String(settings[k]) : '');
  ctx.checkStaffPin_ = () => true;
  return ctx;
}
const toRita = (ctx) => ctx.__log.mails.filter((m) => m.to === 'rita@x.com');
const toOwner = (ctx) => ctx.__log.mails.filter((m) => m.to === OWNER);

module.exports = () => suite('back on the shelf: NOTIFY ME emails and request alerts', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  // --- the notice itself -------------------------------------------------
  block(() => {
    const ctx = ctxWith();
    const res = ctx.sendAvailabilityNotices();
    const m = toRita(ctx)[0] || {};
    t.eq('the disc is back: one email to the customer who asked', [res.sent, toRita(ctx).length], [1, 1]);
    t.eq('  ...subject names the title', m.subject, 'Solaris is back on the shelf');
    t.ok('  ...says first come, first served', /first come, first served/.test(m.body));
    t.ok('  ...with the account link and the shop hours', /scifidojo\.com\/rent\?token=cus_tok/.test(m.body) && /Thursday, Friday and Sunday, 12 to 5pm; Saturday, 11am to 5pm/.test(m.body));
    t.ok('  ...no dash, no staff, no late fee', !/[–—]|staff|counter|late fee/i.test(m.subject + m.body));
    t.ok('  ...logged under the lock', (ctx.__store['Email Log'] || []).length === 1 &&
      ctx.__store['Email Log'][0].email_type === 'back_on_shelf' && ctx.__log.appendsWhileUnlocked === 0);
    ctx.sendAvailabilityNotices();
    t.eq('a second run sends nothing more', toRita(ctx).length, 1);
    ctx.__store.Requests.push(notify({ request_id: 'REQ-2', timestamp: recent(0) }));
    ctx.sendAvailabilityNotices();
    t.eq('a new NOTIFY ME after that gets a fresh email next time', toRita(ctx).length, 2);
  });

  block(() => {
    const dup = ctxWith({ requests: [notify(), notify({ request_id: 'REQ-2', timestamp: recent(1) })] });
    dup.sendAvailabilityNotices();
    t.eq('two taps on the same disc: one email', toRita(dup).length, 1);
    const two = ctxWith({ catalog: [ITEM, Object.assign({}, ITEM, { item_id: 'SFD-0200', title: 'Stalker', status: 'checked_out' })],
      requests: [notify(), notify({ request_id: 'REQ-2', item_id: 'SFD-0200' })] });
    two.sendAvailabilityNotices('SFD-0200');
    t.eq('an item id limits it to that disc', toRita(two).length, 0);
    two.sendAvailabilityNotices('SFD-0100');
    t.eq('  ...and sends for that disc', toRita(two).length, 1);
  });

  block(() => {
    const none = (o) => { const c = ctxWith(o); c.sendAvailabilityNotices(); return toRita(c).length; };
    t.eq('still checked out: nothing', none({ item: { status: 'checked_out' } }), 0);
    t.eq('in the return bin: nothing', none({ item: { status: 'return_pending' } }), 0);
    t.eq('out of rotation: nothing', none({ item: { in_rotation: 'FALSE' } }), 0);
    t.eq('a blank status counts as available', none({ item: { status: '' } }), 1);
    t.eq('a request older than 90 days: nothing', none({ requests: [notify({ timestamp: recent(91) })] }), 0);
    t.eq('a request already handled (not pending): nothing', none({ requests: [notify({ status: 'done' })] }), 0);
    t.eq('a star, not a notify: nothing', none({ requests: [notify({ request_type: 'star' })] }), 0);
    t.eq('a legacy member id: nothing', none({ requests: [notify({ member_id: 'MEM-001' })] }), 0);
    t.eq('a comp account: nothing', none({ cust: { comp: 'TRUE' } }), 0);
    t.eq('a paused account: nothing', none({ cust: { status: 'paused' } }), 0);
    t.eq('no email on file: nothing', none({ cust: { email: '' } }), 0);
    t.eq('they already rented it since asking: nothing', none({ rentals: [{ rental_id: 'R1', customer_id: 'CUS-0001',
      item_id: 'SFD-0100', status: 'closed', start_date: recent(1) }] }), 0);
    t.eq('a rental from before they asked does not count', none({ rentals: [{ rental_id: 'R1', customer_id: 'CUS-0001',
      item_id: 'SFD-0100', status: 'closed', start_date: recent(10) }] }), 1);
    t.eq('an abandoned checkout since asking does not count', none({ rentals: [{ rental_id: 'R1', customer_id: 'CUS-0001',
      item_id: 'SFD-0100', status: 'void', start_date: recent(1) }] }), 1);
    t.eq('a Vault title they cannot rent: nothing', none({ item: { collection: 'vault' } }), 0);
    t.eq('a Vault title for a Matinee member: sent', none({ item: { collection: 'vault' },
      cust: { tier: 'matinee', tier_status: 'active' } }), 1);
  });

  block(() => {
    const off = ctxWith({ settings: { member_emails: 'off' } });
    t.eq('member_emails off: nothing', [off.sendAvailabilityNotices().sent, off.__log.mails.length], [0, 0]);
    const dry = ctxWith({ settings: { member_emails: '' } });
    dry.sendAvailabilityNotices();
    const m = toOwner(dry)[0] || {};
    t.ok('blank is a dry run to the owner, marked with who it was for', /^\[DRY RUN to rita@x\.com\] Solaris is back/.test(m.subject || '') && toRita(dry).length === 0);
    t.ok('  ...under a dry key, so going live still sends the real one', /^dry\|CUS-0001\|available\|SFD-0100\|/.test(((dry.__store['Email Log'] || [])[0] || {}).send_key || ''));
    const noLog = ctxWith({ noLog: true });
    noLog.sendAvailabilityNotices();
    t.ok('no Email Log tab: nothing to the customer, the owner is told', toRita(noLog).length === 0 && toOwner(noLog).some((x) => /Email Log tab missing/.test(x.subject)));
    const failed = ctxWith();
    failed.sendMail_ = () => false;
    failed.sendAvailabilityNotices();
    t.eq('a failed send is not logged, so it retries', (failed.__store['Email Log'] || []).length, 0);
    const noReq = ctxWith();
    delete noReq.__store.Requests;
    t.eq('no Requests tab: quietly nothing', noReq.sendAvailabilityNotices().sent, 0);
  });

  // --- sent the moment a disc is put back --------------------------------
  block(() => {
    const out = { status: 'checked_out' };
    const close = ctxWith({ item: out, rentals: [{ rental_id: 'R9', customer_id: 'CUS-0002', item_id: 'SFD-0100', status: 'return_pending', notes: '' }] });
    close.doRentalClose({ rental_id: 'R9' });
    t.eq('waive & close puts it back and emails', toRita(close).length, 1);

    const charge = ctxWith({ item: out, rentals: [{ rental_id: 'R9', customer_id: 'CUS-0002', item_id: 'SFD-0100', status: 'return_pending',
      start_date: recent(3), return_date: recent(1), base_price: '3', base_paid_date: recent(3), extra_charged: '' }] });
    let reads = 0;
    const realRead = charge.sheetToObjects;
    charge.sheetToObjects = (tab) => { if (tab === 'Requests') reads++; return realRead(tab); };
    charge.doRentChargeRecorded({ rental_id: 'R9', amount_cents: 0, close: true });
    t.eq('charge & close puts it back but sends nothing (a 10s money call)', [charge.__store.Catalog[0].status, toRita(charge).length, reads], ['available', 0, 0]);
    charge.sendRentalReminders();
    t.eq('  ...the next daily run sends it', toRita(charge).length, 1);
    const still = ctxWith({ item: out, rentals: [{ rental_id: 'R9', customer_id: 'CUS-0002', item_id: 'SFD-0100', status: 'active',
      start_date: recent(10), base_price: '3', base_paid_date: recent(10), extra_charged: '' }] });
    still.doRentChargeRecorded({ rental_id: 'R9', amount_cents: 100 });
    t.eq('a sweep charge on a disc still out: nothing', toRita(still).length, 0);

    const scan = ctxWith({ item: { status: 'missing', in_rotation: 'FALSE' } });
    scan.doMarkItemActive({ item_id: 'SFD-0100', staff_pin: '1' });
    t.eq('the re-shelve scan emails', toRita(scan).length, 1);

    const kept = (reactivate) => {
      const c = ctxWith({ item: { status: 'sold', in_rotation: 'FALSE' }, rentals: [{ rental_id: 'R9', customer_id: 'CUS-0002',
        item_id: 'SFD-0100', status: 'paid_off', notes: '' }] });
      c.doProcessKeptReturn({ rental_id: 'R9', staff_pin: '1', reactivate });
      return toRita(c).length;
    };
    t.eq('a kept disc taken back into rotation emails', kept(true), 1);
    t.eq('  ...but not one left out of rotation', kept(false), 0);

    const boom = ctxWith({ item: out, rentals: [{ rental_id: 'R9', customer_id: 'CUS-0002', item_id: 'SFD-0100', status: 'return_pending', notes: '' }] });
    boom.sendAvailabilityNotices = () => { throw new Error('boom'); };
    let res = null;
    t.noThrow('a fault in the notices never fails the close', () => { res = boom.doRentalClose({ rental_id: 'R9' }); });
    t.ok('  ...the close still lands, and the owner is told', res && res.ok === true &&
      boom.__store.Catalog[0].status === 'available' && toOwner(boom).some((x) => /back-on-the-shelf emails failed/.test(x.subject)));

    const daily = ctxWith();
    daily.sendRentalReminders();
    t.eq('the daily trigger sends it too (backstop for sheet edits)', toRita(daily).length, 1);
  });

  // --- owner alerts --------------------------------------------------------
  block(() => {
    const ctx = ctxWith({ requests: [] });
    ctx.doMemberRequest({ token: 'cus_tok', type: 'title_request', text: 'The Thing (1982) 4K' });
    const m = toOwner(ctx)[0] || {};
    t.ok('a title request alerts the owner', /^SFD: title request: The Thing \(1982\) 4K$/.test(m.subject || ''));
    t.ok('  ...with who asked and what they typed', /Rita Hayworth \(CUS-0001, rita@x\.com\)/.test(m.body || '') && /The Thing \(1982\) 4K/.test(m.body || ''));
    ctx.doMemberRequest({ token: 'cus_tok', type: 'notify', item_id: 'SFD-0100' });
    const n = toOwner(ctx)[1] || {};
    t.ok('a NOTIFY ME alerts the owner, naming the title', /^SFD: notify request: Solaris$/.test(n.subject || '') && /emailed automatically/.test(n.body || ''));
    ctx.doMemberRequest({ token: 'cus_tok', type: 'star', item_id: 'SFD-0100' });
    ctx.doMemberRequest({ token: 'cus_tok', type: 'review', item_id: 'SFD-0100', text: 'great' });
    t.eq('stars and reviews do not', toOwner(ctx).length, 2);
    const quiet = ctxWith({ requests: [], settings: { owner_alerts: 'off' } });
    quiet.doMemberRequest({ token: 'cus_tok', type: 'title_request', text: 'x' });
    t.eq('owner_alerts off: no alert', toOwner(quiet).length, 0);
    const broken = ctxWith({ requests: [] });
    const realRead = broken.sheetToObjects;
    let calls = 0;
    broken.sheetToObjects = (tab) => { if (tab === 'Customers' && ++calls > 1) throw new Error('Service Spreadsheets timed out'); return realRead(tab); };
    let r = null;
    t.noThrow('a failing alert never fails the request', () => { r = broken.doMemberRequest({ token: 'cus_tok', type: 'title_request', text: 'x' }); });
    t.ok('  ...which still answers ok', r && r.ok === true);
  });
});
