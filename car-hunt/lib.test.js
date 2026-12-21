const test = require('node:test'), assert = require('node:assert');
const { money, parseDiscoverCars, parseDoYouSpain, parseAutoReisen, pick, covered, matching, decide } = require('./lib');

const dc = (over = {}, excess = { raw: '345.00', formatted: '€400.00 (~£345.00)' }) => ({
  badges: { zero_excess: false, zero_deposit: false }, price: { raw: 477.29 }, isFreeCancellation: true,
  vehicle: { carName: 'Sandero', specifications: { isAutomaticTransmission: 0 } }, supplier: { name: 'X', rating: { score: '9.0' } },
  depositType: { value: '€400.00' }, coverage: { total: 100 }, vehicleExcess: { price: excess }, bookUrl: '/o', ...over });
const art = (extra, gear = 'M') => `<article class="x"><h2 title="C">Car</h2><li value="${gear}">g</li>${extra}
  <span class="price pr-libras">£1.00</span><span class="price pr-euros">1.234,00</span></article>`;

test('money handles thousands separators and missing values', () => {
  assert.equal(money('US$1,777.27'), 1777.27); assert.equal(money(undefined), null);
});
test('DiscoverCars: excess kept in the billed currency; zero excess needs no add-on', () => {
  const [a, b] = parseDiscoverCars({ data: { offers: [dc(), dc({ badges: { zero_excess: true, zero_deposit: true } })] } });
  assert.equal(a.excess, 345); assert.equal(covered(a), 577.29);
  assert.equal(b.excess, 0); assert.equal(b.deposit, 0); assert.equal(covered(b), 477.29);
});
test('DoYouSpain: "Full Insurance" with an excess is not zero excess', () => {
  const page = (x, g) => art(x, g).replace('1.234,00', '€1,234.50');
  const [a, b] = parseDoYouSpain(
    page('<li title="Theft Protection with an excess of &lt;span class=&#x27;n&#x27;&gt;€670&lt;/span&gt;. deposit">Full Insurance</li>')
    + page('<li>Full Insurance: Zero Excess</li> No deposit required', 'A'), 'u');
  assert.equal(a.price, 1234.5); assert.equal(a.zeroExcess, false); assert.equal(a.excess, 670); assert.equal(a.automatic, false);
  assert.equal(b.zeroExcess, true); assert.equal(b.deposit, 0); assert.equal(b.automatic, true);
});
test('AutoReisen: sold out is an empty list, an API error throws', () => {
  assert.deepEqual(parseAutoReisen({ success: true, modelos: [] }), []);
  assert.throws(() => parseAutoReisen({ success: false, error: { message: 'closed' } }), /closed/);
});
test('pick ignores offers whose desk is closed at pick-up', () => {
  const o = { price: 10, zeroExcess: true, automatic: false, coverAddOn: 0 };
  assert.equal(pick([{ ...o, deskClosed: true }, { ...o, price: 20, deskClosed: false }])['Zero excess, any gearbox'].price, 20);
});
test('matching applies the gearbox and excess filters, cheapest first', () => {
  const o = [[30, true, true], [10, false, true], [5, true, false], [20, true, true]]
    .map(([price, automatic, zeroExcess]) => ({ price, automatic, zeroExcess }));
  assert.deepEqual(matching(o, { automatic: true, zeroExcess: true }).map((x) => x.price), [20, 30]);
  assert.deepEqual(matching(o, { zeroExcess: false }).map((x) => x.price), [5, 10, 20, 30]);
});
test('decide messages on change, stays quiet otherwise, and flags the target', () => {
  assert.deepEqual(decide({ price: 510, target: 480, last: '' }), { state: '510', hit: false, send: true });
  assert.equal(decide({ price: 510, target: 480, last: '510' }).send, false);
  assert.equal(decide({ price: 479, target: 480, last: '510' }).hit, true);
  assert.equal(decide({ price: null, target: 480, last: 'none' }).send, false);
  assert.equal(decide({ price: 510, target: 480, last: '510', note: true }).send, true);
  assert.equal(decide({ price: 510, target: 480, last: '510', manual: true }).send, true);
});
