// Ways into membership (added 2026-12-10): the ACCOUNT tile's text, the
// signup welcome's second button, the dashboard's membership strip, and
// goMemberships(), which opens Account on the Join options. Drives the
// real page functions through the browser stub; every case runs inside
// block(), so an unexpected throw counts as a failure.
const path = require('path');
const { suite } = require('./lib/sandbox');
const { loadPage } = require('./lib/browser-stub');

const RENT = path.join(__dirname, '..', 'rent.html');
const text = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function rig(o) {
  o = o || {};
  const page = loadPage(RENT, '?token=cus_x');
  const ctx = page.ctx;
  ctx.token = 'cus_x';
  ctx.MEMBERSHIPS_OPEN = !o.closed;
  ctx.member = o.noMember ? null : Object.assign({ customer_id: 'CUS-0001', display_name: 'Test', comp: false, active: true,
    rentals: [], return_pending: [], rental_history: [], all_open: [], membership: { tier: 'none' } }, o.over);
  ctx.reportClientError = () => {}; ctx.appBusy = () => {};
  ctx.loadMembershipAvailability = () => {};
  return { page, ctx, el: (id) => ctx.document.getElementById(id) };
}
const MEMBER = (tier, status) => ({ membership: { tier, tier_status: status, benefits: status === 'active' } });

module.exports = async () => suite('rent.html: ways into membership', async (t) => {
  const block = async (label, fn) => { try { await fn(); } catch (e) { t.ok(label + ' (threw: ' + e.message + ')', false); } };

  await block('account tile', () => {
    t.eq('free account: the tile names memberships', text(rig().ctx.accountTileSub_()), 'Memberships, rentals & card');
    t.eq('a member: the tile names their membership', text(rig({ over: MEMBER('double_feature', 'active') }).ctx.accountTileSub_()), 'Double Feature membership & rentals');
    t.eq('  ...paused too', text(rig({ over: MEMBER('matinee', 'paused') }).ctx.accountTileSub_()), 'Matinee membership & rentals');
    t.eq('an ended member is offered again', text(rig({ over: MEMBER('matinee', 'ended') }).ctx.accountTileSub_()), 'Memberships, rentals & card');
    t.eq('staff account: unchanged', text(rig({ over: { comp: true } }).ctx.accountTileSub_()), 'Rentals, card & contact info');
    t.eq('sign-ups closed: unchanged', text(rig({ closed: true }).ctx.accountTileSub_()), 'Rentals, card & contact info');
  });

  await block('strip', () => {
    const h = rig().ctx.memberStripHtml_();
    t.ok('free account: the strip shows', /class="member-strip"/.test(h));
    t.ok('  ...naming member-only events', /Free rentals, the Vault and member-only events/.test(text(h)));
    t.ok('  ...and opening the Join options', /onclick="goMemberships\(\)"/.test(h));
    t.ok('  ...no em dash or staff', !/—|&mdash;|staff|counter/i.test(h));
    for (const [label, o] of [
      ['an active member', MEMBER('matinee', 'active')],
      ['a paused member', MEMBER('double_feature', 'paused')],
      ['a past_due member', MEMBER('matinee', 'past_due')],
    ]) t.eq(label + ': no strip', rig({ over: o }).ctx.memberStripHtml_(), '');
    t.eq('a staff account: no strip', rig({ over: { comp: true } }).ctx.memberStripHtml_(), '');
    t.eq('a paused account: no strip', rig({ over: { active: false } }).ctx.memberStripHtml_(), '');
    t.eq('sign-ups closed: no strip', rig({ closed: true }).ctx.memberStripHtml_(), '');
    t.ok('an ended member: the strip shows', /member-strip/.test(rig({ over: MEMBER('matinee', 'ended') }).ctx.memberStripHtml_()));
    const src = require('fs').readFileSync(RENT, 'utf8');
    t.ok('the dashboard renders the strip under the tiles',
      /<div class="action-grid" id="actionGrid"><\/div>\s*<div id="memberStrip"><\/div>/.test(src) &&
      /getElementById\('memberStrip'\);\s*if \(strip\) strip\.innerHTML = memberStripHtml_\(\);/.test(src));
    t.ok('the ACCOUNT tile reads accountTileSub_()', /'ACCOUNT',\s+accountTileSub_\(\)/.test(src));
  });

  await block('welcome screen', async () => {
    const x = rig({ noMember: true });
    const vals = { suName: 'Ada', suEmail: 'a@b.c', suPhone: '7325550100' };
    Object.keys(vals).forEach((k) => { x.el(k).value = vals[k]; });
    x.el('suTerms').checked = true;
    x.ctx.refreshAfterRent = () => Promise.resolve();
    x.ctx.loadCatalog = () => {}; x.ctx.loadUpdates = () => {};
    x.ctx.fetchWithTimeout = () => Promise.resolve({ json: () => Promise.resolve({ ok: true, customer_token: 'cus_new', customer_id: 'CUS-0099', link_emailed: true }) });
    await x.ctx.submitSignup();
    t.eq('the main button is renting', x.el('sucBtn').textContent, 'RENT YOUR FIRST DISC');
    const alt = x.el('sucAltAction').innerHTML;
    t.ok('a second, outlined SEE MEMBERSHIPS button', /class="suc-alt-btn"[^>]*onclick="goMemberships\(\)">SEE MEMBERSHIPS/.test(alt));
    t.ok('  ...with the one-line pitch', /Rent often\? Memberships come with free rentals, the Vault and member-only events\./.test(text(alt)));
    t.ok('NEXT names both paths', /Rent your first disc, or become a member/.test(x.el('sucReceipt').innerHTML));

    const c = rig({ noMember: true, closed: true });
    Object.keys(vals).forEach((k) => { c.el(k).value = vals[k]; });
    c.el('suTerms').checked = true;
    c.ctx.refreshAfterRent = () => Promise.resolve(); c.ctx.loadCatalog = () => {}; c.ctx.loadUpdates = () => {};
    c.ctx.fetchWithTimeout = x.ctx.fetchWithTimeout;
    await c.ctx.submitSignup();
    t.eq('sign-ups closed: no second button', c.el('sucAltAction').innerHTML, '');

    const f = rig({ noMember: true });
    Object.keys(vals).forEach((k) => { f.el(k).value = vals[k]; });
    f.el('suTerms').checked = true;
    f.ctx.refreshAfterRent = () => Promise.resolve(); f.ctx.loadCatalog = () => {}; f.ctx.loadUpdates = () => {};
    f.ctx.fetchWithTimeout = () => Promise.resolve({ json: () => Promise.resolve({ ok: true, customer_token: 'cus_f', customer_id: 'CUS-0100', flagged: true }) });
    await f.ctx.submitSignup();
    t.eq('a flagged signup: no membership offer', f.el('sucAltAction').innerHTML, '');

    x.ctx.showSuccess('co', 'Done', '', [], 'OK');
    t.eq('any later success screen clears it', x.el('sucAltAction').innerHTML, '');
  });

  await block('arriving from /members (?join=1)', async () => {
    const j = loadPage(RENT, '?join=1');
    t.eq('the signup screen shows the joining note', j.els.signupJoinNote && j.els.signupJoinNote.style.display, '');
    const plain = loadPage(RENT, '');
    t.ok('  ...but not on a plain visit', !plain.els.signupJoinNote || plain.els.signupJoinNote.style.display !== '');
    t.eq('a plain visit gets the quiet memberships line instead', plain.els.signupMemberLine && plain.els.signupMemberLine.style.display, '');
    t.ok('  ...but someone from /members does not get both', !j.els.signupMemberLine || j.els.signupMemberLine.style.display !== '');
    t.ok('  ...and it links to /members', /id="signupMemberLine"[^>]*>Want free rentals and the Vault\? Memberships are available once your account is set up\. <a href="\/members">See memberships<\/a>/.test(require('fs').readFileSync(RENT, 'utf8')));
    const ctx = j.ctx;
    ctx.member = null; ctx.reportClientError = () => {}; ctx.appBusy = () => {};
    const el = (id) => ctx.document.getElementById(id);
    el('suName').value = 'Ada'; el('suEmail').value = 'a@b.c'; el('suPhone').value = '7325550100'; el('suTerms').checked = true;
    ctx.refreshAfterRent = () => Promise.resolve(); ctx.loadCatalog = () => {}; ctx.loadUpdates = () => {};
    ctx.fetchWithTimeout = () => Promise.resolve({ json: () => Promise.resolve({ ok: true, customer_token: 'cus_j', customer_id: 'CUS-0101' }) });
    await ctx.submitSignup();
    t.eq('after signup the main button is SEE MEMBERSHIPS', el('sucBtn').textContent, 'SEE MEMBERSHIPS');
    t.ok('  ...and it opens the Join options', el('sucBtn').onclick === ctx.goMemberships);
    t.ok('renting is the outlined second choice', /onclick="goFirstRental\(\)">RENT YOUR FIRST DISC/.test(el('sucAltAction').innerHTML));
    t.ok('NEXT leads with the membership', /Pick your membership, or rent your first disc/.test(el('sucReceipt').innerHTML));
    const c = loadPage(RENT, '?join=1');
    c.ctx.MEMBERSHIPS_OPEN = false;
    c.ctx.member = null; c.ctx.reportClientError = () => {}; c.ctx.appBusy = () => {};
    const ce = (id) => c.ctx.document.getElementById(id);
    ce('suName').value = 'Ada'; ce('suEmail').value = 'a@b.c'; ce('suPhone').value = '7325550100'; ce('suTerms').checked = true;
    c.ctx.refreshAfterRent = () => Promise.resolve(); c.ctx.loadCatalog = () => {}; c.ctx.loadUpdates = () => {};
    c.ctx.fetchWithTimeout = ctx.fetchWithTimeout;
    await c.ctx.submitSignup();
    t.eq('sign-ups closed: renting leads even from /members', ce('sucBtn').textContent, 'RENT YOUR FIRST DISC');
  });

  await block('member line on the item-confirm card', () => {
    const h = rig().ctx.memberNudgeHtml_();
    t.ok('a free-account renter is told the rental is free with a membership',
      /This rental is free with a Matinee or Double Feature membership\./.test(text(h)) && /onclick="goMemberships\(\)">See memberships/.test(h));
    t.ok('  ...and never shown a discount amount', !/\$|cents|off/i.test(text(h)));
    t.eq('a member: no line', rig({ over: MEMBER('matinee', 'active') }).ctx.memberNudgeHtml_(), '');
    t.eq('a paused member: no line', rig({ over: MEMBER('matinee', 'paused') }).ctx.memberNudgeHtml_(), '');
    t.eq('a staff account: no line', rig({ over: { comp: true } }).ctx.memberNudgeHtml_(), '');
    t.eq('sign-ups closed: no line', rig({ closed: true }).ctx.memberNudgeHtml_(), '');
    const src = require('fs').readFileSync(RENT, 'utf8');
    t.eq('it rides only the full-price branch of the card (not a promo credit or a free member slot)',
      (src.match(/memberNudgeHtml_\(\);/g) || []).length, 1);
    t.ok('  ...right after the saved-card note', /' You will enter your card on the next screen\.'\) \+\s*memberNudgeHtml_\(\);/.test(src));
  });

  await block('goMemberships', async () => {
    const x = rig();
    let went = 0; x.ctx.goAccount = () => { went++; };
    await x.ctx.goMemberships();
    t.eq('opens Account', went, 1);
    const y = rig({ noMember: true });
    let first = 0; y.ctx.goFirstRental = () => { first++; }; y.ctx.goAccount = () => { throw new Error('no account yet'); };
    await y.ctx.goMemberships();
    t.eq('no account loaded yet: falls back to the loader', first, 1);
    const z = rig({ noMember: true });
    z.ctx.signupWarm = Promise.resolve().then(() => { z.ctx.member = { customer_id: 'CUS-1', comp: false, active: true, membership: { tier: 'none' } }; });
    let gone = 0; z.ctx.goAccount = () => { gone++; };
    await z.ctx.goMemberships();
    t.eq('right after signup: waits for the account, then opens Account', gone, 1);
  });

  await block('account order and full details', () => {
    const src = require('fs').readFileSync(RENT, 'utf8');
    t.ok('non-members see the membership card first',
      /if \(hasMembership_\(\)\) infoCard\.parentNode\.insertBefore\(infoCard, memCard\);\s*else infoCard\.parentNode\.insertBefore\(memCard, infoCard\);/.test(src));
    t.ok('the Join card links to /members', /<a href="\/members"[^>]*>Full details<\/a>/.test(src));
  });
});
