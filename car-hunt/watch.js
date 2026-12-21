#!/usr/bin/env node
// Unattended price watch: searches, then sends a phone notification through ntfy when something changed.
// Logs may be public, so this prints offer counts only: never dates, prices, links or raw error text.
const fs = require('fs'), path = require('path');
const { search } = require('./hunt');
const { matching, decide } = require('./lib');

const { TRIP_JSON, NTFY_TOPIC, NTFY_SERVER = 'https://ntfy.sh', MANUAL } = process.env;
const stateFile = path.join(__dirname, 'state', 'last.txt');

async function notify(msg) {
  const r = await fetch(NTFY_SERVER, { method: 'POST', body: JSON.stringify({ topic: NTFY_TOPIC, ...msg }) });
  if (!r.ok) throw new Error('notify');
}

async function main() {
  if (!TRIP_JSON || !NTFY_TOPIC) { console.log('Not configured: add the TRIP_JSON and NTFY_TOPIC secrets.'); return; }
  let cfg;
  try { cfg = JSON.parse(TRIP_JSON); } catch { console.log('TRIP_JSON is not valid JSON.'); process.exitCode = 1; return; }
  if (new Date(cfg.pickup) < new Date()) { console.log('Trip has started: nothing to watch.'); return; }

  const [run] = await search({ ...cfg, alternatives: [] });
  for (const s of run.sources) console.log(`${s.name}: ${s.error ? 'failed' : s.note ? 'has cars' : s.count + ' offers'}`);

  const [best, ...rest] = matching(run.offers, cfg);
  const note = run.sources.find((s) => s.note);
  const last = fs.existsSync(stateFile) ? fs.readFileSync(stateFile, 'utf8') : '';
  const d = decide({ price: best?.price ?? null, target: cfg.budget, note: !!note, last, manual: MANUAL === 'true' });

  if (d.send) {
    const line = (o) => `${o.price.toFixed(2)} ${cfg.currency}: ${o.car}${o.automatic ? ' (auto)' : ''}, ${o.supplier} ${o.rating ?? ''}, excess ${o.excess ?? '?'}, deposit ${o.deposit ?? '?'}, ${o.freeCancel ? 'free cancellation' : 'no refund'}`;
    const failed = run.sources.filter((s) => s.error).map((s) => s.name);
    await notify({
      title: best ? `${d.hit ? 'Within budget' : 'Car price'}: ${best.price.toFixed(2)} ${cfg.currency}` : 'No matching car found',
      message: [`${cfg.pickup.replace('T', ' ')} to ${cfg.dropoff.replace('T', ' ')}`, ...[best, ...rest.slice(0, 2)].filter(Boolean).map(line),
        note && `${note.name}: ${note.note}`, failed.length && `Could not check: ${failed.join(', ')}`].filter(Boolean).join('\n'),
      priority: d.hit || note ? 5 : 3, ...(best && { click: best.url }),
    });
  }
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, d.state);
  console.log(d.send ? 'Notification sent.' : 'No change.');
  if (run.sources.every((s) => s.error)) process.exitCode = 1;
}
main().catch(() => { console.log('Run failed (details withheld from public logs).'); process.exitCode = 1; });
