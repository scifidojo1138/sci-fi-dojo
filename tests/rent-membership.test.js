// rent.html's side of paid memberships, Phase 1 (2026-12-01). The backend
// decides slots and prices; the app only predicts them for the item-confirm
// card and must never quote a member's free-slot rental as "$2/day" or as a
// promo credit. Drives the real page functions through the browser stub,
// since the wording lives in the code paths, not the markup.
const path = require('path');
const { suite } = require('./lib/sandbox');
const { loadPage } = require('./lib/browser-stub');

const RENT = path.join(__dirname, '..', 'rent.html');
const text = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/&middot;/g, '·').replace(/&bull;/g, '•');

const MATINEE = { tier: 'matinee', tier_status: 'active', benefits: true, founding: true,
  member_since: '2026-12-01', slots: 3, free_slots: 1, free_slots_used: 0, discount_cents: 50,
  keep_days: 30, weekly_cents: 500 };
const ITEM = { item_id: 'SFD-0100', title: 'Alien', format: 'DVD', status: 'available',
  collection: 'general', rental_price: 3, cap_cents: 2500 };

function rig(m, over) {
  const page = loadPage(RENT, '?token=cus_x');
  const ctx = page.ctx;
  ctx.token = 'cus_x';
  ctx.member = Object.assign({ customer_id: 'CUS-0001', display_name: 'Rita', comp: false, active: true,
    has_card: true, payment_status: 'ok', rentals: [], return_pending: [], all_open: [], rental_history: [],
    rental_limit: 3, promo_redeemed: true, free_rental_credits: 0, membership: m || { tier: 'none' } }, over);
  ctx.catalogByIdCache = { 'SFD-0100': Object.assign({}, ITEM), 'SFD-0200': Object.assign({}, ITEM, { item_id: 'SFD-0200', rental_price: 5, cap_cents: 3000 }) };
  ctx.catalogStatus = 'ready';
  ctx.MEMBERSHIPS_OPEN = true;
  ctx.reportClientError = () => {};
  ctx.appBusy = () => {};
  return { page, ctx, els: page.els };
}
const confirm = (r, code) => { r.ctx.lookupItem(code || 'SFD-0100'); return text(r.els.itemConfirmArea.innerHTML); };
const freeRental = (id) => ({ rental_id: id || 'R1', item_id: 'SFD-0300', title: 'Aliens', status: 'active',
  start_date: '2026-12-01T17:00:00Z', days_out: 1, owed_total: 0, paid: 0, cap: 2500, slot_type: 'free',
  fee_mode: 'weekly', weekly_cents: 500 });

module.exports = () => suite('rent.html: memberships', (t) => {
  const block = (fn) => {
    try { fn(); } catch (e) { t.ok('case threw unexpectedly: ' + e.message, false); }
  };

  // --- what the app predicts rent_start will pick ---------------------------
  block(() => {
    const r = rig(MATINEE);
    t.eq('an active Matinee member with nothing out gets the free slot', r.ctx.nextSlot_(), 'free');
    r.ctx.member.rentals = [freeRental()];
    t.eq('  ...and a paid slot once it is in use', r.ctx.nextSlot_(), 'paid');
    t.eq('a free account is never a member', rig().ctx.nextSlot_(), 'none');
    t.eq('a paused member rents like a free account', rig(Object.assign({}, MATINEE, { tier_status: 'paused', benefits: false })).ctx.nextSlot_(), 'none');
    t.eq('past_due inside the grace keeps the slots', rig(Object.assign({}, MATINEE, { tier_status: 'past_due', benefits: true })).ctx.nextSlot_(), 'free');
    t.eq('comp is never a member, whatever is written on it', rig(MATINEE, { comp: true }).ctx.nextSlot_(), 'none');
    // An older backend sends no membership at all.
    const old = rig(); delete old.ctx.member.membership;
    t.eq('a backend without the field reads as a free account', old.ctx.nextSlot_(), 'none');
  });

  // --- the item-confirm card -------------------------------------------------
  block(() => {
    const r = rig(MATINEE);
    const c = confirm(r);
    t.ok('free slot: "Included with your Matinee membership"', /Included\s*with your Matinee membership/.test(c));
    t.ok('  ...30 days with no extended fee, then $5 per week', /up to 30 days with no extended fee\. After that, \$5 per week plus tax/.test(c));
    t.ok('  ...capped at the title\'s maximum', /up to \$25 plus tax max total/.test(c));
    t.ok('  ...never the $2/day pitch', !/\/day/.test(c));
    t.ok('  ...never a reminder-email promise (free slots get none)', !/reminder/.test(c));
    t.eq('  ...and selects a $0 free slot', [r.ctx.rentSelection.base_cents, r.ctx.rentSelection.slot], [0, 'free']);
    t.eq('  ...with a button that does not name Stripe', r.els.checkoutSubmitBtn.textContent, 'CONFIRM MEMBER RENTAL');
    r.ctx.member.has_card = false;
    confirm(r);
    t.eq('  ...even with no card on file', r.els.checkoutSubmitBtn.textContent, 'CONFIRM MEMBER RENTAL');
  });
  block(() => {
    const r = rig(MATINEE, { free_rental_credits: 1, free_rental_ready: true });
    confirm(r);
    t.eq('a free slot never spends a promo credit', [r.ctx.rentSelection.slot, r.ctx.rentSelection.base_cents], ['free', 0]);
    t.ok('  ...and is not worded as one', !/promo credit/.test(text(r.els.itemConfirmArea.innerHTML)));
  });
  block(() => {
    const r = rig(MATINEE, { rentals: [freeRental()] });
    const c = confirm(r);
    t.eq('paid slot: $0.50 off $3 is $2.50', r.ctx.rentSelection.base_cents, 250);
    t.ok('  ...shown against the full price', /\$3\s*\$2\.50/.test(c));
    t.ok('  ...and named as the member price', /Your Matinee price: \$0\.50 off/.test(c));
    t.eq('  ...on the PAY button', r.els.checkoutSubmitBtn.textContent, 'PAY $2.50 & RENT');
  });
  block(() => {
    const dbl = Object.assign({}, MATINEE, { tier: 'double_feature', slots: 4, free_slots: 2, discount_cents: 100 });
    const r = rig(dbl, { rentals: [freeRental('R1'), freeRental('R2')] });
    confirm(r, 'SFD-0200');
    t.eq('Double Feature: $1 off a $5 box set is $4', r.ctx.rentSelection.base_cents, 400);
  });
  block(() => {
    const dbl = Object.assign({}, MATINEE, { tier: 'double_feature', slots: 4, free_slots: 2, discount_cents: 100 });
    const r = rig(dbl, { rentals: [freeRental('R1'), freeRental('R2')] });
    r.ctx.catalogByIdCache['SFD-0100'].rental_price = 1.5;
    confirm(r);
    t.eq('the app never quotes below $1 ($1.50 - $1 shows $1, as the backend charges)', r.ctx.rentSelection.base_cents, 100);
  });
  block(() => {
    // Store-wide promo already at $2: below the member's $2.50, so it wins
    // and the member line is not shown. Never both.
    const r = rig(MATINEE, { rentals: [freeRental()] });
    Object.assign(r.ctx.catalogByIdCache['SFD-0100'], { rental_price: 2, rental_price_was: 3 });
    const c = confirm(r);
    t.eq('a cheaper store promo wins over the member discount', r.ctx.rentSelection.base_cents, 200);
    t.ok('  ...without claiming the member price', !/Matinee price/.test(c));
    // Promo at $2.90: the member's $2.50 off the FULL $3 wins, not $0.50 off $2.90.
    const r2 = rig(MATINEE, { rentals: [freeRental()] });
    Object.assign(r2.ctx.catalogByIdCache['SFD-0100'], { rental_price: 2.9, rental_price_was: 3 });
    confirm(r2);
    t.eq('  ...and a smaller promo loses to it, with no stacking', r2.ctx.rentSelection.base_cents, 250);
  });
  block(() => {
    const sc = { tier: 'supporting_cast', tier_status: 'active', benefits: true, founding: false, slots: 3,
      free_slots: 0, free_slots_used: 0, discount_cents: 50, keep_days: 30, weekly_cents: 500 };
    const r = rig(sc);
    t.eq('Admit One never predicts a free slot', r.ctx.nextSlot_(), 'paid');
    const c = confirm(r);
    t.eq('  ...$0.50 off from the first rental', r.ctx.rentSelection.base_cents, 250);
    t.ok('  ...named as the Admit One price', /Your Admit One price: \$0\.50 off/.test(c));
    t.ok('  ...and never "Included"', !/Included/.test(c));
    r.ctx.renderMembershipCard();
    const card = text(r.els.membershipBody.innerHTML);
    t.ok('  ...its card says $0.50 off every rental, with no free-rental line', /\$0\.50 off every rental/.test(card) && !/Free rentals/.test(card) && !/free rental/.test(card));
  });
  block(() => {
    const r = rig();
    const c = confirm(r);
    t.eq('a free account is priced exactly as before', [r.ctx.rentSelection.base_cents, r.ctx.rentSelection.slot], [300, 'none']);
    t.ok('  ...with the usual pitch', /Keep it longer for just \$1\/day/.test(c));
    const nudge = 'This rental is free with a Matinee or Double Feature membership. See memberships';
    t.ok('  ...with the one membership line (2026-12-11)', c.indexOf(nudge) !== -1);
    t.ok('  ...and no other member wording', !/member|Matinee/i.test(c.replace(nudge, '')));
  });

  // --- after renting ---------------------------------------------------------
  block(() => {
    const r = rig(MATINEE);
    r.ctx.rentSelection = { item_id: 'SFD-0100', title: 'Alien', base_cents: 0, cap_cents: 2500, slot: 'free' };
    let shown = null;
    r.ctx.showSuccess = (k, title, msg, rows) => { shown = { msg, rows }; };
    r.ctx.renderRentalTicket = () => {};
    r.ctx.celebrateRent_('R9', true, 'free');
    const rows = Object.fromEntries(shown.rows.map((x) => [x.k, x.v]));
    t.eq('the success screen calls it a member rental', rows.CHARGED, 'Included with your Matinee membership');
    t.ok('  ...not a promo credit', !/promo/i.test(JSON.stringify(shown)));
    t.ok('  ...with the weekly terms', /No extended fee for 30 days, then \$5 per week plus tax, up to \$25/.test(rows['KEEP IT LONGER']));
  });
  block(() => {
    const r = rig(MATINEE, { rentals: [freeRental()] });
    r.ctx.member.all_open = r.ctx.member.rentals;
    let shown = null;
    r.ctx.showSuccess = (k, title, msg, rows) => { shown = rows; };
    r.ctx.renderRentalTicket = () => {};
    r.ctx.showRentalReceipt('R1');
    const rows = Object.fromEntries(shown.map((x) => [x.k, x.v]));
    t.eq('the receipt says KEEP UNTIL, 30 days out', [rows['KEEP UNTIL'], 'DUE BACK' in rows], ['Dec 31', false]);
    t.eq('  ...names it a member free rental', rows.RENTAL, 'Member free rental');
    t.eq('  ...and owes nothing yet', rows['PAID SO FAR'], 'Nothing yet');
    t.ok('  ...weekly terms, not a day rate', /per week/.test(rows['KEEP IT LONGER']) && !/\/day/.test(rows['KEEP IT LONGER']));
  });
  block(() => {
    const r = rig(MATINEE, { rentals: [freeRental()] });
    r.ctx.renderCurrentRentals();
    const c = text(r.els.currentRentals.innerHTML);
    t.ok('the dashboard card says Keep until, not Due back', /Keep until Dec 31/.test(c) && !/Due back/.test(c));
    t.ok('  ...and never a day rate', !/\/day/.test(c));
    const paid = rig(MATINEE, { rentals: [Object.assign(freeRental(), { slot_type: 'paid', daily: 200 })] });
    paid.ctx.renderCurrentRentals();
    t.ok('a paid-slot rental keeps the 7-day wording', /Due back Dec 8/.test(text(paid.els.currentRentals.innerHTML)));
  });

  // --- the Account screen -------------------------------------------------------
  block(() => {
    const r = rig(MATINEE);
    r.ctx.renderMembershipCard();
    const c = text(r.els.membershipBody.innerHTML);
    t.ok('a member sees their tier and founding status', /Matinee/.test(c) && /Founding member/.test(c));
    t.ok('  ...what it includes', /3 discs at a time\s*1 free rental out at once, kept up to 30 days\s*\$0\.50 off every other rental\s*member events/.test(c) && /<li>/.test(r.els.membershipBody.innerHTML));
    t.ok('  ...and a Double Feature member is told about the guest', /member events plus a guest/.test(text((() => { const d = rig(Object.assign({}, MATINEE, { tier: 'double_feature', slots: 4, free_slots: 2, discount_cents: 100 })); d.ctx.renderMembershipCard(); return d.els.membershipBody.innerHTML; })())));
    t.ok('  ...and MANAGE MEMBERSHIP', /MANAGE MEMBERSHIP/.test(c));
    t.ok('  ...and how member events work (RSVP by replying)', /Member events are announced by email\. Reply to the invite to RSVP\./.test(c));
    t.ok('  ...and the Pause option (or what unlocks it)', /PAUSE MEMBERSHIP|once your discs are returned/.test(c));
    t.ok('  ...and no Join button', !/JOIN/.test(c));
  });
  block(() => {
    const r = rig(Object.assign({}, MATINEE, { tier_status: 'past_due', benefits: true }));
    r.ctx.renderMembershipCard();
    t.ok('past_due points at Manage Membership', /Update your payment in Manage Membership/.test(text(r.els.membershipBody.innerHTML)));
  });
  block(() => {
    const r = rig();
    r.ctx.membershipAvail = { ok: true, phase: 'founding', supporting_cast: 'open', matinee: 'open', double_feature: 'closed', keep_days: 30, weekly_cents: 500,
      tiers: { supporting_cast: { price_cents: 400, slots: 3, free_slots: 0, discount_cents: 50, founding_price: false },
               matinee: { price_cents: 800, slots: 3, free_slots: 1, discount_cents: 50, founding_price: true },
               double_feature: { price_cents: 1400, slots: 4, free_slots: 2, discount_cents: 100, founding_price: true } } };
    r.ctx.renderMembershipCard();
    const c = text(r.els.membershipBody.innerHTML);
    t.ok('Admit One is offered last at $4, after Matinee and Double Feature', c.indexOf('Admit One$4/month') !== -1 &&
      c.indexOf('Matinee$8/month') < c.indexOf('Double Feature$14/month') && c.indexOf('Double Feature$14/month') < c.indexOf('Admit One$4'));
    t.ok('  ...set apart under its own lead-in', /Here for the events\? Help keep physical media alive in Belmar with Admit One\./.test(c) &&
      c.indexOf('Here for the events') > c.indexOf('JOIN DOUBLE FEATURE') && c.indexOf('Here for the events') < c.indexOf('Admit One$4'));
    t.ok('  ...and the intro calls Matinee and Double Feature the main memberships', /Matinee and Double Feature are the main memberships/.test(c));
    t.ok('  ...with JOIN ADMIT ONE', /JOIN ADMIT ONE/.test(c));
    t.ok('  ...and never the old name', !/Supporting Cast/i.test(c));
    const scLine = c.slice(c.indexOf('Admit One$'), c.indexOf('JOIN ADMIT ONE'));
    t.ok('  ...no founding label on it, and its tagline', !/founding/.test(scLine) && /Member-only event access, and your support keeps physical media alive in Belmar\./.test(scLine));
    t.ok('a free account sees both tiers with their prices', /Matinee\$8\/month/.test(c) && /Double Feature\$14\/month/.test(c));
    t.ok('  ...each labelled plus tax', /Admit One\$4\/month plus tax/.test(c) && /Matinee\$8\/month plus tax/.test(c) && /Double Feature\$14\/month plus tax/.test(c));
    t.ok('  ...the founding label', /founding member price, locked in for your first year/.test(c));
    t.ok('  ...JOIN for an open tier', /JOIN MATINEE/.test(c));
    t.ok('  ...and "Full right now" for a closed one, with no button', /Full right now/.test(c) && !/JOIN DOUBLE FEATURE/.test(c));
  });
  block(() => {
    const r = rig();
    r.ctx.MEMBERSHIPS_OPEN = false;
    r.ctx.renderMembershipCard();
    t.eq('with sign-ups switched off, a free account sees no membership card', r.els.membershipCard.style.display, 'none');
    const m = rig(MATINEE);
    m.ctx.MEMBERSHIPS_OPEN = false;
    m.ctx.renderMembershipCard();
    t.ok('  ...but a member still sees theirs, with MANAGE', m.els.membershipCard.style.display === '' && /MANAGE MEMBERSHIP/.test(m.els.membershipBody.innerHTML));
    t.eq('sign-ups ship open (2026-12-01)', loadPage(RENT, '?token=cus_x').ctx.MEMBERSHIPS_OPEN, true);
  });
  block(() => {
    const r = rig(MATINEE, { comp: true });
    r.ctx.renderMembershipCard();
    t.eq('staff accounts never see the membership card', r.els.membershipCard.style.display, 'none');
  });

  // --- copy rules: no em or en dashes, no emojis in anything new -------------------
  block(() => {
    const src = require('fs').readFileSync(RENT, 'utf8');
    const start = src.indexOf('// MEMBERSHIP: join and manage');
    const end = src.indexOf('// CLIENT ERROR REPORTING', start);
    const chunk = src.slice(start, end) + src.slice(src.indexOf('// MEMBERSHIPS (Phase 1'), src.indexOf('function rentalDueLabel_'));
    t.ok('the membership code has no em or en dashes', !/[–—]|&mdash;|&ndash;/.test(chunk));
  });

  // --- the 7-day return clock ------------------------------------------------
  block(() => {
    const ENDED = Object.assign({}, MATINEE, { tier_status: 'ended', benefits: false, return_deadline: '2026-12-08' });
    const r = rig(ENDED, { rentals: [freeRental()] });
    r.ctx.renderMembershipCard();
    const c = text(r.els.membershipBody.innerHTML);
    t.ok('an ended member with a free rental out is told the return date', /return your included free rental by Dec 8, 2026/i.test(c));
    t.ok('  ...and what happens after it, in plain terms', /charged its maximum charge, less anything already paid, and is yours to keep/.test(c));
    t.ok('  ...never "replacement cost" or "late fee"', !/replacement cost|late fee/i.test(c));
    t.eq('  ...the rental reads Return by, not Keep until', r.ctx.rentalDueLabel_(freeRental()), 'Return by Dec 8');
    const two = rig(ENDED, { rentals: [freeRental('R1'), freeRental('R2')] });
    two.ctx.renderMembershipCard();
    t.ok('  ...two out says rentals', /free rentals by/.test(text(two.els.membershipBody.innerHTML)));

    const none = rig(ENDED, { rentals: [] });
    none.ctx.renderMembershipCard();
    t.ok('nothing out: no notice', !/return your/i.test(text(none.els.membershipBody.innerHTML)));
    const paidOnly = rig(ENDED, { rentals: [Object.assign(freeRental(), { slot_type: 'paid' })] });
    paidOnly.ctx.renderMembershipCard();
    t.ok('only a paid rental out: no notice (free rentals only)', !/return your/i.test(text(paidOnly.els.membershipBody.innerHTML)));

    const grace = rig(Object.assign({}, MATINEE, { tier_status: 'past_due', benefits: true, return_deadline: '2026-12-08' }), { rentals: [freeRental()] });
    t.eq('inside the payment grace a free rental still reads Keep until', /^Keep until/.test(grace.ctx.rentalDueLabel_(freeRental())), true);
    const lapsed = rig(Object.assign({}, MATINEE, { tier_status: 'past_due', benefits: false, return_deadline: '2026-12-11' }), { rentals: [freeRental()] });
    lapsed.ctx.renderMembershipCard();
    t.ok('past the grace the member card shows the notice', /by Dec 11, 2026/.test(text(lapsed.els.membershipBody.innerHTML)));

    const shut = rig(ENDED, { rentals: [freeRental()] });
    shut.ctx.MEMBERSHIPS_OPEN = false;
    shut.ctx.renderMembershipCard();
    t.ok('the notice shows even with sign-ups closed', shut.els.membershipCard.style.display !== 'none' && /by Dec 8, 2026/.test(text(shut.els.membershipBody.innerHTML)));
    const paused = rig(ENDED, { active: false, rentals: [freeRental()] });
    paused.ctx.renderMembershipCard();
    t.ok('  ...and on an account that is not active', /by Dec 8, 2026/.test(text(paused.els.membershipBody.innerHTML)));
    t.eq('an active member never sees a deadline', rig(Object.assign({}, MATINEE, { return_deadline: '2026-12-08' })).ctx.memberReturnDeadline_(), '');
  });
});

// Async: the Join button's answers.
const joinSuite = () => suite('rent.html: joining a membership', async (t) => {
  const run = async (reply) => {
    const r = rig();
    r.ctx.__timers(true);
    r.ctx.membershipAvail = { ok: true, phase: 'founding', matinee: 'open', double_feature: 'open',
      tiers: { matinee: { price_cents: 800, slots: 3, free_slots: 1, discount_cents: 50 },
               double_feature: { price_cents: 1400, slots: 4, free_slots: 2, discount_cents: 100 } } };
    let sent = null;
    r.ctx.fetchWithTimeout = (url, o) => { sent = { url, body: JSON.parse(o.body) }; return Promise.resolve({ json: () => Promise.resolve(reply) }); };
    r.ctx.refreshAfterRent = async () => {};
    r.ctx.renderMembershipCard();
    const btn = { dataset: { tier: 'matinee' }, textContent: 'JOIN MATINEE', disabled: false };
    await r.ctx.goJoinMembership(btn);
    return { r, sent, btn };
  };
  try {
    const ok = await run({ ok: true, url: 'https://checkout.stripe.com/x' });
    t.eq('JOIN posts the token and tier to membership-checkout',
      [/\/membership-checkout$/.test(ok.sent.url), ok.sent.body], [true, { token: 'cus_x', tier: 'matinee' }]);
    t.eq('  ...and goes to Stripe', ok.r.ctx.window.location.href, 'https://checkout.stripe.com/x');
    const full = await run({ ok: false, code: 'tier_full', error: 'Full' });
    t.ok('tier_full says so and that nothing was charged', /just filled up\. Nothing was charged/.test(text(full.r.els.membershipAlert.innerHTML)));
    t.ok('  ...and the tier shows as full', /Full right now/.test(text(full.r.els.membershipBody.innerHTML)));
    const err = await run({ ok: false, error: 'Stripe is down' });
    t.ok('any other refusal shows the reason and that nothing was charged',
      /Could not open checkout\. Nothing was charged\. Stripe is down/.test(text(err.r.els.membershipAlert.innerHTML)));
    t.eq('  ...and gives the button back', [err.btn.disabled, err.btn.textContent], [false, 'JOIN MATINEE']);
  } catch (e) { t.ok('join case threw unexpectedly: ' + e.message, false); }
});

// The tester switch was removed on 2026-12-01 once onboarding went live:
// &memberships=test must do nothing, and every membership call goes to
// production.
const testerSuite = () => suite('rent.html: membership calls go to production', async (t) => {
  try {
    const plain = loadPage(RENT, '?token=cus_x').ctx;
    const test = loadPage(RENT, '?token=cus_x&memberships=test');
    const ctx = test.ctx;
    t.ok('the tester switch is gone', typeof ctx.MEMBERSHIPS_TEST_MODE === 'undefined' && typeof ctx.testModeNote_ === 'undefined');
    t.eq('  ...&memberships=test leaves the URLs alone', [ctx.MEMBERSHIP_CHECKOUT_FN, ctx.MEMBERSHIP_PORTAL_FN], [plain.MEMBERSHIP_CHECKOUT_FN, plain.MEMBERSHIP_PORTAL_FN]);
    t.eq('  ...which are the production functions', [ctx.MEMBERSHIP_CHECKOUT_FN, ctx.MEMBERSHIP_PORTAL_FN],
      [ctx.RENTAL_FN_BASE + '/membership-checkout', ctx.RENTAL_FN_BASE + '/membership-portal']);
    t.ok('  ...and no branch deploy is named anywhere in the page', !/claude-sfd-onboarding-repo/.test(require('fs').readFileSync(RENT, 'utf8')));

    ctx.token = 'cus_x';
    ctx.member = { customer_id: 'CUS-0001', comp: false, active: true, rentals: [], membership: { tier: 'none' } };
    ctx.renderMembershipCard();
    t.ok('&memberships=test changes nothing: the card shows the normal Join options', !/TEST MODE/.test(test.els.membershipBody.innerHTML || ''));

    // Both membership calls wait at least 30s, not the shared 20s.
    ctx.__timers(true);
    ctx.reportClientError = () => {}; ctx.appBusy = () => {};
    let waits = [];
    ctx.fetchWithTimeout = (url, o, ms) => { waits.push([url, ms]); return Promise.resolve({ json: () => Promise.resolve({ ok: true, url: 'https://x' }) }); };
    await ctx.goJoinMembership({ dataset: { tier: 'matinee' }, textContent: 'JOIN MATINEE', disabled: false });
    await ctx.goMembershipPortal({ textContent: 'MANAGE MEMBERSHIP', setAttribute() {}, removeAttribute() {} });
    t.ok('membership checkout and portal each wait at least 30s, at production',
      waits.length === 2 && waits.every((w) => w[1] >= 30000) &&
      waits[0][0] === ctx.MEMBERSHIP_CHECKOUT_FN && waits[1][0] === ctx.MEMBERSHIP_PORTAL_FN);
  } catch (e) { t.ok('production case threw unexpectedly: ' + e.message, false); }
});

// Pause: shown only to an active member with nothing out.
const pauseSuite = () => suite('rent.html: pause membership', async (t) => {
  try {
    const cardFor = (search, m, over) => {
      const page = loadPage(RENT, search);
      const ctx = page.ctx;
      ctx.token = 'cus_x';
      ctx.member = Object.assign({ customer_id: 'CUS-0001', comp: false, active: true, rentals: [], return_pending: [],
        membership: Object.assign({}, MATINEE, m) }, over);
      ctx.reportClientError = () => {}; ctx.appBusy = () => {};
      ctx.renderMembershipCard();
      return { page, ctx, c: text(page.els.membershipBody.innerHTML) };
    };
    const on = cardFor('?token=cus_x');
    t.ok('an active member with nothing out sees PAUSE MEMBERSHIP', /PAUSE MEMBERSHIP/.test(on.c));
    t.ok('  ...with the 1 to 3 months note, starting when the paid month ends', /Pause for 1, 2 or 3 months, starting when your paid month ends\. Your spot is kept\./.test(on.c));
    const out = cardFor('?token=cus_x', {}, { rentals: [{ rental_id: 'R1', slot_type: 'free' }] });
    t.ok('a disc out: no button, but says what unlocks it', !/PAUSE MEMBERSHIP/.test(out.c) && /once your discs are returned/.test(out.c));
    const bin = cardFor('?token=cus_x', {}, { return_pending: [{ rental_id: 'R2' }] });
    t.ok('  ...a disc in the return bin counts as out too', !/PAUSE MEMBERSHIP/.test(bin.c));
    const paused = cardFor('?token=cus_x', { tier_status: 'paused', benefits: false });
    t.ok('a paused member gets no Pause button', !/PAUSE MEMBERSHIP/.test(paused.c));
    t.ok('  ...nor the member events line (no benefits while paused)', !/Member events are announced/.test(paused.c));

    const run = async (reply) => {
      const r = cardFor('?token=cus_x');
      r.ctx.__timers(true);
      let sent = null;
      r.ctx.fetchWithTimeout = (url, o, ms) => { sent = { url, body: JSON.parse(o.body), ms }; return Promise.resolve({ json: () => Promise.resolve(reply) }); };
      const el = { textContent: 'PAUSE MEMBERSHIP', setAttribute() {}, removeAttribute() {} };
      await r.ctx.goPauseMembership(el);
      return { r, sent, el };
    };
    const ok = await run({ ok: true, url: 'https://billing.stripe.com/p' });
    t.eq('PAUSE posts the token with intent pause to the portal function',
      [ok.sent.url, ok.sent.body], [ok.r.ctx.MEMBERSHIP_PORTAL_FN, { token: 'cus_x', intent: 'pause' }]);
    t.ok('  ...waits at least 30s', ok.sent.ms >= 30000);
    t.eq('  ...and opens the Stripe pause page', ok.r.ctx.window.location.href, 'https://billing.stripe.com/p');
    const no = await run({ ok: false, code: 'cannot_pause', error: 'Discs out' });
    t.ok('cannot_pause gets our wording, not an error', /You can pause once every disc you have out is returned/.test(text(no.r.page.els.membershipAlert.innerHTML)));
    t.eq('  ...and gives the button back', no.el.textContent, 'PAUSE MEMBERSHIP');
    const bad = await run({ ok: false, error: 'Stripe is down' });
    t.ok('any other failure says nothing has changed', /Could not open the pause page\. Nothing has changed\. Stripe is down/.test(text(bad.r.page.els.membershipAlert.innerHTML)));
  } catch (e) { t.ok('pause case threw unexpectedly: ' + e.message, false); }
});

const sync = module.exports;
module.exports = async () => {
  const a = sync(); const b = await joinSuite(); const c = await testerSuite(); const d = await pauseSuite();
  return { pass: a.pass + b.pass + c.pass + d.pass, failures: a.failures.concat(b.failures, c.failures, d.failures) };
};
