# The bundled phishing list snapshot

`src/consts/phishing/snapshot.json` is a copy of the relayer's phishing list (scam domains and
addresses). `src/consts/phishing/bundled/phishing-list.bin` is the same list as a compact binary file.
Every build ships with that file.

## Rules

- NEVER edit `snapshot.json` or `phishing-list.bin` by hand. Always run the script. It writes both
  (`buildPhishingListBinary.ts` builds the binary), and a test fails when they do not match.
- NEVER import `snapshot.json` from app or library code. It must not go into a JS bundle.
- NEVER add another file to `src/consts/phishing/bundled`. The Android app ships everything in it.
- The app keeps the changes downloaded since the bundle as plain strings (`libs/phishingList`), and
  only the bundled list as hashes. Keep it one way. NEVER make the storage depend on the size of
  the changes at runtime (for example hashing them above a limit).

## How to update it

- Run `npm run phishing:update:snapshot` (`scripts/updatePhishingSnapshot.ts`). It gets the full
  list from the relayer in one request and writes the snapshot: the version, then the addresses
  (lowercase) and the domains, each list sorted, with no duplicates and one entry per line. Then it
  builds the binary file from the snapshot.
- `.github/workflows/update-phishing-snapshot.yml` runs it every Monday. When the list changed, it
  opens a PR, runs the unit tests and the lint and type check on it, and merges it if they pass. An
  update that passes gets no review.
- Set `PHISHING_SNAPSHOT_SUMMARY_PATH` to also write the summary (versions, counts, added and
  removed entries) to a file.

## What the checks do

The update fails and writes nothing when:

- the response is not `{ version, addresses, domains }`, with a positive whole number as version and
  lists of strings
- an address is not `0x` and 40 hexadecimal characters
- a domain is empty, or has an uppercase letter, a space, a control character, a non-ASCII
  character, a trailing dot or a leading `www.`. A domain can have a path or a port
  (`sites.google.com/view/x`, `example.top:448`); the script keeps them as they are
- the version is lower than the version of the committed snapshot
- the version is the same as the committed snapshot, but the domains or the addresses are not. A version must always give the same list. "Allow a smaller list" does not skip this check
- the domains or the addresses are more than 5% fewer than in the committed snapshot. This can be
  a partial list from the relayer

## When the update fails

The workflow opens a draft "update failed" PR with the error and tags the maintainers. New builds
ship the older snapshot until you fix it.

1. Read the error. Get the list from the relayer and examine the entries that the error shows.
2. If the relayer sent a bad list, fix the relayer, then run the workflow again from the Actions
   tab.
3. If many domains or addresses really were removed, run the workflow with "Allow a smaller list"
   (locally: `PHISHING_SNAPSHOT_ALLOW_SHRINK=true`).
4. If the relayer's version really went back (e.g. its data was rebuilt), delete `snapshot.json`,
   run the script, and examine the diff before you commit it.
5. Never loosen a check only to make an update pass.
