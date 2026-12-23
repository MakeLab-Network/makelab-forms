# makelab-forms

Static copies of MakeLab's activity registration forms, served by GitHub Pages:

    https://makelab-network.github.io/makelab-forms/f/<ACTIVITY_CODE>.html

**Do not edit `f/` or `index.json` by hand** - they are generated. The pages are rendered by the
registration web app itself (repo `aviost/MakeLab-GAS`, folder `WixRegistrationForm_Scripts`,
file `StaticBake.js`); `tools/bake.mjs` only pulls them, validates them and writes them here.
The workflow `.github/workflows/bake.yml` runs it every hour and publishes the result.

Why: the form embedded in the Wix pages was an Apps Script web app inside an iframe. It could not
load in under 2-3 seconds, and a Chrome signed in to more than one Google account showed Google's
error page instead of the form. A static page has neither problem. Submitting still goes to the
same Apps Script function, by a background request.

## The switch

`switch.json` is the only file meant to be edited by hand:

    { "on": true, "pct": 50 }

- `on: false` - every Wix page goes back to the embedded Apps Script form (within ~10 minutes,
  the cache time of GitHub Pages).
- `pct` - the share of visitors (0-100) that get the static form. The rest keep the embedded one.

A push to `switch.json` re-runs the bake, which copies both values into `index.json` - the file
the snippet on the Wix site reads.

`extra-codes.txt` (optional, one activity code per line) adds codes the automatic list misses.

## Nothing secret lives here

The pages are public web forms. They carry texts, dates, the payment link and the support number -
exactly what the embedded form shows to anybody. No token is used to build them.
