import {Avatar, Box, Card, Flex, Stack, Text} from '@sanity/ui'
import {useMemo} from 'react'
import {useTranslation} from 'sanity/i18n'

import {STRUCTURE_INBOX_NAMESPACE} from '../constants'
import {type SnoozeState} from '../store/snoozes'
import {CountBadge} from '../ui/CountBadge'
import {initials, UnassignedAvatar} from './InboxRow'
import {type MergedRow} from './mergeItems'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Below this many open rows, a breakdown of them is a mirror rather than a
 * summary — the editor can count the list faster than they can read a
 * histogram of it. The aside column already disappears when its own sources
 * are empty; this is the same rule applied to a card that is full but
 * redundant. Arbitrary, and that's fine — what matters is that it's *a*
 * line; revisit only once a real backlog's own row count makes the case for
 * a different one.
 */
const STATS_MIN_ROWS = 12

/** Something waking within this long is worth saying even on a quiet inbox. */
const WAKE_SOON_MS = 24 * 60 * 60 * 1000

/** Rows whose source offers `assign` (so "unassigned" is a meaningful state) but nobody's on them. */
export function countUnassigned(assignableRows: readonly MergedRow[]): number {
  return assignableRows.filter((row) => !row.item.assignee).length
}

/**
 * A long display name past this length pushes an assignee row's own count
 * out of view — same problem the CSS `text-overflow: ellipsis` route this
 * replaced was fixing. Character-based, not CSS: confirmed live, Sanity
 * UI's own `Text` reports a shorter box height than its actual glyph line
 * needs at this size — harmless everywhere else on this card (nothing else
 * clips it), but any non-`visible` `overflow` value on it (required for
 * `text-overflow: ellipsis` to do anything at all) clips the *top* of every
 * character rather than truncating cleanly, on both the `Unassigned`
 * bucket and every real assignee row once real seeded data produced more
 * than one. A plain character cap sidesteps the whole overflow/`Text`
 * interaction rather than fighting it.
 */
const MAX_ASSIGNEE_LABEL_CHARS = 40

export function truncateLabel(label: string): string {
  return label.length > MAX_ASSIGNEE_LABEL_CHARS
    ? `${label.slice(0, MAX_ASSIGNEE_LABEL_CHARS - 1)}…`
    : label
}

/**
 * The longest-waiting open item's age in days, or `null` when there are none
 * or none carry a parseable `timestamp`.
 *
 * Not derivable by looking: the merged list is ordered by tone first, then
 * age within a tone (`compareMergedRows`), so the oldest thing in the inbox
 * is routinely not the bottom row. A row with no timestamp is excluded
 * rather than treated as either "brand new" or "infinitely old" — neither
 * is a fact this function actually has, and inventing one to fill a bucket
 * is exactly the mistake the now-removed age-breakdown made.
 */
export function oldestOpenAgeDays(rows: readonly MergedRow[], now: number): number | null {
  let oldest: number | null = null

  for (const row of rows) {
    const time = row.item.timestamp ? Date.parse(row.item.timestamp) : NaN
    if (!Number.isFinite(time)) continue

    const ageDays = (now - time) / DAY_MS
    // A future `timestamp` is a due date, not a wait — `types.ts:30-35`
    // documents that it may be in the future, and `todos.ts:118` uses `dueBy`.
    // Including it produced "Oldest open item: -6 days", and even ignoring the
    // sign it measured the wrong thing.
    if (ageDays < 0) continue
    if (oldest === null || ageDays > oldest) oldest = ageDays
  }

  return oldest
}

/**
 * When the next snoozed item wakes, or `null` when nothing is asleep.
 *
 * The Snoozed tab is the only state in this pane an editor cannot see from
 * the screen they are on, and it is the one they deliberately chose to stop
 * looking at — which is exactly why one line about it is worth more than a
 * histogram of the rows already in front of them. Reads `until` from the
 * snooze store directly rather than `MergedRow` itself, which carries no
 * wake time of its own — only the snooze store knows it.
 */
export function nextWake(snoozedRows: readonly MergedRow[], snoozed: SnoozeState['snoozed']): string | null {
  let earliest: string | null = null
  let earliestTime = Infinity

  for (const row of snoozedRows) {
    const until = snoozed[row.sourceName]?.[row.item.id]?.until
    if (!until) continue
    // Parsed, not string-compared: `until` is only guaranteed UTC-`Z` when it
    // came from `resolveSnoozeUntil`. A source's own `suggestSnooze` may return
    // any ISO string (`types.ts:449`), and an offset-form value sorts wrong as
    // a string.
    const time = Date.parse(until)
    if (!Number.isFinite(time)) continue
    if (time < earliestTime) {
      earliestTime = time
      earliest = until
    }
  }

  return earliest
}

/**
 * Counts only rows whose source explicitly set `overdue: true` — a
 * due-date fact, not the generic `tone` severity color, which several
 * non-overdue sources (`documentValidation`, `linkCheckerFindings`) also
 * set to `'critical'` for unrelated reasons. Never a due-date guess either:
 * `InboxItem.timestamp`'s own doc comment says it "may be in the future...
 * this field is for display only," so a past timestamp alone is not
 * evidence of overdue (most open rows have one, that is what "waiting
 * since" means).
 */
export function countOverdue(rows: readonly MergedRow[]): number {
  return rows.filter((row) => row.item.overdue === true).length
}

export interface AssigneeLoad {
  id: string
  label: string
  imageUrl?: string
  count: number
}

/**
 * Every distinct assignee across `rows`, with how many open items each has,
 * busiest first. Keyed by id, not label: two project members can share a
 * display name (a real case, not a hypothetical one), and keying on the
 * text they happen to render as would silently merge their counts.
 */
export function groupByAssigneeLoad(rows: readonly MergedRow[]): AssigneeLoad[] {
  const byId = new Map<string, AssigneeLoad>()

  for (const row of rows) {
    const assignee = row.item.assignee
    if (!assignee) continue

    const existing = byId.get(assignee.id)
    if (existing) existing.count += 1
    else byId.set(assignee.id, {id: assignee.id, label: assignee.label, imageUrl: assignee.imageUrl, count: 1})
  }

  return [...byId.values()].sort((a, b) => b.count - a.count)
}

interface InboxStatsProps {
  /** Every open row, across every main source — unfiltered, regardless of the filter bar above the list. */
  openRows: MergedRow[]
  /** Every snoozed row, across every main source — feeds `nextWake`, the one state this pane can't otherwise show. */
  snoozedRows: MergedRow[]
  /** The raw snooze store — `nextWake` reads each row's own `until` from here, since `MergedRow` carries none. */
  snoozed: SnoozeState['snoozed']
  /** Shared with the rest of the pane, so "wakes in 3 hours" doesn't drift from the clock everything else uses. */
  now: number
  /** `openRows`, restricted to sources that offer `assign` — the only ones "unassigned" means anything for. */
  assignableRows: MergedRow[]
}

/**
 * A persistent "are we on top of our content?" summary — the aside column's
 * own content now that it's always visible, not just whenever an `aside`
 * source (Releases, say) happens to have something to show.
 *
 * Deliberately unfiltered: this reads `openRows`/`assignableRows` straight,
 * never the assignee/type filter state `Inbox.tsx` also owns. The filter
 * bar narrows what one person is looking at right now; this card's job is
 * the whole-team picture underneath that, so the two stay independent.
 */
export function InboxStats(props: InboxStatsProps) {
  const {openRows, snoozedRows, snoozed, now, assignableRows} = props
  const {t} = useTranslation(STRUCTURE_INBOX_NAMESPACE)

  const unassignedCount = useMemo(() => countUnassigned(assignableRows), [assignableRows])
  const assigneeLoad = useMemo(() => groupByAssigneeLoad(openRows), [openRows])
  const oldestAgeDays = useMemo(() => oldestOpenAgeDays(openRows, now), [openRows, now])
  const wakesAt = useMemo(() => nextWake(snoozedRows, snoozed), [snoozedRows, snoozed])
  const overdueCount = useMemo(() => countOverdue(openRows), [openRows])

  const wakesSoon = wakesAt !== null && Date.parse(wakesAt) - now <= WAKE_SOON_MS
  // Decision 1: below the threshold, a breakdown is a mirror, not a
  // summary — the editor can count a short list faster than read a card
  // about it. The one exception is something about to wake: that's the
  // pane's only genuinely invisible state, worth saying even on a two-row
  // inbox, so it earns the card's space regardless of size.
  const showStats = openRows.length >= STATS_MIN_ROWS || wakesSoon
  if (!showStats) return null

  return (
    <Card border overflow="hidden" radius={3} shadow={0}>
      {/* Matches `SectionCard`'s own header treatment, not the component
          itself — `SectionCard` is built around one source's items with a
          retry-on-error path this card has no use for; a plain header plus
          a `Stack` of stat rows is simpler here than bending that component
          to fit. Matches `SectionCard`'s own header `minHeight` (58px,
          confirmed live in a running Studio) so the two stacked sidebar
          cards' headers align. */}
      <Card
        borderBottom
        paddingX={3}
        paddingY={3}
        radius={0}
        style={{alignItems: 'center', display: 'flex', minHeight: 58}}
        tone="transparent"
      >
        <Flex align="center" gap={3} paddingLeft={2}>
          <Text size={1} weight="semibold">
            {t('stats.title')}
          </Text>
        </Flex>
      </Card>

      <Stack gap={4} padding={4}>
        {(oldestAgeDays !== null || wakesAt !== null || overdueCount > 0) && (
          <Stack gap={2}>
            {oldestAgeDays !== null && (
              <Flex align="center" gap={2} justify="space-between">
                <Text muted size={1}>
                  {t('stats.oldestOpen')}
                </Text>
                <Text size={1}>{t('stats.days', {count: Math.floor(oldestAgeDays)})}</Text>
              </Flex>
            )}
            {wakesAt !== null && (
              <Flex align="center" gap={2} justify="space-between">
                <Text muted size={1}>
                  {t('stats.nextWake')}
                </Text>
                <Text size={1}>
                  {new Intl.DateTimeFormat(undefined, {month: 'short', day: 'numeric'}).format(
                    new Date(wakesAt),
                  )}
                </Text>
              </Flex>
            )}
            {overdueCount > 0 && (
              <Flex align="center" gap={2} justify="space-between">
                <Text muted size={1}>
                  {t('stats.overdue')}
                </Text>
                <Box style={{flexShrink: 0}}>
                  <CountBadge tone="critical">{overdueCount}</CountBadge>
                </Box>
              </Flex>
            )}
          </Stack>
        )}

        {(assigneeLoad.length > 0 || unassignedCount > 0) && (
          <Stack gap={2}>
            <Text muted size={0} weight="semibold">
              {t('stats.load.title')}
            </Text>
            <Stack gap={2}>
              {/* Unassigned first, not a separate stat above this list —
                  it's one more bucket of open items, same as any named
                  person's, so it belongs where the others are counted, not
                  singled out on its own line. */}
              {unassignedCount > 0 && (
                <Flex align="center" gap={2} justify="space-between">
                  {/* `minWidth: 0` on this flex item so it can actually
                      shrink below its own content width — a flex item's
                      default `min-width: auto` otherwise refuses to. The
                      label itself is pre-truncated in JS
                      (`truncateLabel`), not CSS `overflow` +
                      `text-overflow: ellipsis`: that was tried and reverted
                      — confirmed live, Sanity UI's own `Text` at this size
                      reports a shorter box height than its actual glyph
                      line needs (harmless everywhere else on this card,
                      since nothing else clips it), but any non-`visible`
                      `overflow` value on it — required for
                      `text-overflow: ellipsis` to do anything — clips the
                      *top* of every character instead of truncating
                      cleanly. Reproduced on real seeded demo data the
                      moment more than one assignee row existed. */}
                  <Flex align="center" gap={2} style={{minWidth: 0}}>
                    <UnassignedAvatar size={0} />
                    <Text size={1}>{truncateLabel(t('assignee.unassigned'))}</Text>
                  </Flex>
                  <Box style={{flexShrink: 0}}>
                    <CountBadge>{unassignedCount}</CountBadge>
                  </Box>
                </Flex>
              )}
              {assigneeLoad.map((person) => (
                <Flex align="center" gap={2} justify="space-between" key={person.id}>
                  <Flex align="center" gap={2} style={{minWidth: 0}}>
                    <Avatar initials={initials(person.label)} size={0} src={person.imageUrl} />
                    <Text size={1}>{truncateLabel(person.label)}</Text>
                  </Flex>
                  <Box style={{flexShrink: 0}}>
                    <CountBadge>{person.count}</CountBadge>
                  </Box>
                </Flex>
              ))}
            </Stack>
          </Stack>
        )}
      </Stack>
    </Card>
  )
}
