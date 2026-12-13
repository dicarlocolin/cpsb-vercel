# CyPat Scoreboard — Vercel website

Browser-based CyberPatriot scoreboard. This repository has no Electron dependency, desktop packaging, Python requirement, or required database for local development. The original desktop app is maintained separately at https://github.com/dicarlocolin/cpsb.

## Run locally

Use Node.js 22. Run `npm ci`, then `npm start`, and open http://localhost:8000. Set `PORT` to change the local port. Run `npm test` for API, activity, history, graph, and timestamp checks. The local server and Vercel Functions use the same API implementation.

## Export a snapshot

Click **Export** to freeze the current table in its displayed order. Choose teams, visible columns (including calculated fields and individual image scores), and whether to include the scoreboard name. Download a PNG, SVG, standalone HTML page, or image-based PDF with up to 30 teams per page. Selection does not change the live scoreboard.

## Deploy to Vercel

1. Use this repository: https://github.com/dicarlocolin/cpsb-vercel (branch `main`).
2. Import `dicarlocolin/cpsb-vercel` into Vercel and use `main` as the production branch.
3. Use the repository root as the Root Directory. `vercel.json` selects the **Other** framework preset, serves `public`, and disables the build command. Do not select `public` as the project root: the sibling `api` and `lib` folders are required.
4. Configure the shared Firebase cache below, then deploy.
5. Check `/api/scores`, open a followed team's details, and confirm polling and graph updates on the preview. Then publish/promote the deployment and optionally connect a custom domain in Vercel.

You can also deploy the current branch using `npx vercel` for a preview and `npx vercel --prod` for production. These commands require a Vercel account and may prompt to link a project.

## Shared Firebase cache

1. Create a dedicated Firebase Realtime Database in locked mode. Keep public reads and writes denied. Give a dedicated Google service account Realtime Database read/write access in this project.
2. Set two **server-only** Vercel environment variables. Set `FIREBASE_DATABASE_URL` to the database root URL (for example `https://project-default-rtdb.firebaseio.com`) and `FIREBASE_SERVICE_ACCOUNT_JSON` to the complete service account key JSON. Keep credentials out of public files and Git. Use a separate database for previews.
3. Redeploy. Open the scoreboard, check for `cpsb/v1/board` in Firebase, then open a second browser and confirm the saved timestamp is visible before live data arrives. A request to `/api/scores?cached=1` only reads storage. A cold cache returns `data: null`.
4. Without either variable, development uses temporary process memory. It cannot share data across instances or preserve a finished round after restart. Setting only one variable is a configuration error.

Clients read through Vercel. Only visible pages schedule automatic checks. One conditional Firebase write claims each due refresh across Vercel instances. The shared standings and five-minute activity feed are checked together on demand. Only active followed teams with enabled image or vulnerability columns request image data. Opening a team uses saved details for inactive and unknown teams and fetches missing charts or images on demand. Automatic updates pause for these teams. No cron job or unattended worker runs.

The timestamp button requests fresh upstream data through Vercel with a shared five-second cooldown per resource. Other viewers see the result on their next check. Empty or failed responses preserve the last valid snapshot and original timestamp. Saved snapshots use gzip and base64 to preserve chart gaps and arrays. There is no official round ID. Archive and clear `cpsb/v1` between rounds if team IDs will be reused. Only already cached teams and charts are available offline from CyberPatriot. Firebase and Vercel must remain reachable.


## Settings, history, and activity

On score updates, the Score and CCS Score columns independently turn blue (`#5789FF`) for gains or red (`#FF383C`) for losses. The color holds for five seconds, then fades to white over one second. Initial and unchanged scores stay white; sorting or opening details preserves the highlight timing. Each new score change restarts the effect.

Configure team IDs, aliases, columns, formulas, time zones, refresh interval (30–3600 seconds), and panel height in the interface. Settings persist in browser storage. The table initially sorts by Pos in ascending order.

Score displays the public overall total, including CCS, Cisco Quiz, Cisco PT, and any published adjustment. CCS Score displays the CCS component. Configure → Visible columns also offers Cisco PT and Cisco Quiz individually. Calculated columns can use `Score`, `CCSScore`, `NetAcadPT`, and `NetAcadQuiz`. Existing saved Score formulas migrate to `CCSScore` to preserve their results; existing visible Score columns gain the new overall Score alongside CCS Score. The default PPM formula continues to use CCS Score. Team details show all four scores; history graphs and sound alerts continue to track CCS scores. Unavailable scores display an em dash.

The scoreboard adds a sortable CCS score column for each image reported by a followed team. Configure → Visible columns → Individual image scores controls those columns. Open a team to see each image’s score, vulnerabilities found and remaining, penalties, and reported play time in the configured time format. When the public feed omits image play time, the details can show the elapsed span between the first and last public score reports for that image.

Configure → Score sound lets you upload a `.wav` file (no application size cap; available browser storage and memory apply), choose one followed team, and test the recording. Confirm saves the sound and team in this browser with the rest of the configuration. Selecting Off pauses alerts while keeping the uploaded recording; Remove sound clears it on Confirm. Cancel discards sound edits. Recordings are stored in IndexedDB separately from the settings, so larger files do not fill localStorage. Previously saved recordings continue working and migrate on Confirm. Recordings stay on the device and are not uploaded to a server or shared with other visitors.

A sound plays once per successful score refresh when the selected team's CCS total increases relative to its previous valid score in this page session. The first sample, unchanged scores, decreases, missing/invalid scores, and other teams' changes stay silent. Changing the configuration starts a new baseline. Confirm or Test sound enables browser audio; after a reload, click Enable sound in the header. Alerts require an open page and follow its refresh interval; hidden tabs pause polling. If browser storage is blocked or full, Confirm reports the error and preserves the previous settings.

Visit `/lasa` to return to the home page and load the LASA CyberPatriot preset: all 14 LASA teams and aliases, HH:MM:SS, local timestamps, a 30-second refresh interval, all columns except Division/Tier/Location/Images (including Score, CCS Score, Cisco PT, and Cisco Quiz), and CCS-based PPM/PPH formulas. This replaces the saved scoreboard settings in that browser. The home page then uses the saved settings normally; revisit `/lasa` to reapply the preset.

The public image-history graph and its summed total come from CyberPatriot. Per-image gaps remain gaps; the summed total carries forward each image's last known score once it first reports. Times default to UTC and can display in the device's local zone.

Observed CCS totals are saved **in this browser**, for followed teams only, with up to seven days / 3,000 points per team (up to 50 teams). They do not sync across devices or visitors and do not import the existing local SQLite database. Removing a team prunes its observed history on the next successful poll. Clearing site data clears observations. If browser storage is blocked or full, current-session observations remain available but may not survive reloads. Preview URLs and custom domains have separate browser storage.

Activity uses the official five-minute Active Teams list. Three consecutive fresh polls with unchanged source play time mark a listed team inactive; a changed time reactivates it. Counters are shared in the saved board. Missing/stale activity becomes Unknown; clocks freeze when stale. Inactive team details and optional vulnerability totals pause until activity resumes. Unchanged inactive scores do not create extra history samples, but final score changes are retained.

Automatic checks wait at least 30 seconds after the previous score request completes, including pending responses. Longer configured intervals are respected. The on-screen clocks update locally every second. The shared cache stores the latest scores, while observed score history stays local.

## Public data limitations

Scores are provisional public values and may exclude penalties. Warning codes M/S/T/U are source warnings, not numerical penalties. Overall reflects source ordering. Public APIs are undocumented and may change; failures retain prior displayed data and show an error. The source does not explicitly identify the round. Clear site observations between rounds to avoid mixing history.

Source: https://scoreboard.uscyberpatriot.org/

## Search and school access

The canonical homepage is https://dicar.lol/. If the final hostname changes, update the canonical link in `public/index.html`, `public/robots.txt`, `public/sitemap.xml`, and the search test together. Keep previews out of search. After publishing, check the production homepage without signing in, verify the domain in Google Search Console, submit the sitemap and inspect the live homepage.

Test the exact production URL on a managed student device on school Wi-Fi. Verify that Configure saves, scores load, a team chart opens and downloads work. The browser requests scores and charts from the same origin. Google Fonts is optional. If the filter blocks the domain, give school IT the URL, block category and a description of the tool as an unofficial educational competition scoreboard for public CyberPatriot results.

## Moving existing browsers to dicar.lol

Attach both `cpsb.vercel.app` and `dicar.lol` to the same production deployment. Keep the old domain serving the application. A redirect in Vercel or DNS forwarding would skip the old origin's browser storage. Verify that `https://dicar.lol/move-ready.txt` returns `cpsb-migration-v1` with the CORS header for the old origin. If that check fails the old app continues working. Preview hosts and localhost skip migration.

Open the old URL in the browser profile where the scoreboard was configured. Small settings, panel height and score histories travel in a temporary URL fragment. The fragment is encoded, not encrypted. It may be visible in the address bar or to browser extensions. The app removes it before starting analytics. Never share a transfer URL. WAV files and larger histories use a user-opened tab and origin-checked messages. If the browser suppresses referrers, choose Retry transfer to use that tab flow.

Before rollout, check a saved board with an alias and a graph, then a separate profile with a WAV alert. Verify the clean destination URL, success message, settings and audio. Edit the destination, revisit the old URL and confirm the newer settings survive. No source data is deleted. The transfer runs per browser profile and does not sync data across devices.
