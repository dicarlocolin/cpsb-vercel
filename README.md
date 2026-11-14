# CyPat Scoreboard — Vercel website

Browser-based CyberPatriot scoreboard. This repository has no Electron dependency, desktop packaging, Python requirement, or database setup. The original desktop app is maintained separately at https://github.com/dicarlocolin/cpsb.

## Run locally

Use Node.js 22. Run `npm ci`, then `npm start`, and open http://localhost:8000. Set `PORT` to change the local port. Run `npm test` for API, activity, history, graph, and timestamp checks. The local server and Vercel Functions use the same API implementation.

## Deploy to Vercel

1. Use this repository: https://github.com/dicarlocolin/cpsb-vercel (branch `main`).
2. Import `dicarlocolin/cpsb-vercel` into Vercel and use `main` as the production branch.
3. Use the repository root as the Root Directory. `vercel.json` selects the **Other** framework preset, serves `public`, and disables the build command. Do not select `public` as the project root: the sibling `api` and `lib` folders are required.
4. Deploy. No environment variables or database credentials are needed.
5. Check `/api/scores`, open a followed team's details, and confirm polling and graph updates on the preview. Then publish/promote the deployment and optionally connect a custom domain in Vercel.

You can also deploy the current branch using `npx vercel` for a preview and `npx vercel --prod` for production. These commands require a Vercel account and may prompt to link a project.

Vercel serves HTML/CSS/JavaScript directly from `public`. `/api/scores` and `/api/team` run as Node.js functions and fetch only fixed CyberPatriot upstream endpoints. The proxy avoids browser cross-origin restrictions. API responses are not cached by the CDN; instance-local caches reduce repeat upstream reads, and scheduled fresh requests bypass them. Optional image scores and vulnerability totals share up to four concurrent upstream requests for at most 50 followed teams. Requests have upstream and overall deadlines.

## Settings, history, and activity

On score updates, the Score and CCS Score columns independently turn blue (`#5789FF`) for gains or red (`#FF383C`) for losses. The color holds for five seconds, then fades to white over one second. Initial and unchanged scores stay white; sorting or opening details preserves the highlight timing. Each new score change restarts the effect.

Configure team IDs, aliases, columns, formulas, time zones, refresh interval (15–3600 seconds), and panel height in the interface. Settings persist in browser storage. The table initially sorts by Pos in ascending order.

Score displays the public overall total, including CCS, Cisco Quiz, Cisco PT, and any published adjustment. CCS Score displays the CCS component. Configure → Visible columns also offers Cisco PT and Cisco Quiz individually. Calculated columns can use `Score`, `CCSScore`, `NetAcadPT`, and `NetAcadQuiz`. Existing saved Score formulas migrate to `CCSScore` to preserve their results; existing visible Score columns gain the new overall Score alongside CCS Score. The default PPM formula continues to use CCS Score. Team details show all four scores; history graphs and sound alerts continue to track CCS scores. Unavailable scores display an em dash.

The scoreboard adds a sortable CCS score column for each image reported by a followed team. Configure → Visible columns → Individual image scores controls those columns. Open a team to see each image’s score, vulnerabilities found and remaining, penalties, and reported play time in the configured time format. When the public feed omits image play time, the details can show the elapsed span between the first and last public score reports for that image.

Configure → Score sound lets you upload a `.wav` file (no application size cap; available browser storage and memory apply), choose one followed team, and test the recording. Confirm saves the sound and team in this browser with the rest of the configuration. Selecting Off pauses alerts while keeping the uploaded recording; Remove sound clears it on Confirm. Cancel discards sound edits. Recordings are stored in IndexedDB separately from the settings, so larger files do not fill localStorage. Previously saved recordings continue working and migrate on Confirm. Recordings stay on the device and are not uploaded to a server or shared with other visitors.

A sound plays once per successful score refresh when the selected team's CCS total increases relative to its previous valid score in this page session. The first sample, unchanged scores, decreases, missing/invalid scores, and other teams' changes stay silent. Changing the configuration starts a new baseline. Confirm or Test sound enables browser audio; after a reload, click Enable sound in the header. Alerts require an open page and follow its refresh interval; background tabs can be delayed by the browser. If browser storage is blocked or full, Confirm reports the error and preserves the previous settings.

Visit `/lasa` to return to the home page and load the LASA CyberPatriot preset: all 14 LASA teams and aliases, HH:MM:SS, local timestamps, a 30-second refresh interval, all columns except Division/Tier/Location/Images (including Score, CCS Score, Cisco PT, and Cisco Quiz), and CCS-based PPM/PPH formulas. This replaces the saved scoreboard settings in that browser. The home page then uses the saved settings normally; revisit `/lasa` to reapply the preset.

The public image-history graph and its summed total come from CyberPatriot. Per-image gaps remain gaps; the summed total carries forward each image's last known score once it first reports. Times default to UTC and can display in the device's local zone.

Observed CCS totals are saved **in this browser**, for followed teams only, with up to seven days / 3,000 points per team (up to 50 teams). They do not sync across devices or visitors and do not import the existing local SQLite database. Removing a team prunes its observed history on the next successful poll. Clearing site data clears observations. If browser storage is blocked or full, current-session observations remain available but may not survive reloads. Preview URLs and custom domains have separate browser storage.

Activity uses the official five-minute Active Teams list. Three consecutive fresh polls with unchanged source play time mark a listed team inactive; a changed time reactivates it. Counters live in the page and reset on reload. Missing/stale activity becomes Unknown; clocks freeze when stale. Inactive team details and optional vulnerability totals pause until activity resumes. Unchanged inactive scores do not create extra history samples, but final score changes are retained.

Polling runs while the page is open and may be throttled in background tabs. No background collection runs when nobody is visiting. Shared or continuous historical collection would require a hosted database and a scheduled collector.

## Public data limitations

Scores are provisional public values and may exclude penalties. Warning codes M/S/T/U are source warnings, not numerical penalties. Overall reflects source ordering. Public APIs are undocumented and may change; failures retain prior displayed data and show an error. The source does not explicitly identify the round. Clear site observations between rounds to avoid mixing history.

Source: https://scoreboard.uscyberpatriot.org/
