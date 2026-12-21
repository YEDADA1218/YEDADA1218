// Pure helpers: parsing, ranking and reporting. No network access here, so it can be tested offline.
const money = (s) => {
  const m = String(s ?? '').replace(/,/g, '').match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;|&#x27;|&#39;/g, "'")
  .replace(/&euro;/g, '€').replace(/&pound;/g, '£').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const strip = (s) => decode(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

function parseDiscoverCars(json) {
  return json.data.offers.map((o) => ({
    source: 'DiscoverCars',
    supplier: o.supplier.name,
    rating: Number(o.supplier.rating?.score) || null,
    car: o.vehicle.carName,
    automatic: !!o.vehicle.specifications.isAutomaticTransmission,
    price: o.price.raw,
    zeroExcess: !!o.badges.zero_excess,
    excess: o.badges.zero_excess ? 0 : money(o.vehicleExcess?.price?.raw),
    deposit: o.badges.zero_deposit || o.badges.deposit_free ? 0 : money(o.depositType?.value),
    // Cost of the site's own reimbursement policy, for offers that carry an excess.
    coverAddOn: o.badges.zero_excess ? 0 : o.coverage?.total ?? null,
    freeCancel: !!o.isFreeCancellation,
    where: o.supplier.loc?.label ?? '',
    fuel: o.fuelPolicy?.title ?? '',
    deskClosed: !!o.pickupClosingInfo?.isPickupOutsideWorkingHours,
    url: 'https://www.discovercars.com' + o.bookUrl,
  }));
}

function parseDoYouSpain(html, url) {
  return html.split(/(?=<article )/).filter((a) => a.startsWith('<article ')).map((a) => {
    const t = strip(a);
    const price = money((a.match(/class="price pr-euros">([^<]+)</) || [])[1]);
    if (price === null) return null;
    const zero = /Zero Excess/.test(t);
    const ex = decode(a).match(/with an excess of (?:<[^>]+>)?\s*([^<]+)</);
    return {
      source: 'DoYouSpain',
      supplier: (a.match(/cl--car-rent-logo">\s*<img[^>]*alt="([^"]+)"/) || [])[1] ?? '?',
      rating: /Insufficient data/.test(t) ? null : money((a.match(/score-total">([^<]+)</) || [])[1]),
      car: strip((a.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) || [])[1] ?? '?'),
      automatic: /<li value="A">/.test(a) || /\bAutomatic\b/.test(t),
      price,
      zeroExcess: zero,
      excess: zero ? 0 : ex ? money(ex[1]) : null,
      deposit: /No deposit required/.test(t) ? 0 : null,
      coverAddOn: zero ? 0 : null,
      freeCancel: !/Non-Refundable/i.test(t) && /Cancellation/i.test(t),
      where: /Free Shuttle/.test(t) ? 'Free shuttle' : /On airport/i.test(t) ? 'On airport' : '',
      fuel: (t.match(/Fuel Policy: (Full\/Full|Full\/Empty(?: \(Refund\))?|Like for like)/) || [])[1] ?? '',
      deskClosed: false,
      url,
    };
  }).filter(Boolean);
}

function parseAutoReisen(json) {
  if (!json.success) throw new Error(json.error?.message ?? 'AutoReisen error');
  return json.modelos.map((m) => ({
    source: 'AutoReisen (direct)', supplier: 'AutoReisen', rating: null, car: m.nombre,
    automatic: m.transmision === 'automatico', price: m.precio_total,
    // Section 6 of its terms: zero excess, no deposit, free cancellation on every rate.
    zeroExcess: true, excess: 0, deposit: 0, coverAddOn: 0, freeCancel: true,
    where: 'In terminal', fuel: 'Same to same', deskClosed: false,
    url: 'https://www.autoreisen.com/car-hire/car-hire.php',
  }));
}

// Price with the excess removed, or null when no such price is known.
const covered = (o) => (o.coverAddOn === null ? null : Math.round((o.price + o.coverAddOn) * 100) / 100);

function pick(offers) {
  const ok = offers.filter((o) => !o.deskClosed);
  const cheapest = (f, key = (o) => o.price) => ok.filter(f).sort((a, b) => key(a) - key(b))[0] ?? null;
  return {
    'Zero excess, any gearbox': cheapest((o) => o.zeroExcess),
    'Zero excess, automatic': cheapest((o) => o.zeroExcess && o.automatic),
    'Basic cover (excess applies), any gearbox': cheapest((o) => !o.zeroExcess),
    'Basic cover (excess applies), automatic': cheapest((o) => !o.zeroExcess && o.automatic),
    'Basic + site cover add-on, any gearbox': cheapest((o) => !o.zeroExcess && covered(o) !== null, covered),
  };
}

// Offers meeting the trip's requirements, cheapest first.
const matching = (offers, { automatic = false, zeroExcess = true } = {}) => offers
  .filter((o) => !o.deskClosed && (!automatic || o.automatic) && (!zeroExcess || o.zeroExcess))
  .sort((a, b) => a.price - b.price);

// Build a trip from the GitHub form's fields (passed as environment variables).
function tripFromForm(env) {
  const field = (name, re, hint) => {
    const v = (env[name] ?? '').trim();
    if (!re.test(v)) throw new Error(`${name.toLowerCase().replace('_', ' ')}: "${v}" is not valid, use ${hint}`);
    return v;
  };
  const date = /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, time = /^([01]\d|2[0-3]):[0-5]\d$/;
  const at = (k) => `${field(`${k}_DATE`, date, 'YYYY-MM-DD')}T${field(`${k}_TIME`, time, '24-hour HH:MM')}`;
  const trip = {
    currency: field('CURRENCY', /^(GBP|EUR|USD)$/, 'GBP, EUR or USD'),
    budget: Number(field('BUDGET', /^\d+(\.\d+)?$/, 'a number')),
    automatic: env.AUTOMATIC === 'true', zeroExcess: env.ZERO_EXCESS === 'true',
    pickup: at('PICKUP'), dropoff: at('RETURN'),
    driverAge: Number(field('DRIVER_AGE', /^(1[89]|[2-9]\d)$/, 'an age from 18 to 99')),
    residence: field('RESIDENCE', /^[A-Z]{2}$/, 'a two-letter country code such as GB'),
    locations: { discovercars: 3865, doyouspain: 'TNF02', autoreisen: 2 },
  };
  if (trip.dropoff <= trip.pickup) throw new Error('return must be after pick-up');
  if (new Date(trip.pickup) < new Date()) throw new Error('pick-up is in the past');
  return trip;
}

module.exports = { matching, tripFromForm, money, parseDiscoverCars, parseDoYouSpain, parseAutoReisen, covered, pick };
