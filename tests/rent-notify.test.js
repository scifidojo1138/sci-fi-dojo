// rent.html: NOTIFY ME (and starring a checked-out title) now promise an
// email, which the backend keeps (see back-on-shelf.test.js).
const path = require('path');
const { suite } = require('./lib/sandbox');
const { loadPage } = require('./lib/browser-stub');

const RENT = path.join(__dirname, '..', 'rent.html');

module.exports = async () => suite('rent.html: NOTIFY ME wording', async (t) => {
  try {
    const page = loadPage(RENT, '?token=cus_x');
    const ctx = page.ctx;
    const said = [];
    const sent = [];
    ctx.confirmBrowseAction = (id, msg) => said.push(msg);
    ctx.postMemberRequest = (type, id) => { sent.push([type, id]); return Promise.resolve({ ok: true }); };
    ctx.renderBrowseList = () => {};
    await ctx.notifyMe('SFD-0100');
    t.eq('NOTIFY ME sends a notify request', sent[0], ['notify', 'SFD-0100']);
    t.eq('  ...and promises an email', said[0], 'We will email you when it is back');
    ctx.catalogByIdCache = { 'SFD-0200': { item_id: 'SFD-0200', status: 'checked_out' }, 'SFD-0300': { item_id: 'SFD-0300', status: 'available' } };
    ctx.toggleStar('SFD-0200');
    t.eq('starring a checked-out title also asks to be told', [sent[1], said[1]], [['notify', 'SFD-0200'], 'We will email you when it is back']);
    ctx.toggleStar('SFD-0300');
    t.eq('starring an available title just saves it', [sent[2], said[2]], [['star', 'SFD-0300'], 'Saved']);
  } catch (e) { t.ok('notify wording case threw unexpectedly: ' + e.message, false); }
});
