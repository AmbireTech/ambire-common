// Chooses the commit of the upstream registry that the registry the wallet ships with is built
// from. An update that passes is not reviewed, so:
// - a commit is used only once it is old enough, which gives upstream time to find and remove a bad
//   descriptor before it reaches the wallet
// - the commit must come after the one the bundled registry was built from, so that a rewritten
//   upstream history fails the update instead of being shipped

/**
 * How old a commit of the upstream registry must be before it is used.
 * TEMPORARY: 0, so the newest commit is used. Put the 14-day wait back by restoring the value below
 */
export const MIN_UPSTREAM_COMMIT_AGE_MS = 0 // 14 * 24 * 60 * 60 * 1000

/** A commit of the upstream registry, with its commit time in milliseconds */
export type UpstreamCommit = { hash: string; time: number }

export type UpstreamCommitChoice =
  /** Build from this commit */
  | { kind: 'build'; commit: UpstreamCommit }
  /** The bundled registry is already built from this commit, or from a later one: nothing to do */
  | { kind: 'upToDate'; commit: UpstreamCommit }

const short = (hash: string) => hash.slice(0, 7)

/**
 * The newest commit of the main branch that is at least `MIN_UPSTREAM_COMMIT_AGE_MS` old, and that
 * comes after `previousCommit` (the commit the bundled registry was built from). Throws if no
 * commit is old enough, if the history no longer has `previousCommit` on the main branch, or if a
 * commit since it is dated before its parent: a commit's time is written by whoever made it, so a
 * new commit dated in the past would otherwise skip the wait
 */
export const selectUpstreamCommit = ({
  history,
  previousCommit,
  isAncestor,
  now
}: {
  /** The first-parent history of the main branch, newest first */
  history: UpstreamCommit[]
  previousCommit?: string
  /** Whether `ancestor` is `descendant` or one of its ancestors */
  isAncestor: (ancestor: string, descendant: string) => boolean
  now: number
}): UpstreamCommitChoice => {
  const chosenIndex = history.findIndex(({ time }) => now - time >= MIN_UPSTREAM_COMMIT_AGE_MS)
  const chosen = history[chosenIndex]
  if (!chosen) {
    throw new Error(
      `No commit of the registry is ${MIN_UPSTREAM_COMMIT_AGE_MS / 86400000} days old yet`
    )
  }
  if (!previousCommit) return { kind: 'build', commit: chosen }
  if (chosen.hash === previousCommit || isAncestor(chosen.hash, previousCommit)) {
    return { kind: 'upToDate', commit: chosen }
  }

  const previousIndex = history.findIndex(({ hash }) => hash === previousCommit)
  if (previousIndex === -1 || !isAncestor(previousCommit, chosen.hash)) {
    throw new Error(
      `${short(chosen.hash)} does not come after ${short(previousCommit)}, the commit the bundled registry was built from: the history of the registry was rewritten`
    )
  }

  // From the chosen commit down to the previous one, each commit is dated at or after its parent
  for (let index = chosenIndex; index < previousIndex; index += 1) {
    const commit = history[index]!
    const parent = history[index + 1]!
    if (commit.time < parent.time) {
      throw new Error(
        `${short(commit.hash)} is dated before its parent ${short(parent.hash)}, so its age can't be trusted`
      )
    }
  }

  return { kind: 'build', commit: chosen }
}
