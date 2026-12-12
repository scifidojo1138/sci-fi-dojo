// The join prompt (added 2026-12-02; from the 2nd rental since 2026-12-11): after a non-member's second rental
// in a calendar month, once per session, while at least one tier is open,
// the rental success screen names the open tiers and points to Account.
// Drives the real page functions through the browser stub.
const path = require('path');
const { suite } = require('./lib/sandbox');
const { loadPage } = require('./lib/browser-stub');

const RENT = path.join(__dirname, '..', 'rent.html');
const text = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const AVAIL = { ok: true, supporting_cast: 'open', matinee: 'open', double_feature: 'open', tiers: {} };
const nowIso = () => new Date().toISOString();
const lastMonth = () => new Date(Date.now() - 40 * 86400000).toISOString();
const r = (id, start) => ({ rental_id: id, item_id: 'SFD-0' + id, start_date: start });

function rig(opts) {
  const o = opts || {};
  const page = loadPage(RENT, '?token=cus_x');
  const ctx = page.ctx;
  ctx.token = 'cus_x';
  ctx.member = Object.assign({ customer_id: 'CUS-0001', comp: false, active: true,
    all_open: o.open || [], rental_history: o.history || [], membership: o.membership || { tier: 'none' } }, o.over);
  ctx.membershipAvail = o.avail === undefined ? AVAIL : o.avail;
  ctx.MEMBERSHIPS_OPEN = o.closed ? false : true;
  const store = {};
  ctx.sessionStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  ctx.reportClientError = () => {}; ctx.appBusy = () => {};
  ctx.__timers(true);
  return { page, ctx, el: () => ctx.document.getElementById('sucJoinPrompt'), store };
}
const three = () => [r('1', nowIso()), r('2', nowIso())];

module.exports = async () => suite('rent.html: join prompt for non-members', async (t) => {
  try {
    const x = rig({ open: [r('3', nowIso())], history: three() });
    await x.ctx.maybeShowJoinPrompt_('3');
    const c = text(x.el().innerHTML);
    t.ok('third rental this month: the prompt shows', /Sci-Fi Dojo memberships are open: Matinee, Double Feature and Admit One\. See Account to join\./.test(c));
    t.ok('  ...with a button to Account', /SEE MEMBERSHIPS/.test(c) && /goMemberships\(\)/.test(x.el().innerHTML));
    t.ok('  ...no savings language, no staff', !/save|saving|cheaper|deal|staff|counter/i.test(c));
    x.el().innerHTML = '';
    await x.ctx.maybeShowJoinPrompt_('3');
    t.eq('once per session', x.el().innerHTML, '');

    const two = rig({ open: [r('2', nowIso())], history: [r('1', nowIso())] });
    await two.ctx.maybeShowJoinPrompt_('2');
    t.ok('second rental this month: the prompt shows', /memberships are open/.test(text(two.el().innerHTML)));
    const one = rig({ open: [r('1', nowIso())], history: [] });
    await one.ctx.maybeShowJoinPrompt_('1');
    t.eq('first rental: nothing yet', one.el().innerHTML, '');
    const old = rig({ open: [r('3', nowIso())], history: [r('1', lastMonth()), r('2', lastMonth())] });
    await old.ctx.maybeShowJoinPrompt_('3');
    t.eq('rentals from last month do not count', old.el().innerHTML, '');
    const raced = rig({ open: [], history: [r('1', nowIso())] });
    await raced.ctx.maybeShowJoinPrompt_('RNT-NEW');
    t.ok('the rental just made counts even if the refresh missed it', /memberships are open/.test(text(raced.el().innerHTML)));

    const some = rig({ open: [r('3', nowIso())], history: three(), avail: Object.assign({}, AVAIL, { matinee: 'closed', double_feature: 'closed' }) });
    await some.ctx.maybeShowJoinPrompt_('3');
    t.ok('names only the open tiers', /memberships are open: Admit One\. See Account/.test(text(some.el().innerHTML)));
    const two2 = rig({ open: [r('3', nowIso())], history: three(), avail: Object.assign({}, AVAIL, { supporting_cast: 'closed' }) });
    await two2.ctx.maybeShowJoinPrompt_('3');
    t.ok('  ...two read "A and B"', /memberships are open: Matinee and Double Feature\./.test(text(two2.el().innerHTML)));
    const none = rig({ open: [r('3', nowIso())], history: three(), avail: { ok: true, supporting_cast: 'closed', matinee: 'closed', double_feature: 'closed' } });
    await none.ctx.maybeShowJoinPrompt_('3');
    t.eq('every tier closed: nothing', none.el().innerHTML, '');

    for (const [label, o] of [
      ['an active member', { membership: { tier: 'matinee', tier_status: 'active' } }],
      ['a paused member', { membership: { tier: 'matinee', tier_status: 'paused' } }],
      ['a comp account', { over: { comp: true } }],
      ['sign-ups closed', { closed: true }],
    ]) {
      const y = rig(Object.assign({ open: [r('3', nowIso())], history: three() }, o));
      await y.ctx.maybeShowJoinPrompt_('3');
      t.eq(label + ': no prompt', y.el().innerHTML, '');
    }
    const ended = rig({ open: [r('3', nowIso())], history: three(), membership: { tier: 'matinee', tier_status: 'ended' } });
    await ended.ctx.maybeShowJoinPrompt_('3');
    t.ok('a member whose membership ended does see it', /memberships are open/.test(text(ended.el().innerHTML)));

    const load = rig({ open: [r('3', nowIso())], history: three(), avail: null });
    let asked = 0;
    load.ctx.fetchWithTimeout = () => { asked++; return Promise.resolve({ json: () => Promise.resolve(AVAIL) }); };
    await load.ctx.maybeShowJoinPrompt_('3');
    t.ok('availability not loaded yet: it loads, then shows', asked === 1 && /memberships are open/.test(text(load.el().innerHTML)));
    const fail = rig({ open: [r('3', nowIso())], history: three(), avail: null });
    fail.ctx.fetchWithTimeout = () => Promise.reject(new Error('down'));
    await fail.ctx.maybeShowJoinPrompt_('3');
    t.eq('availability fails to load: quietly nothing', fail.el().innerHTML, '');

    // Wiring: the rental success screen asks for it, and a fresh success
    // screen never inherits an old one.
    const w = rig({ open: [r('3', nowIso())], history: three() });
    let called = null;
    w.ctx.maybeShowJoinPrompt_ = (id) => { called = id; };
    w.ctx.rentSelection = { item_id: 'SFD-0100', title: 'Alien', base_cents: 300, cap_cents: 2500 };
    w.ctx.renderRentalTicket = () => {};
    w.ctx.celebrateRent_('RNT-9', false, 'none');
    t.eq('the rental success screen asks for the prompt', called, 'RNT-9');
    w.el().innerHTML = 'old';
    w.ctx.showSuccess('co', 'x', 'y', []);
    t.eq('showSuccess clears an old prompt', w.el().innerHTML, '');
  } catch (e) { t.ok('join prompt case threw unexpectedly: ' + e.message, false); }
});
