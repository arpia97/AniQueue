# AniQueue

A dark, local editor for your AniList and MyAnimeList Watching lists. Use one account or both.

## Start on Windows

1. If you downloaded a ZIP, extract the whole folder.
2. Double-click **Start AniQueue.cmd**. It opens a browser and a local server window. Keep that window open while editing. If your browser doesn't open, use the private start link printed in the window.
3. Try the demo or choose **Connect accounts**. Simulated updates and demo history stay in the open tab across refreshes. Close the tab to end the demo session.
4. Close the server window when finished. To reopen, run the launcher again.

Requires Python 3.10 or later. There are no additional packages. The alternative terminal command is `python -I -B aniqueue.py` from this folder.

## Connect your accounts

Register one personal API client on each service you want to use. Each callback must match exactly, including the port and path. Use the same browser for the app and the sign-in.

| Service | Client registration | Redirect URL | Enter in AniQueue |
|---|---|---|---|
| AniList | [Developer settings](https://anilist.co/settings/developer) → Create New Client | `http://127.0.0.1:8765/callback/al` | Client ID and client secret |
| MyAnimeList | [API configuration](https://myanimelist.net/apiconfig) → existing client or Create ID | `http://127.0.0.1:8765/callback/mal` | Client ID and Client Secret if issued |

If your MAL app page shows a **Client Secret**, paste it in the masked Client Secret field as well as entering the Client ID. Only check **MAL only issued a Client ID for this app** if the registration has no secret. Keep the secret private. For an existing registration, keep the client and verify the redirect URL. When upgrading, finish any pending edits and restart the server window using **Start AniQueue.cmd**.

For a new registration, name the client AniQueue. If a description is required, use “Personal local editor for my Watching list, episode counts and scores.” Save the registration, enter the requested details in the local app and authorize on the service's own site. After the first connection, use **Accounts** to add the other. Connect both before making edits to both lists. Changing accounts reloads the page.

## Watching list

Use **JP** (default) for romaji or **EN** for English. If English is unavailable, the original list title stays visible. Title sorting follows the displayed language. Search accepts both versions.

Choose **AniList** (default) or **MAL** under **Main site**. Click an anime title to open its page in a new tab. The browser remembers both preferences. Progress and scores still update all connected Watching entries for that show.

Click **AL** or **MAL** below a title to open that site's anime page in a new tab, regardless of your main site. This also works when the show is on only one Watching list.

For a MAL-only title, opening its AniList link looks up the public MAL anime ID on AniList. If a unique page is unavailable, the **AL** and **MAL** labels search the selected site for the title. Clicking the title itself falls back to the known page on the other site. Older History entries may lack an alternate title or page ID.

Click the pushpin on the right of a title to highlight it and keep it at the top of its column. Click again to unpin it. You can pin several shows. Your selected sort applies within each group, and search and **Hide caught up** still apply. Pins are saved in this browser and leave your AniList and MyAnimeList accounts unchanged.

**Airing** and **Finished Airing** describe the release schedule. Both columns show only anime on your Watching lists. They sit side by side on desktop and stack on narrow screens. AniQueue uses AniList's release status first, then MyAnimeList's when needed. **Other releases** appears only for Watching entries on hiatus, cancelled, unreleased or missing a status. The demo uses simulated release data.

In **Airing**, choose **Next air time** for soonest first. Undated shows appear last. Each row shows how many episodes have aired and the next scheduled episode in your browser's local time zone. These are broadcast times. Streaming availability can differ. The aired count is estimated from the next episode number minus one, or from the latest available past broadcast if no future date is listed. The app shows unknown counts and missing dates explicitly.

**To watch** counts episodes that have aired but you haven't watched. If the sites disagree, it uses the higher progress count. Hover over the count to see which episodes are next. **Caught up** means there are no known unwatched episodes. The Airing header totals the visible titles. A trailing **+** means the total excludes titles without an aired count. Choose **Most behind** to see the largest backlogs first, with unknown counts last.

Turn on **Hide caught up** in the Airing header to show only titles with at least one unwatched episode that has aired. Titles with unknown aired counts stay hidden until the schedule confirms an episode is available. This browser remembers your choice. Finished Airing is unaffected.

Schedules come from [AniList's airing schedule](https://docs.anilist.co/reference/object/airingschedule). For MAL-only shows the app sends public anime IDs to AniList for schedule lookup without MAL credentials. While the tab is visible, schedule data refreshes about every 30 minutes and shortly after a scheduled broadcast. Your watched episode count stays unchanged. Use Refresh to reload release statuses and lists.

Each column remembers its own sort order in this browser. Choose title, recent updates, episodes watched, episodes left or score. Sorts use saved values so edits stay in place until you save. If progress or scores differ, sorting uses the higher count or normalized score. Unrated entries and unknown remaining counts sort last for those respective options.

## Automatic updates

- **+** and **−** immediately send a progress change to every connected Watching entry for that title. You can also type progress or a score. Press **Enter** or leave the field to save it. Press **Escape** while typing to cancel. There is no review screen.
- JP uses MAL's main title for MAL-only entries. Search also accepts Japanese titles and aliases. Entries are matched by unique MAL ID. A dash beside AL or MAL means the anime is missing from that Watching list.
- **Out of sync** shows differing episode counts or ratings. The controls start at the higher count and set both entries to the new value. The circular arrow matches the lower count to the higher one. If totals differ, the smaller known total limits shared edits. Unknown totals show **?**.
- Enter a shared score from 1 to 10. **0** clears a rating. When the ratings differ, the field shows **Set**. Type a new score and press Enter, or click an underlined rating to use it on both sites. Only entries that need changing are updated.
- Rating colors run from red through yellow to green. Unrated entries are gray. Other scales use the equivalent position on the 10-point scale for color. AniList's 100-point scale uses ten times the entered score. The 5- and 3-point scales use the nearest proportional rating, with a minimum of 1 for a positive score. AniList-only entries with decimal or 100-point scales accept tenths.
- Rapid changes are processed in order. Keep the tab and server open while **Saving…** appears. Each service checks edited values immediately before writing. A separate edit between the check and the write can still race. If an update fails, later queued updates for that title are cancelled. Check History and refresh to verify the results.

## Finish a show

- Reach the known final episode with **+** or type the total. Use **✓** if the final count is already on a Watching entry.
- If either list already has a positive score, AniQueue moves the title to Completed immediately. Each service keeps its own rating. If the title is unrated, enter a score and choose **Finish with score**, choose **Finish without rating**, or **Cancel**.
- Only services whose confirmed total matches the final count move to Completed. The title leaves the corresponding Watching lists. AniQueue does not set a finish date. In the demo, try pressing **+** on Dandadan at 11 of 12 episodes.

## History and Revert

**History** shows confirmed changes made from this version of AniQueue, newest first, with local timestamps and the previous and new values on each service. Search by title to narrow the list. It does not import older account activity. Changes to the same title from one action appear together.

Use **Revert** to immediately restore the recorded fields for the connected accounts. Reverting a finish restores Watching status, the prior episode count, and any score changed by that action. Revert newer changes to the same field first. AniQueue rechecks the live values and rejects a conflicting revert. Successful reversions include a timestamp. If only one service succeeded, **Revert remaining** applies only to the outstanding service.

On Windows, account history is stored separately for each service and account in encrypted files under `%LOCALAPPDATA%\AniQueue\history-*.bin`, even if you did not choose to remember your sign-in. Disconnecting removes the sign-in and hides that account's history. Reconnecting the same account restores access. History files contain no sign-in tokens. On other platforms, history is held in server memory until the process exits.

## Privacy and troubleshooting

The server listens only on this computer at `127.0.0.1:8765`. Keep the start link and client details private. Credentials stay in the running server by default. Optional **Remember sign-in** stores sign-in tokens and any MAL client secret needed for token refresh encrypted with Windows user protection in `%LOCALAPPDATA%\AniQueue`. The AniList client secret is used for sign-in only. Use **Accounts → Disconnect** to delete the local sign-in. Revoke the app separately on the service to cancel its authorization.

Live mode loads text data through the official services. The demo uses bundled sample entries. If the port is busy, close an earlier instance. If authorization fails, verify the client type, exact URL and browser profile. If access expires, disconnect and reconnect. A rate limit may require waiting before retrying.

See [AniList authorization](https://docs.anilist.co/guide/auth/authorization-code), [score formats](https://docs.anilist.co/reference/enum/scoreformat), [list mutations](https://docs.anilist.co/reference/mutation), [MyAnimeList authorization](https://myanimelist.net/apiconfig/references/authorization) and [MyAnimeList API v2](https://myanimelist.net/apiconfig/references/api/v2).

