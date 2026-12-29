# Teana Tracker

Fuel, maintenance and repair log for a Nissan Teana. It works offline and sends new entries when it is back online.

- `index.html`, `js/app.js`, `sw.js`: the app
- `src/*.gs`: its Google Apps Script backend, which stores everything in a Google Sheet
- `js/logic.js`: calculations used by both (what is due, km/L, costs, data check). The deploy copies it into the backend.

## Deploying

Pushing to `main` deploys both halves:

- **App:** GitHub Pages publishes it.
- **Backend:** `.github/workflows/deploy-backend.yml` runs lint and tests, backs up the live Apps Script code, uploads `src/*.gs` and `js/logic.js`, and updates the existing deployment, so its URL never changes.

Don't edit code in the Apps Script editor: the next deploy overwrites it.

One-time setup:

1. **Apps Script → Project Settings → Script Properties:** add `SHEET_ID` and `SECRET`. If the live code still has them written in it, empty both values there and save.
2. **GitHub → Settings → Secrets and variables → Actions:** add the secrets `CLASPRC_JSON` and `DEPLOYMENT_ID` and the variable `SCRIPT_ID`. The top of the workflow file says where to find each.

3. **Apps Script editor:** run `setupAutomation` once to turn on email alerts and the weekly Drive backup, and accept the permissions. `stopAutomation` turns them off.

After a deploy that needs new Google permissions, run any function in the editor once to accept them.

Never put secrets, IDs or the Apps Script URL in code or commits. This repo is public.

## Checks

`npm ci`, then `npm run check` (lint and tests) and `npm run check:browser` (the whole app in a browser; needs Playwright).
