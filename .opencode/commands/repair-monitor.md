---
description: Full SDLC lifecycle for desidime-monitor — detect DOM drift, fix parsing, validate, redeploy.
agent: codebase-onboarding-engineer
---

# SDLC Remediation: DesiDime Monitor

## Context
The file is `desidime-monitor.js` in the project root (`/home/krishna/AI/Opencode_data/code-fun/`). It polls DesiDime.com/new for hot deals and sends Telegram alerts. Deployed via Belmo at `krishnak2c/desidime-monitor@main`.

## Phases

### Phase 1 — Detect
1. Read `desidime-monitor.js` — understand the current `parseDeals()` function.
2. Fetch `https://www.desidime.com/new` and run the current `parseDeals()` on it (inline or via node).
3. Assert: parsing returns ≥3 deals. If not, DOM has drifted — proceed to Phase 2.
4. Check the last 10 Telegram sends (via Belmo logs) for HTTP 400 or errors. If errors found, diagnose.

### Phase 2 — Diagnose
1. Save the raw HTML from the fetch above to `/tmp/desidime-html-sample.txt` for reference.
2. Search for `<article`, `deal-card`, `hotness_value_`, `custom-card-title` in the HTML to understand the current DOM structure.
3. Compare with the selectors/patterns in `parseDeals()`. Identify exactly what broke:
   - CSS class renames?
   - Structural changes (grid layout, new wrappers)?
   - Attribute removals (`data-gtm-deal-id`)?
   - Entity encoding changes?
4. Write your findings to the deepwork progress file: `.slim/deepwork/repair-<date>.md`

### Phase 3 — Fix
1. Update `parseDeals()` in `desidime-monitor.js` to match the new DOM.
2. Prefer Cheerio CSS selectors (already a dependency). Only fall back to raw regex if Cheerio cannot handle the structure.
3. Validate every extraction path:
   - Temp: `hotness_value_{id}` span → numeric temp, skip "New" deals
   - Title: `custom-card-title` anchor → decoded text
   - URL: `href="/deals/..."` from the title anchor
   - Price: `₹` pattern in the article
   - Deal ID: `data-gtm-deal-id` attribute on `<article>`, fallback to URL trailing digits
4. If the DOM change is structural (e.g., card wrapper renamed), update all selectors accordingly.

### Phase 4 — Validate
1. Fetch live HTML from `https://www.desidime.com/new` again.
2. Run the updated `parseDeals()` against it.
3. Assert all 5 fields are populated and non-empty for ≥3 deals.
4. Assert all deal IDs are numeric.
5. Assert food deals still work: `/\b(swiggy|instamart)\b/i` check on `d.title` (no temp floor, always shown).
6. If validation fails, return to Phase 3.

### Phase 5 — Deploy
1. `git add .opencode/commands/repair-monitor.md desidime-monitor.js package.json` (only deployable files)
2. `git commit -m "fix: adapt parseDeals to DesiDime DOM update — [brief description of what changed]"`
3. `git push`
4. Belmo auto-deploys from `main`.

### Phase 6 — Verify Deploy
1. Wait for build to finish (check `belmo_list_builds`).
2. Verify the Belmo logs show the new code running (interval banner, parsed deal count).
3. If deploy failed, diagnose and fix.

## Rollback
If the fix makes things worse:
1. `git revert HEAD --no-edit && git push`
2. Belmo auto-deploys the previous working version.

## Error Handling
- If fetch to DesiDime fails, retry once after 5s, then abort with a clear error message.
- If fix requires a new npm dependency, `npm install --save <pkg>` and commit the updated `package.json`/`package-lock.json`.
- Always surface the raw HTML snippet around the broken selector in the diagnosis output for review.
