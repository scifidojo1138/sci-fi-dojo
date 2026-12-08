// /members (added 2026-12-08): the public memberships page. Its copy is
// static; a small script fills in live prices and marks a full tier from
// the public membership_availability action, and hides the founding
// section once the founding phase ends. Also covers /collection?vault=1,
// which the page links to. Every case runs inside block(), so an
// unexpected throw counts as a failure instead of ending the suite.
const { suite } = require('./lib/sandbox');
const { loadPage } = require('./lib/browser-stub');
const fs = require('fs');
const path = require('path');

const MEMBERS = path.join(__dirname, '..', 'members.html');
const COLLECTION = path.join(__dirname, '..', 'collection.html');
const tick = () => new Promise((r) => setImmediate(r));

// A tiny stand-in for one tier panel: enough of the DOM for apply().
function panel(tier) {
  const cls = new Set();
  const prices = [{ textContent: '$8' }, { textContent: '$8' }];
  const founding = { style: {} };
  return {
    tier, prices, founding, cls,
    getAttribute: (k) => (k === 'data-tier' ? tier : null),
    querySelectorAll: (s) => (s === '.price' ? prices : []),
    querySelector: (s) => (s === '.founding' ? founding : null),
    classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) },
  };
}
function withPanels(page) {
  const panels = ['matinee', 'double_feature', 'supporting_cast'].map(panel);
  page.ctx.document.querySelectorAll = (s) => (s === '[data-tier]' ? panels : []);
  const by = {}; panels.forEach((p) => { by[p.tier] = p; });
  return by;
}
const FOUNDING = {
  ok: true, phase: 'founding', matinee: 'open', double_feature: 'closed', supporting_cast: 'open',
  tiers: {
    matinee: { price_cents: 800, founding_price: true },
    double_feature: { price_cents: 1400, founding_price: true },
    supporting_cast: { price_cents: 400, founding_price: false },
  },
};
const STANDARD = {
  ok: true, phase: 'standard', matinee: 'open', double_feature: 'open', supporting_cast: 'open',
  tiers: {
    matinee: { price_cents: 900, founding_price: false },
    double_feature: { price_cents: 1650, founding_price: false },
    supporting_cast: { price_cents: 400, founding_price: false },
  },
};

module.exports = async () => {
  const fetched = [];
  const page = loadPage(MEMBERS, '', {
    fetch: (url) => { fetched.push(url); return Promise.resolve({ json: () => Promise.resolve(FOUNDING) }); },
  });
  const col = loadPage(COLLECTION, '?vault=1', {
    fetch: () => Promise.resolve({ json: () => Promise.resolve({ ok: true, catalog: [
      { id: 'SFD-0001', title: 'Alien', format: 'DVD', genre: [], avail: true },
      { id: 'SFD-0500', title: 'Zardoz', format: 'DVD', genre: [], avail: true, vault: true },
    ] }) }),
  });
  await tick(); await tick();
  const html = fs.readFileSync(MEMBERS, 'utf8');

  return suite('members page', (t) => {
    const block = (label, fn) => { try { fn(); } catch (e) { t.ok(label + ' (threw: ' + e.message + ')', false); } };

    block('load', () => {
      t.eq('the page script runs without error', page.error, null);
      t.ok('it asks the public availability action, with no key',
        fetched.length === 1 && /action=membership_availability$/.test(fetched[0]));
    });

    block('founding phase', () => {
      const by = withPanels(page);
      page.ctx.__membersApply(FOUNDING);
      t.eq('prices come from the backend', by.matinee.prices.map((p) => p.textContent), ['$8', '$8']);
      t.ok('a closed tier is marked full', by.double_feature.cls.has('full'));
      t.ok('an open tier is not', !by.matinee.cls.has('full') && !by.supporting_cast.cls.has('full'));
      t.ok('the founding label stays while founding prices apply', by.matinee.founding.style.display !== 'none');
      t.ok('the founding section stays in the founding phase',
        (page.ctx.document.getElementById('foundingSection').style.display || '') !== 'none' || new Date() > new Date('2027-01-01'));
    });

    block('standard phase', () => {
      const by = withPanels(page);
      page.ctx.__membersApply(STANDARD);
      t.eq('a price change in Settings shows here', by.double_feature.prices.map((p) => p.textContent), ['$16.50', '$16.50']);
      t.eq('  ...and a whole-dollar price has no cents', by.matinee.prices[0].textContent, '$9');
      t.eq('the founding label is hidden', by.matinee.founding.style.display, 'none');
      t.eq('the founding section is hidden', page.ctx.document.getElementById('foundingSection').style.display, 'none');
      t.ok('reopened tiers lose the full mark', !by.double_feature.cls.has('full'));
    });

    block('bad answers change nothing', () => {
      const by = withPanels(page);
      page.ctx.__membersApply({ ok: false, error: 'x' });
      page.ctx.__membersApply(null);
      page.ctx.__membersApply({ ok: true, tiers: { matinee: { price_cents: 0 } } });
      t.eq('the static price stands', by.matinee.prices[0].textContent, '$8');
    });

    block('copy', () => {
      t.ok('Admit One is listed last', html.indexOf('data-tier="supporting_cast"') > html.indexOf('data-tier="double_feature"'));
      t.ok('the Vault is for Matinee and Double Feature', /just for Matinee and Double Feature members/.test(html));
      t.ok('it links to the Vault filter on /collection', /href="\/collection\?vault=1"/.test(html));
      t.ok('Join now goes to the rent app', /class="btn" href="\/rent"/.test(html));
      t.ok('prices say plus tax', /Plus New Jersey sales tax/.test(html));
      t.ok('no em dashes in the page', html.indexOf('—') === -1 && html.indexOf('&mdash;') === -1);
      t.ok('hours match the site', /Thursday, Friday &amp; Sunday, 12&ndash;5pm\. Saturday, 11am&ndash;5pm\./.test(html));
      t.ok('the sitemap lists /members', /scifidojo\.com\/members</.test(fs.readFileSync(path.join(__dirname, '..', 'sitemap.xml'), 'utf8')));
      t.ok('the landing page links to /members', /href="\/members"/.test(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')));
    });

    block('collection ?vault=1', () => {
      t.eq('/collection?vault=1 opens on the Vault filter',
        col.els.vaultFilter.children.map((c) => c.getAttribute('aria-pressed')), ['false', 'true']);
      t.ok('  ...showing only Vault titles', /SFD-0500/.test(col.els.grid.innerHTML) && !/SFD-0001/.test(col.els.grid.innerHTML));
    });
  });
};
