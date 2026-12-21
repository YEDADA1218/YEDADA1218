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
- The report names any source that failed. The exit code is 1 only if all of them did.
- Location ids are set for Tenerife South airport. Other airports need their own ids from each site.

Cicar is not queried, because its robots.txt disallows automated booking searches. Check it by hand at cicar.com.
Zero excess can still exclude items such as tyres, glass and keys, so read the offer's rental conditions.

## Run it on GitHub

Actions > Car price search > **Run workflow**, fill in the form, then open the run: the prices are on its Summary page.
In a public repository the form values and results are public too. Use a private copy to keep travel dates private.
