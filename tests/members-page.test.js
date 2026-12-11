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

// Stand-ins for the tier headers (data-tier) and the price spots
// (data-price-tier): enough of the DOM for apply().
function header(tier) {
  const cls = new Set();
  return {
    tier, cls,
    getAttribute: (k) => (k === 'data-tier' ? tier : null),
    classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) },
  };
}
function withPanels(page) {
  const heads = ['matinee', 'double_feature', 'supporting_cast'].map(header);
  const by = {};
  heads.forEach((h) => { by[h.tier] = h; h.prices = [{ textContent: 'static' }, { textContent: 'static' }]; });
  page.ctx.document.querySelectorAll = (s) => {
    if (s === '[data-tier]') return heads;
    const m = /^\[data-price-tier="(\w+)"\]$/.exec(s);
    return m && by[m[1]] ? by[m[1]].prices : [];
  };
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
  const landing = loadPage(path.join(__dirname, '..', 'index.html'), '', {
    fetch: () => Promise.resolve({ json: () => Promise.resolve(Object.assign({}, STANDARD, { tiers: Object.assign({}, STANDARD.tiers, { matinee: { price_cents: 900 } }) })) }),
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
      t.eq('prices come from the backend, in the table and the value line', by.matinee.prices.map((p) => p.textContent), ['$8', '$8']);
      t.ok('a closed tier is marked full', by.double_feature.cls.has('full'));
      t.ok('an open tier is not', !by.matinee.cls.has('full') && !by.supporting_cast.cls.has('full'));
      t.ok('the founding section stays in the founding phase',
        (page.ctx.document.getElementById('foundingSection').style.display || '') !== 'none' || new Date() > new Date('2027-01-01'));
    });

    block('standard phase', () => {
      const by = withPanels(page);
      page.ctx.__membersApply(STANDARD);
      t.eq('a price change in Settings shows here', by.double_feature.prices.map((p) => p.textContent), ['$16.50', '$16.50']);
      t.eq('  ...and a whole-dollar price has no cents', by.matinee.prices[0].textContent, '$9');
      t.eq('the founding section is hidden', page.ctx.document.getElementById('foundingSection').style.display, 'none');
      t.ok('reopened tiers lose the full mark', !by.double_feature.cls.has('full'));
    });

    block('bad answers change nothing', () => {
      const by = withPanels(page);
      page.ctx.__membersApply({ ok: false, error: 'x' });
      page.ctx.__membersApply(null);
      page.ctx.__membersApply({ ok: true, tiers: { matinee: { price_cents: 0 } } });
      t.eq('the static price stands', by.matinee.prices[0].textContent, 'static');
    });

    block('copy', () => {
      t.ok('Admit One is listed last', html.indexOf('data-tier="supporting_cast"') > html.indexOf('data-tier="double_feature"'));
      t.ok('the Vault is for Matinee and Double Feature', /just for Matinee and Double Feature members/.test(html));
      t.ok('it links to the Vault filter on /collection', /href="\/collection\?vault=1"/.test(html));
      t.eq('both Join now buttons go to the rent app with join intent', (html.match(/class="btn" href="\/rent\?join=1"/g) || []).length, 2);
      t.ok('one of them sits near the top, before the Vault section', html.indexOf('href="/rent?join=1"') < html.indexOf('<h2>THE VAULT</h2>'));
      t.ok('a comparison table: Free account, Matinee, Double Feature, then Admit One last',
        /FREE<br>ACCOUNT<\/th>\s*<th scope="col" class="c-mat" data-tier="matinee">MATINEE<span class="mat-tag">START<br>HERE<\/span>[\s\S]*?<th scope="col" class="c-dbl" data-tier="double_feature">DOUBLE<br>FEATURE[\s\S]*?<th scope="col" class="c-adm" data-tier="supporting_cast">ADMIT<br>ONE<span class="adm-tag">EVENTS ONLY<\/span>/.test(html));
      t.eq('the table is the only place tiers are laid out (no separate panels)', (html.match(/data-tier="/g) || []).length, 3);
      t.ok('a full tier says so in its header', (html.match(/<span class="th-full">FULL<\/span>/g) || []).length === 3 && /\.compare th\.full \.th-full \{ display:block; \}/.test(html));
      t.ok('the swap-weekly value line survives under the table', /Swap weekly and Matinee is about \$12 in rentals for <span data-price-tier="matinee">\$8<\/span>\. Double Feature, about \$24 for <span data-price-tier="double_feature">\$14<\/span>\./.test(html));
      t.ok('  ...Admit One set apart in every row', (html.match(/<td class="adm[ "]/g) || []).length === 7);
      t.ok('  ...and only Matinee and Double Feature get the Vault', /The Vault<\/th><td class="no">No<\/td><td class="mat">Yes<\/td><td>Yes<\/td><td class="adm no">No<\/td>/.test(html));
      const note = (/<p class="compare-note">([\s\S]*?)<\/p>/.exec(html) || [])[1] || '';
      t.ok('the Admit One note says physical media in Belmar and member-only event access',
        /physical media alive in Belmar/.test(note) && /member-only event access/.test(note));
      t.ok('the founding line sits under the top Join now', /href="\/rent\?join=1">Join now<\/a>\s*<!--[^>]*-->\s*<p class="founding-line" id="foundingSection">Founding prices through December 31, locked in for your first year\. Only 10 Matinee and 5 Double Feature spots\.<\/p>/.test(html));
      t.eq('every member gets three lines', ((/<h2>EVERY MEMBER GETS<\/h2>[\s\S]*?<\/ul>/.exec(html) || [''])[0].match(/<li>/g) || []).length, 3);
      t.eq('how to join is three steps', ((/<ol class="steps">[\s\S]*?<\/ol>/.exec(html) || [''])[0].match(/<li>/g) || []).length, 3);
      t.eq('four questions', (html.match(/<details>/g) || []).length, 4);
      t.ok('an FAQ answers cancel and pause', /<summary>Can I cancel or pause\?<\/summary>/.test(html));
      t.ok('the FAQ avoids late fee and replacement cost', !/late fee|replacement cost/i.test(html));
      t.ok('no "takes about two minutes" line', !/two minutes/i.test(html));
      t.ok('existing accounts are pointed at the Memberships strip', /<p class="already">[^]*tap the <strong>Memberships<\/strong> strip on your home screen/.test(html));
      t.ok('prices say plus tax', /Plus New Jersey sales tax/.test(html));
      t.ok('no em dashes in the page', html.indexOf('—') === -1 && html.indexOf('&mdash;') === -1);
      t.ok('hours match the site', /Thursday, Friday &amp; Sunday, 12&ndash;5pm\. Saturday, 11am&ndash;5pm\./.test(html));
      t.ok('the sitemap lists /members', /scifidojo\.com\/members</.test(fs.readFileSync(path.join(__dirname, '..', 'sitemap.xml'), 'utf8')));
      const idx = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
      t.ok('the landing page links to /members', /href="\/members"/.test(idx));
      t.ok('  ...leading with Matinee', /<strong>Matinee, <span id="matineePrice">\$8<\/span> a month\.<\/strong> A free rental out at a time, the members-only Vault, and member-only screenings and meetups\./.test(idx));
      t.ok('  ...not with Admit One\'s price', !/From \$4/.test(idx));
      const desc = 'Video rental in Belmar, NJ. Free account, rentals from $3 plus tax for a full week, and memberships with free rentals and the members-only Vault.';
      t.eq('the search and preview description names memberships, in all four places', idx.split(desc).length - 1, 4);
      const terms = fs.readFileSync(path.join(__dirname, '..', 'terms.html'), 'utf8');
      t.eq('terms.html describes Admit One the same way, in both places',
        (terms.match(/Admit One is member-only event access that helps keep physical media alive in Belmar/g) || []).length, 2);
      t.ok('  ...Admit One as a quiet note under the button, physical media and member-only events',
        idx.indexOf('class="admit-note"') > idx.indexOf('class="btn btn-members"') &&
        /<strong>Admit One<\/strong> is member-only event access that helps keep physical media alive in Belmar\./.test(idx));
      t.ok('  ...and a founding line that hides after Dec 31',
        /id="foundingNote">Founding prices end December 31\. Limited spots\./.test(idx) && /if \(today > '2026-12-31'\) \{\s*if \(el\) el\.style\.display = 'none';\s*if \(price\) price\.textContent = '\$9';/.test(idx));
    });

    block('landing page live price', () => {
      t.eq('the landing page shows the live Matinee price', landing.els.matineePrice && landing.els.matineePrice.textContent, '$9');
      t.eq('  ...and hides the founding line once the phase ends', landing.els.foundingNote && landing.els.foundingNote.style.display, 'none');
    });

    block('collection ?vault=1', () => {
      t.eq('/collection?vault=1 opens on the Vault filter',
        col.els.vaultFilter.children.map((c) => c.getAttribute('aria-pressed')), ['false', 'true']);
      t.ok('  ...showing only Vault titles', /SFD-0500/.test(col.els.grid.innerHTML) && !/SFD-0001/.test(col.els.grid.innerHTML));
    });
  });
};
