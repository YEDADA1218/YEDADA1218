# car-hunt

Compares live car-hire totals for one trip across DiscoverCars, DoYouSpain and AutoReisen, and separates
offers that truly have **zero excess** from "full insurance" offers that still carry one.
It only reads prices: it never books and never sends personal details.

```bash
cp trip.example.json trip.json   # then edit dates, budget, driver age, residence
npm ci && npx playwright install chromium
npm start                        # full report
npm test                         # offline tests
```

- `alternatives` lists date variations to price alongside the main trip.
- `results/latest.md` holds the report, `latest.json` every offer, `history.csv` the best zero-excess price per run.
- `trip.json` and `results/` are git-ignored, so travel dates are not published.
- The exit code is 1 if any source failed; the report names it.
- Location ids are set for Tenerife South airport. Other airports need their own ids from each site.

Cicar is not queried, because its robots.txt disallows automated booking searches. Check it by hand at cicar.com.
Zero excess can still exclude items such as tyres, glass and keys, so read the offer's rental conditions.

## Unattended watch

`.github/workflows/car-hunt.yml` checks prices every 3 hours and sends a phone notification through
[ntfy](https://ntfy.sh) when the best matching price or AutoReisen availability changes. It is urgent when the
price is at or below `budget`. It stops searching once the trip has started.

1. Merge to the default branch (GitHub only runs schedules from there).
2. Install the ntfy app and subscribe to a long random topic name. Anyone who knows the name can read it.
3. In Settings > Secrets and variables > Actions, add `NTFY_TOPIC` (that name) and `TRIP_JSON` (the contents of `trip.json`).
4. Actions > Car price watch > Run workflow sends a report straight away.

To change trip, edit `TRIP_JSON`. Set `automatic` and `zeroExcess` to filter. Logs in a public repository are
public, so the watcher prints offer counts only.
