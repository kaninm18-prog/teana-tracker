# Teana Tracker

Fuel, maintenance and repair log for a Nissan Teana. `index.html` is the app; `src/*.gs` is its Google Apps Script backend, which stores everything in a Google Sheet.

## Deploying

Pushing to `main` deploys both halves:

- **App:** GitHub Pages publishes it.
- **Backend:** `.github/workflows/deploy-backend.yml` runs lint and tests, backs up the live Apps Script code, uploads `src/*.gs` and updates the existing deployment, so its URL never changes.

Don't edit code in the Apps Script editor: the next deploy overwrites it.

One-time setup:

1. **Apps Script → Project Settings → Script Properties:** add `SHEET_ID` and `SECRET`. If the live code still has them written in it, empty both values there and save.
2. **GitHub → Settings → Secrets and variables → Actions:** add the secrets `CLASPRC_JSON` and `DEPLOYMENT_ID` and the variable `SCRIPT_ID`. The top of the workflow file says where to find each.

Never put secrets, IDs or the Apps Script URL in code or commits. This repo is public.

## Checks

`npm ci`, then `npm run check` (lint and tests).
