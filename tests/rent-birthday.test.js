// rent.html's side of the birthday perks (added 2026-12-03): the
// Membership card asks for the birthday month once and then shows it, and
// the Includes lines name the perk. Also: a waiting promo credit is worded
// right for a member whose included free rental is still open (it is used
// after that free rental, not on the next one).
const path = require('path');
const { suite } = require('./lib/sandbox');
const { loadPage } = require('./lib/browser-stub');

const RENT = path.join(__dirname, '..', 'rent.html');
const text = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&middot;/g, '·').replace(/\s+/g, ' ');

function rig(over, mem) {
  const page = loadPage(RENT, '?token=cus_x');
  const ctx = page.ctx;
  ctx.token = 'cus_x';
  ctx.member = Object.assign({ customer_id: 'CUS-0001', comp: false, active: true, has_card: true, payment_status: 'ok',
    rentals: [], return_pending: [], all_open: [], rental_history: [], free_rental_credits: 0, promo_redeemed: true,
    membership: Object.assign({ tier: 'matinee', tier_status: 'active', benefits: true, slots: 3, free_slots: 1,
      discount_cents: 50, vault: true }, mem) }, over);
  ctx.reportClientError = () => {}; ctx.appBusy = () => {};
  ctx.__timers(true);
  const el = (id) => ctx.document.getElementById(id);
  return { ctx, el };
}

module.exports = async () => suite('rent.html: birthday month', async (t) => {
  try {
    const r = rig({});
    t.ok('Matinee\'s Includes line names the birthday treat, the Vault still last',
      / · a free popcorn and candy in your birthday month · the Vault$/.test(text(r.ctx.tierPerksText_({ slots: 3, free_slots: 1, discount_cents: 50, vault: true }, 'matinee')).trim()));
    t.ok('Double Feature\'s too', /member events plus a guest · a free popcorn and candy in your birthday month/.test(text(r.ctx.tierPerksText_({ slots: 4, free_slots: 2, discount_cents: 100, vault: true }, 'double_feature'))));
    t.ok('Admit One gets the same treat', /a free popcorn and candy in your birthday month/.test(text(r.ctx.tierPerksText_({ slots: 3, free_slots: 0, discount_cents: 50, vault: false }, 'supporting_cast'))));

    const old = rig({});
    old.ctx.renderMembershipCard();
    t.ok('an older backend without the field: no birthday row', !/Birthday month/.test(old.el('membershipBody').innerHTML));
    const unset = rig({ birth_month: null });
    unset.ctx.renderMembershipCard();
    const u = unset.el('membershipBody').innerHTML;
    t.ok('not set yet: a month picker and SAVE', /id="birthMonthSel"/.test(u) && /saveBirthMonth/.test(u) && /<option value="12">December<\/option>/.test(u));
    t.ok('  ...saying what it is for and that it is set once', /A popcorn and a candy from the snack shelf, on us, that month/.test(u) && /Set it once/.test(u));
    const a1 = rig({ birth_month: null }, { tier: 'supporting_cast', free_slots: 0, vault: false });
    a1.ctx.renderMembershipCard();
    t.ok('Admit One is told about the same treat', /A popcorn and a candy from the snack shelf, on us, that month/.test(a1.el('membershipBody').innerHTML));
    const set = rig({ birth_month: 3 });
    set.ctx.renderMembershipCard();
    const sh = text(set.el('membershipBody').innerHTML);
    t.ok('set: shows the month, no picker', /Birthday month March/.test(sh) && !/birthMonthSel/.test(set.el('membershipBody').innerHTML));

    // Saving.
    const s = rig({ birth_month: null, free_rental_credits: 0 });
    s.ctx.renderMembershipCard();
    let sent = null;
    s.ctx.fetchWithTimeout = (url, opts) => { sent = JSON.parse(opts.body); return Promise.resolve({ json: () => Promise.resolve({ ok: true, birth_month: 3, perk_sent: true }) }); };
    s.el('birthMonthSel').value = '';
    await s.ctx.saveBirthMonth(s.el('birthMonthBtn'));
    t.ok('nothing picked: asks for a month, sends nothing', sent === null && /Pick a month first/.test(s.el('birthMonthMsg').innerHTML));
    s.el('birthMonthSel').value = '3';
    await s.ctx.saveBirthMonth(s.el('birthMonthBtn'));
    t.eq('saving posts the month with the token', sent && [sent.action, sent.token, sent.birth_month], ['set_birth_month', 'cus_x', '3']);
    t.eq('  ...the card now shows it', [s.ctx.member.birth_month, /Birthday month March/.test(text(s.el('membershipBody').innerHTML))], [3, true]);
    t.ok('  ...and an email sent now is mentioned', /Happy birthday month/.test(s.el('membershipAlert').innerHTML) && /emailed/.test(s.el('membershipAlert').innerHTML));

    const q = rig({ birth_month: null });
    q.ctx.renderMembershipCard();
    q.ctx.fetchWithTimeout = () => Promise.resolve({ json: () => Promise.resolve({ ok: true, birth_month: 7, perk_sent: false }) });
    q.el('birthMonthSel').value = '7';
    q.el('membershipAlert').innerHTML = '';
    await q.ctx.saveBirthMonth(q.el('birthMonthBtn'));
    t.ok('saved outside that month: no birthday banner', q.ctx.member.birth_month === 7 && !/Happy birthday/.test(q.el('membershipAlert').innerHTML));

    const f = rig({ birth_month: null });
    f.ctx.renderMembershipCard();
    f.ctx.fetchWithTimeout = () => Promise.resolve({ json: () => Promise.resolve({ ok: false, error: 'Your birthday month is <b>already</b> set.' }) });
    f.el('birthMonthSel').value = '4';
    await f.ctx.saveBirthMonth(f.el('birthMonthBtn'));
    t.ok('a refusal is shown, escaped, and SAVE comes back', /already/.test(f.el('birthMonthMsg').innerHTML) && !/<b>already<\/b>/.test(f.el('birthMonthMsg').innerHTML) &&
      f.el('birthMonthBtn').textContent === 'SAVE' && f.ctx.member.birth_month === null);

    // A waiting credit.
    const w = rig({ free_rental_credits: 1, birth_month: 3 });
    w.ctx.renderPromoSection();
    t.ok('a member with an included free rental open: the credit waits, and it says so', /free rental waiting/.test(w.el('freeCreditBanner').innerHTML) &&
      !/past 7 days/.test(w.el('freeCreditBanner').innerHTML));
    const busy = rig({ free_rental_credits: 1, rentals: [{ rental_id: 'R1', slot_type: 'free' }] });
    busy.ctx.renderPromoSection();
    t.ok('included free rental in use: the next rental is free', /Your next rental is free!/.test(busy.el('freeCreditBanner').innerHTML));
    const free = rig({ free_rental_credits: 1, membership: { tier: 'none' } });
    free.ctx.renderPromoSection();
    t.ok('a free account: unchanged', /Your next rental is free!/.test(free.el('freeCreditBanner').innerHTML));
  } catch (e) { t.ok('birthday case threw unexpectedly: ' + e.message, false); }
});
