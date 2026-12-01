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
    t.ok('  ...and no member wording', !/member|Matinee/i.test(c));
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
    t.ok('  ...what it includes', /3 discs at a time · 1 free rental out at once, kept up to 30 days · \$0\.50 off every other rental/.test(c));
    t.ok('  ...and MANAGE MEMBERSHIP', /MANAGE MEMBERSHIP/.test(c));
    t.ok('  ...and no Pause button (not wired yet)', !/PAUSE/i.test(c));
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
    t.ok('Admit One is offered first at $4', c.indexOf('Admit One$4/month') !== -1 && c.indexOf('Admit One$4') < c.indexOf('Matinee$8/month'));
    t.ok('  ...with JOIN ADMIT ONE', /JOIN ADMIT ONE/.test(c));
    t.ok('  ...and never the old name', !/Supporting Cast/i.test(c));
    const scLine = c.slice(c.indexOf('Admit One$'), c.indexOf('JOIN ADMIT ONE'));
    t.ok('  ...no founding label on it, and its tagline', !/founding/.test(scLine) && /Back the shop\. Your seat at every movie night\./.test(scLine));
    t.ok('a free account sees both tiers with their prices', /Matinee\$8\/month/.test(c) && /Double Feature\$14\/month/.test(c));
    t.ok('  ...each labelled plus tax', /Admit One\$4\/month plus tax/.test(c) && /Matinee\$8\/month plus tax/.test(c) && /Double Feature\$14\/month plus tax/.test(c));
    t.ok('  ...the founding label', /founding member price/.test(c));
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
    t.eq('the switch ships off', loadPage(RENT, '?token=cus_x').ctx.MEMBERSHIPS_OPEN, false);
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

// The tester switch: &memberships=test shows Join and points ONLY the
// membership calls at onboarding's test-mode branch deploy.
const testerSuite = () => suite('rent.html: membership tester switch', async (t) => {
  try {
    const BRANCH = 'https://claude-sfd-onboarding-repo-sz0ct9--scifidojo-onboarding.netlify.app/.netlify/functions';
    const plain = loadPage(RENT, '?token=cus_x').ctx;
    t.eq('without the switch, sign-ups stay closed', [plain.MEMBERSHIPS_OPEN, plain.MEMBERSHIPS_TEST_MODE], [false, false]);
    t.ok('  ...and membership calls go to production', plain.MEMBERSHIP_CHECKOUT_FN.indexOf(BRANCH) === -1 && /\/membership-checkout$/.test(plain.MEMBERSHIP_CHECKOUT_FN));
    t.eq('memberships=1 is not the switch', loadPage(RENT, '?token=cus_x&memberships=1').ctx.MEMBERSHIPS_TEST_MODE, false);

    const page = loadPage(RENT, '?token=cus_x&memberships=test');
    const ctx = page.ctx;
    t.eq('memberships=test turns on test mode', ctx.MEMBERSHIPS_TEST_MODE, true);
    t.eq('  ...checkout goes to the test-mode branch deploy', ctx.MEMBERSHIP_CHECKOUT_FN, BRANCH + '/membership-checkout');
    t.eq('  ...and so does the portal', ctx.MEMBERSHIP_PORTAL_FN, BRANCH + '/membership-portal');
    t.ok('  ...rentals are unchanged', ctx.RENTAL_FN_BASE.indexOf('claude-sfd-onboarding-repo') === -1);
    t.eq('  ...and the real switch is still off', ctx.MEMBERSHIPS_OPEN, false);

    ctx.token = 'cus_x';
    ctx.member = { customer_id: 'CUS-0001', comp: false, active: true, rentals: [], membership: { tier: 'none' } };
    ctx.membershipAvail = { ok: true, phase: 'founding', supporting_cast: 'open', matinee: 'open', double_feature: 'open',
      tiers: { supporting_cast: { price_cents: 400, slots: 3, free_slots: 0, discount_cents: 50, founding_price: false },
               matinee: { price_cents: 800, slots: 3, free_slots: 1, discount_cents: 50, founding_price: true },
               double_feature: { price_cents: 1400, slots: 4, free_slots: 2, discount_cents: 100, founding_price: true } } };
    ctx.renderMembershipCard();
    const c = text(page.els.membershipBody.innerHTML);
    t.ok('  ...the Join options show for the tester', page.els.membershipCard.style.display === '' && /JOIN ADMIT ONE/.test(c));
    t.ok('  ...marked TEST MODE', /TEST MODE/.test(c));
    t.ok('the TEST MODE note never shows without the switch', !/TEST MODE/.test(plain.testModeNote_()));

    let called = null;
    ctx.__timers(true);
    ctx.reportClientError = () => {}; ctx.appBusy = () => {};
    ctx.fetchWithTimeout = (url) => { called = url; return Promise.resolve({ json: () => Promise.resolve({ ok: true, url: 'https://checkout.stripe.com/t' }) }); };
    await ctx.goJoinMembership({ dataset: { tier: 'matinee' }, textContent: 'JOIN MATINEE', disabled: false });
    t.eq('  ...and JOIN really calls the branch deploy', called, BRANCH + '/membership-checkout');
  } catch (e) { t.ok('tester case threw unexpectedly: ' + e.message, false); }
});

const sync = module.exports;
module.exports = async () => {
  const a = sync(); const b = await joinSuite(); const c = await testerSuite();
  return { pass: a.pass + b.pass + c.pass, failures: a.failures.concat(b.failures, c.failures) };
};
