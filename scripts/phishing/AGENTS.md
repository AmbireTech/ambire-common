# The bundled phishing list snapshot

`src/consts/phishing/snapshot.json` is a copy of the relayer's phishing list (scam domains and
addresses). Every build ships with it.

## Rules

- NEVER edit `snapshot.json` by hand. Always run the script.

## How to update it

- Run `npm run phishing:update:snapshot` (`scripts/updatePhishingSnapshot.ts`). It gets the full
  list from the relayer in one request and writes the snapshot: the version, then the addresses
  (lowercase) and the domains, each list sorted, with no duplicates and one entry per line.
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
- the version is the same as the committed snapshot, but the domains or the addresses are not. A version must always give the same list.
- the domains or the addresses are more than 5% fewer than in the committed snapshot. This can be
  a partial list from the relayer
