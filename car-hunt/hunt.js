#!/usr/bin/env node
// Compare live car-hire prices for the trip in trip.json. Read-only: it never books or sends personal details.
const fs = require('fs'), path = require('path'), { randomUUID } = require('crypto');
const { chromium } = require('playwright');
const { parseDiscoverCars, parseDoYouSpain, parseAutoReisen, covered, pick, matching } = require('./lib');

const eur = (n) => (n === null ? '?' : `${n.toFixed(2)}`);

async function discoverCars(browser, t, cfg) {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 1200 } });
  try {
    await ctx.addCookies([{ name: 'currency', value: cfg.currency, domain: 'www.discovercars.com', path: '/' }]);
    const page = await ctx.newPage();
    const sq = Buffer.from(JSON.stringify({
      PickupLocationId: cfg.locations.discovercars, DropOffLocationId: cfg.locations.discovercars,
      PickupDateTime: t.pickup + ':00', DropOffDateTime: t.dropoff + ':00',
      ResidenceCountry: cfg.residence, DriverAge: cfg.driverAge, Hash: '',
    })).toString('base64');
    const wait = page.waitForResponse((r) => r.url().includes('/api/v2/search/') && r.ok(), { timeout: 45000 });
    wait.catch(() => {});
    await page.goto(`https://www.discovercars.com/search/${randomUUID()}?sq=${encodeURIComponent(sq)}&searchVersion=2`,
      { waitUntil: 'domcontentloaded', timeout: 30000 });
    const json = await (await wait).json();
    const cur = json.data.offers[0]?.price.formatted ?? '';
    const sign = { EUR: '€', GBP: '£', USD: '$' }[cfg.currency];
    if (cur && !(sign && cur.includes(sign))) throw new Error(`expected ${cfg.currency}, got ${cur}`);
    return parseDiscoverCars(json);
  } finally { await ctx.close(); }
}

async function doYouSpain(browser, t, cfg) {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    await page.goto('https://www.doyouspain.com/index.htm', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const d = (s) => s.slice(0, 10).split('-').reverse().join('/');
    const list = page.waitForURL(/\/do\/list\/en\?s=/, { timeout: 40000, waitUntil: 'domcontentloaded' });
    list.catch(() => {});
    await page.evaluate((v) => {
      const f = document.createElement('form'); f.method = 'post'; f.action = '/do/list/en';
      for (const [name, value] of Object.entries(v)) {
        const i = document.createElement('input'); i.type = 'hidden'; i.name = name; i.value = value; f.append(i);
      }
      document.body.append(f); f.submit();
    }, {
      pickup: '', dropoff: '', fechaRecogida: d(t.pickup), fechaDevolucion: d(t.dropoff),
      edad: cfg.driverAge, chkAge: 'SI', child_seat: 0, booster: 0, pais: cfg.residence,
      destino: cfg.locations.doyouspain, destino_final: cfg.locations.doyouspain,
      horarecogida: t.pickup.slice(11, 13), minutosrecogida: t.pickup.slice(14, 16),
      horadevolucion: t.dropoff.slice(11, 13), minutosdevolucion: t.dropoff.slice(14, 16),
    });
    await list;
    const code = () => page.locator('body').getAttribute('data-currency-code');
    await page.locator('article').first().waitFor({ state: 'attached', timeout: 15000 });
    if (await code() !== cfg.currency) {
      await Promise.all([
        page.waitForEvent('domcontentloaded', { timeout: 30000 }),
        page.evaluate((c) => document.querySelector(`span[data-currency="${c}"]`).click(), cfg.currency),
      ]);
      await page.locator('article').first().waitFor({ state: 'attached', timeout: 15000 });
      if (await code() !== cfg.currency) throw new Error(`could not switch to ${cfg.currency}`);
    }
    return parseDoYouSpain(await page.content(), page.url());
  } finally { await ctx.close(); }
}

// AutoReisen publishes this endpoint for assistants: https://www.autoreisen.com/api/ia/ (always in EUR)
async function autoReisen(browser, t, cfg) {
  const ctx = await browser.newContext();
  try {
    const o = cfg.locations.autoreisen;
    const q = new URLSearchParams({
      oficina_recogida: o, oficina_devolucion: o,
      fecha_recogida: t.pickup.slice(0, 10), hora_recogida: t.pickup.slice(11),
      fecha_devolucion: t.dropoff.slice(0, 10), hora_devolucion: t.dropoff.slice(11),
    });
    // Loaded as a page, not ctx.request, so it goes through the browser's proxy settings.
    const r = await (await ctx.newPage()).goto(`https://www.autoreisen.com/api/ia/v1/precios?${q}`, { timeout: 20000 });
    const offers = parseAutoReisen(await r.json());
    // Never mix currencies in the ranking: surface the euro price instead of comparing it.
    const match = matching(offers, cfg);
    if (cfg.currency !== 'EUR') {
      if (match.length) throw Object.assign(new Error(`${match.length} matching cars from EUR ${match[0].price}`), { note: true });
      return [];
    }
    return offers;
  } finally { await ctx.close(); }
}

async function search(cfg) {
  const trips = [{ label: 'Your dates' }, ...(cfg.alternatives ?? [])]
    .map((a) => ({ pickup: cfg.pickup, dropoff: cfg.dropoff, ...a }));
  const sources = { DiscoverCars: discoverCars, DoYouSpain: doYouSpain, AutoReisen: autoReisen };
  const names = Object.keys(sources);
  const browser = await chromium.launch();
  try {
    return await Promise.all(trips.map(async (t) => {
      const res = await Promise.allSettled(names.map((n) => sources[n](browser, t, cfg)));
      return { ...t, offers: res.flatMap((r) => r.value ?? []),
        sources: names.map((name, i) => (res[i].status === 'fulfilled'
          ? { name, count: res[i].value.length }
          : { name, [res[i].reason.note ? 'note' : 'error']: res[i].reason.message.split('\n')[0] })) };
    }));
  } finally { await browser.close(); }
}

async function main() {
  const cfgPath = process.argv[2] ?? path.join(__dirname, 'trip.json');
  if (!fs.existsSync(cfgPath)) { console.error(`Missing ${cfgPath}: copy trip.example.json to trip.json.`); process.exit(2); }
  const cfg = JSON.parse(fs.readFileSync(cfgPath));
  const outDir = path.join(__dirname, 'results');
  const runs = await search(cfg);
  const out = [`# Car hire report, ${new Date().toISOString().slice(0, 16)}Z`, '', `Budget ${cfg.budget} ${cfg.currency}. Prices are totals.`];
  for (const r of runs) {
    out.push('', `## ${r.label}: ${r.pickup} to ${r.dropoff}`, '', r.sources.map((s) => `${s.name}: ${s.error ? 'FAILED ' + s.error : s.note ?? s.count + ' offers'}`).join(' · '), '',
      '| Need | Total | In budget | Car | Supplier (rating) | Excess | Deposit | Cancel | Pick-up | Via |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const [k, o] of [['**Best match for your filters**', matching(r.offers, cfg)[0] ?? null], ...Object.entries(pick(r.offers))]) {
      if (!o) { out.push(`| ${k} | none found | | | | | | | | |`); continue; }
      const total = k.startsWith('Basic +') ? covered(o) : o.price;
      out.push(`| ${k} | ${eur(total)} | ${total <= cfg.budget ? 'yes' : 'over by ' + eur(total - cfg.budget)} | ${o.car}${o.automatic ? ' (auto)' : ''} | ${o.supplier} (${o.rating ?? 'n/a'}) | ${eur(o.excess)} | ${eur(o.deposit)} | ${o.freeCancel ? 'free' : 'no refund'} | ${o.where} | [${o.source}](${o.url}) |`);
    }
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'latest.json'), JSON.stringify(runs, null, 1));
  fs.writeFileSync(path.join(outDir, 'latest.md'), out.join('\n') + '\n');

  // One line per run so price movement is visible over time.
  const best = pick(runs[0].offers)['Zero excess, any gearbox'];
  const hist = path.join(outDir, 'history.csv');
  if (!fs.existsSync(hist)) fs.writeFileSync(hist, 'time,best_zero_excess,supplier\n');
  fs.appendFileSync(hist, `${new Date().toISOString()},${best?.price ?? ''},${best?.supplier ?? ''}\n`);
  console.log(out.join('\n'));
  if (runs.some((r) => r.sources.some((s) => s.error))) process.exitCode = 1;
}

module.exports = { search };
if (require.main === module) main();
