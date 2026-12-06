import {EllipsisVerticalIcon} from '@sanity/icons/EllipsisVertical'
import {SparklesIcon} from '@sanity/icons/Sparkles'
import {BoltIcon} from '@sanity/icons/Bolt'
import {CheckmarkCircleIcon} from '@sanity/icons/CheckmarkCircle'
import {UserIcon} from '@sanity/icons/User'
import {Avatar, Box, Button, Card, Checkbox, Flex, Stack, Text} from '@sanity/ui'
import {Menu, MenuButton, MenuDivider, MenuItem} from '@sanity/ui/menu'
import {type CSSProperties, type MouseEvent, useCallback, useId, useMemo, useRef, useState} from 'react'
import {useCurrentUser} from 'sanity'
import {useTranslation} from 'sanity/i18n'
import {useRouter} from 'sanity/router'
import {styled} from 'styled-components'

import {AssessmentUnavailableError} from '../ai/assessment'
import {STRUCTURE_INBOX_NAMESPACE} from '../constants'
import {LanguageBadge} from '../ui/LanguageBadge'
import {RelativeTime} from './RelativeTime'
import {type FixProposal, type InboxAssessment, type InboxItem} from './types'

/**
 * A real `:hover` background, not a prop toggled by hand — confirmed live
 * that `Card`'s own CSS only applies a hover background when rendered as a
 * genuinely interactive tag (`as="button"`/`"a"`), which this row can't be:
 * it already contains its own real `<button>`s (the menu trigger, the
 * reassign avatar), and nesting `<button>` inside `<button>` is invalid
 * HTML. `--card-muted-bg-color` is `Card`'s own CSS custom property for
 * exactly this — Sanity UI's own compiled styles use it as the "subtle
 * emphasis" background elsewhere in the theme, one step up from the
 * card's own resting background but well short of `--card-border-color`
 * (confirmed live: that one is the theme's actual pressed/selected
 * shade, not hover — using it here read as "this row is being clicked,"
 * not merely "the mouse is over it"). A genuine Sanity token either way,
 * just applied through `:hover` instead of a component prop.
 */
const HoverableCard = styled(Card)`
  position: relative;

  &:hover {
    background-color: var(--card-muted-bg-color);
  }
`

/**
 * The row's destination as a real link, laid over the whole card rather than
 * wrapping it: the row already holds its own `<button>`s (checkbox, assignee
 * picker, three-dot menu, fix Apply/Dismiss), and an `<a>` around those is
 * the same invalid nesting `HoverableCard` above avoids. Being a genuine
 * `href` is the point — cmd/ctrl-click, middle-click, and the context menu's
 * "Open link in new tab" all work natively, so an editor can fix something in
 * another tab and come back to the inbox exactly where they left it.
 *
 * Its own `z-index` puts it above the row's content, and it needs one:
 * Sanity UI's `Text` is itself `position: relative` (`responsiveFont`), so
 * without it the title and subtitle painted above the link, and a cmd-click
 * on the words — the likeliest place to click — reached the card instead and
 * navigated this tab (found live). `RAISED` lifts the row's own controls
 * above the link in turn.
 */
const RowAnchor = styled.a`
  border-radius: inherit;
  inset: 0;
  position: absolute;
  z-index: 1;

  &:focus-visible {
    outline: 2px solid var(--card-focus-ring-color);
    outline-offset: -2px;
  }
`

const RAISED: CSSProperties = {position: 'relative', zIndex: 2}

// Mirrors `sanity/router`'s own `useLink`: anything but a plain left click is
// the browser's to handle (new tab, new window, download), not the router's.
function isPlainLeftClick(event: MouseEvent) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

interface InboxRowProps {
  item: InboxItem
  /** Aside rows: tighter, without the Open button. */
  compact?: boolean
  /** Already ticked off. Only ever rendered while "Show done" is on. */
  done?: boolean
  /**
   * Omit both this and `onSelectedChange` for a source with no bulk-selection
   * mechanism of its own to hook into (today, every `aside` source: ambient
   * context to glance at and open, not a worklist to multi-select and clear).
   * The row still opens via `intent`/`onEdit` either way — only the checkbox
   * and the click-to-select fallback disappear.
   */
  selected?: boolean
  /**
   * Fading out on its way to being marked done or snoozed, rather than
   * vanishing the instant the action bar is clicked — see `EXIT_ANIMATION_MS`.
   */
  leaving?: boolean
  onSelectedChange?: (item: InboxItem, selected: boolean) => void
  /**
   * The source's `assess`, if it has one — see `InboxSourceResult.assess`.
   * Offered as an "Ask AI" entry in this row's own three-dot menu (never for
   * a `compact` row, which has no menu at all — see `menuActions`), not a
   * permanently-visible link: a small text button sitting under every row's
   * title read as noise living there uninvited, especially once several rows
   * on screen each grew one. The answer itself still renders inline, below
   * the title, same as before — just only once actually asked for.
   */
  onAssess?: (item: InboxItem) => Promise<InboxAssessment>
  /** A cached assessment for this exact item, if one's on record — seeds `assessment` below so a cache hit renders instantly, with no click. */
  initialAssessment?: InboxAssessment
  /**
   * The source's `proposeFix`, if it has one and `item.fixable` says this
   * particular row is one of the eligible ones — see
   * `InboxSourceResult.proposeFix`'s own doc comment. Adds a fix entry to
   * this same three-dot menu, alongside "Ask AI" — clicking it fetches a
   * proposal and renders it inline (same slot the assess answer uses),
   * with its own Apply/Dismiss rather than writing anything immediately.
   *
   * The entry reads "Quick fix" when `item.quickFixable` says the answer is
   * free and instant, and "Fix with AI" otherwise.
   */
  onProposeFix?: (item: InboxItem, options?: {instantOnly?: boolean}) => Promise<FixProposal | null>
  /** Called once a proposal has really been written, so the list can confirm it somewhere that outlives this row. */
  onFixApplied?: (item: InboxItem, summary: string) => void
  /**
   * Opens this one item's edit dialog, or the source's `openDetail` — only
   * ever set for a row with no `intent` to navigate to instead (a todo has no
   * document), since a row only ever does one of the two on click.
   * `{newTab: true}` when the browser is opening `item.href` in a new tab
   * instead — see `InboxItem.href`.
   */
  onEdit?: (item: InboxItem, options?: {newTab?: boolean}) => void
  /**
   * Reassigns this one item directly, without a bulk selection — clicking
   * the assignee avatar opens a small picker in place of it. Both this and
   * `assignableUsers` come from whichever of the row's own source's
   * `assign`/`transfer` it actually offers (`MergedList.tsx` picks one), so
   * they're either both present or both absent.
   */
  onReassign?: (item: InboxItem, userId: string) => void
  /** Who `onReassign` can hand this item to — see `InboxSourceResult.assign`/`transfer`. */
  assignableUsers?: {id: string; label: string}[]
  /**
   * The picker's own header, naming the actual verb about to happen
   * ("Assign to…"/"Hand off to…") — without it, a bare list of names gives
   * no hint of what clicking one does until after the fact. Required
   * whenever `onReassign` is, for the same reason `assign`/`transfer`'s own
   * bulk-selection pickers already show this as their placeholder option.
   */
  reassignVerb?: string
  /**
   * Clears this item's assignee — offered in the same picker as `onReassign`,
   * only once there's actually an assignee to clear. Absent for a source
   * whose `assign` doesn't offer `unassign` at all.
   */
  onUnassign?: (item: InboxItem) => void
  /**
   * The row's own source has a real assignee concept but doesn't want it
   * edited from here — see `InboxSourceResult.assigneeReadOnly`'s own doc
   * comment. Shows the avatar (or the "Unassigned" placeholder) same as
   * always, just non-interactive: a disabled cursor and a tooltip saying
   * why, instead of either a dead click or the avatar disappearing
   * depending on whether anyone happens to be assigned right now.
   */
  assigneeReadOnly?: boolean
  /**
   * A small tag identifying which source this row came from, e.g.
   * "Unpublished drafts · Everyone". Only meaningful in the merged list — a
   * per-source card already says this via its own header, so it's omitted
   * there. Text only, deliberately — a leading source icon next to this same
   * label said nothing the words didn't already say, just louder.
   */
  sourceLabel?: string
  /**
   * Per-row actions reachable without selecting first — a three-dot menu
   * to the right of the assignee avatar, offering the same actions the
   * bulk selection bar does (mark done/clear, snooze, wake, restore), for
   * just this one row. Omit for a row with no such mechanism at all (every
   * `aside` row today — ambient context, not a worklist). `onAssess`, when
   * present, adds "Ask AI" to this same menu rather than needing its own —
   * see its own doc comment.
   */
  menuActions?: {key: string; label: string; onClick: () => void; tone?: 'critical' | 'caution'}[]
}

type Assessment =
  | {status: 'idle'}
  | {status: 'loading'}
  | {status: 'done'; message: string; tone?: InboxItem['tone']}

// `'none'` (proposeFix resolved, nothing good to suggest) is a distinct
// state from `'error'` (the call itself failed) — both render as a single
// muted line, but they're not the same thing, and collapsing them would
// have made a genuine failure read as "AI looked and found nothing," which
// isn't what happened.
type FixState =
  | {status: 'idle'}
  | {status: 'loading'}
  | {status: 'none'}
  | {status: 'proposed'; proposal: FixProposal}
  | {status: 'applying'; proposal: FixProposal}
  | {status: 'applied'}
  | {status: 'error'}

// "AB" from "Ada Bergström", "A" from "Ada" — the same shorthand an avatar
// with no photo falls back to everywhere else in Studio. Exported for
// `Inbox.tsx`'s assignee filter chips, the one other place that draws an
// avatar from just a label.
export function initials(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean)
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('')
}

/**
 * The empty circle with a person glyph — Jira's own convention for
 * "assignable, nobody's picked it up yet" — factored out so `Inbox.tsx`'s
 * "Unassigned" filter chip can draw the exact same placeholder instead of
 * restating it as text next to everyone else's photo. Full opacity here,
 * unlike a row's own inline placeholder (`assigneeAvatar` below): a filter
 * chip sits among other equally-solid avatars it needs to read as one of,
 * not among assigned items it's meant to visually recede next to.
 *
 * Purely visual — no click handling of its own. `Inbox.tsx` wraps it (and
 * every other avatar in its stack) in a plain `<button>` instead of styling
 * this component itself as one: overriding `Avatar`'s own internal style
 * this way, for both the ring and the `as="button"` tag swap, is what broke
 * its icon's positioning the first time this was tried.
 *
 * A plain filled circle, not an `Avatar`: `Avatar` with neither `initials`
 * nor `src` still picks a background from its own themed palette
 * (deterministic, not random — but not this component's to control), and in
 * this theme that happened to land on the exact same colour `Text muted`
 * renders in, making the icon on top of it disappear against its own
 * background. A `Card tone="transparent"` sidestepped that but rendered
 * closer to see-through than solid — a fixed, opaque hex, not a theme tone,
 * is what actually guarantees both "solid" and "not the same as the icon."
 */
const UNASSIGNED_AVATAR_DIAMETER: Record<0 | 1 | 2, number> = {0: 19, 1: 25, 2: 35}

export function UnassignedAvatar({size = 1}: {size?: 0 | 1 | 2}) {
  const diameter = UNASSIGNED_AVATAR_DIAMETER[size]
  return (
    <Box style={{height: diameter, position: 'relative', width: diameter}}>
      {/* `borderRadius: '50%'` via raw style, not the `radius` prop: `radius`
          is Sanity's own small integer scale (fixed px steps), not an
          arbitrary pixel value — passing the diameter through it left visible
          straight edges instead of a full circle. */}
      <Box style={{background: '#6b7280', borderRadius: '50%', height: '100%', width: '100%'}} />
      <Flex
        align="center"
        justify="center"
        style={{inset: 0, pointerEvents: 'none', position: 'absolute'}}
      >
        <Text muted size={size}>
          <UserIcon />
        </Text>
      </Flex>
    </Box>
  )
}

export function InboxRow(props: InboxRowProps) {
  const {
    item,
    compact = false,
    done = false,
    selected = false,
    leaving = false,
    onSelectedChange,
    onAssess,
    initialAssessment,
    onProposeFix,
  onFixApplied,
    onEdit,
    onReassign,
    assignableUsers,
    reassignVerb,
    onUnassign,
    assigneeReadOnly = false,
    sourceLabel,
    menuActions,
  } = props
  const {t} = useTranslation(STRUCTURE_INBOX_NAMESPACE)
  const currentUser = useCurrentUser()
  const {navigateIntent, resolveIntentLink} = useRouter()
  const labelId = useId()
  // A cache hit renders instantly and silently — no click, no badge saying
  // "cached", no timestamp: the invalidation is exact (see `readAssessment`'s
  // own doc comment), so a cached assessment is, by construction, a read of
  // the exact version of the item on screen right now.
  const [assessment, setAssessment] = useState<Assessment>(() =>
    initialAssessment ? {status: 'done', ...initialAssessment} : {status: 'idle'},
  )
  const [fix, setFix] = useState<FixState>({status: 'idle'})

  // Checking a box marks the row, it does not act on it. Which action follows
  // is the editor's next decision, offered once something is selected — the
  // same order a mail client puts them in, and the reason a tick that silently
  // completed things felt wrong.
  const toggleSelected = useCallback(
    () => onSelectedChange?.(item, !selected),
    [item, onSelectedChange, selected],
  )

  // A row opens when it has somewhere to go — a document, matching how every
  // other list in Sanity itself behaves — and falls back to an edit dialog
  // when it doesn't (a todo) rather than doing nothing. Only when it has
  // neither does clicking it fall back to the old select-on-click behaviour;
  // the checkbox is always still there as a second, explicit way to select.
  //
  // The "somewhere to go" case is normally `RowAnchor`'s, not this handler's:
  // a row with a URL is covered edge to edge by a real link, and that link
  // stops its own clicks from reaching the card. An `intent` gets its URL
  // from the router; any other row can bring its own (`item.href`).
  // `resolveIntentLink` throws when the router has no route for the intent
  // (a router with no intent route at all, as in this repo's own tests) — a
  // row must not go down for want of an `href`, so it falls back to
  // click-only navigation.
  const href = useMemo(() => {
    if (!item.intent) return item.href
    try {
      return resolveIntentLink(item.intent.type, item.intent.params)
    } catch {
      return undefined
    }
  }, [item.intent, item.href, resolveIntentLink])

  const handleLinkClick = useCallback(
    (event: MouseEvent) => {
      event.stopPropagation()
      if (!isPlainLeftClick(event)) {
        // The browser opens the link. An intent needs nothing else; an
        // `openDetail` row may still have side effects to run.
        if (!item.intent) onEdit?.(item, {newTab: true})
        return
      }
      // The same in-app navigation a row click has always done, not a bare
      // `navigateUrl(href)` — keeps a plain click exactly as it was.
      if (item.intent) {
        event.preventDefault()
        navigateIntent(item.intent.type, item.intent.params)
      } else if (onEdit) {
        event.preventDefault()
        onEdit(item)
      }
    },
    [item, navigateIntent, onEdit],
  )

  // A middle click never fires `click`, only `auxclick`.
  const handleLinkAuxClick = useCallback(
    (event: MouseEvent) => {
      event.stopPropagation()
      if (event.button === 1 && !item.intent) onEdit?.(item, {newTab: true})
    },
    [item, onEdit],
  )

  const handleRowClick = useCallback(() => {
    if (item.intent) {
      navigateIntent(item.intent.type, item.intent.params)
      return
    }
    if (onEdit) {
      onEdit(item)
      return
    }
    toggleSelected()
  }, [item, onEdit, navigateIntent, toggleSelected])

  const stopPropagation = useCallback((event: MouseEvent) => {
    event.stopPropagation()
  }, [])

  const canReassign = Boolean(onReassign && assignableUsers && assignableUsers.length > 0)

  // No event to stop propagating here, unlike the row's other inline handlers
  // — this only ever fires from a `MenuItem` inside a portal-rendered
  // popover, never from anything nested inside the row's own clickable card.
  //
  // `assessInFlightRef` is a second, distinct ref from `assessRequestRef`
  // below, for a reason worth spelling out: a plain `assessment.status ===
  // 'loading'` check (what `Inbox.tsx`'s three handlers and `AskInbox`'s
  // `handleSubmit` rely on) reads *component state*, which is only ever
  // up to date once React has committed a render — so two clicks landing
  // in the same React batch (both dispatched before that commit, e.g. via
  // `act(() => { fireEvent.click(x); fireEvent.click(x) })`, the same
  // technique Plan 032's own test uses for the Inbox.tsx menu) both read
  // the same stale, pre-loading `assessment.status` and both fire —
  // confirmed by a failing test during this plan's own review before this
  // ref was added. A `ref.current` write, by contrast, is visible
  // synchronously to the very next line of JS that runs, regardless of
  // whether React has re-rendered — so flipping it true *before* calling
  // `onAssess`/`onProposeFix`, and using it (not `assessment.status`/
  // `fix.status`) as the actual gate, closes that same-tick race too.
  const assessInFlightRef = useRef(false)
  const assessRequestRef = useRef(0)

  // `initialAssessment` is recomputed by `MergedList` every render, but the
  // assessments store loads asynchronously — so on a cold pane this row
  // usually mounts *before* the cache document resolves, and the lazy
  // `useState` initializer above (which only runs once, at mount) throws that
  // later value away. The cache also has to be *dropped* when the document
  // itself changes: `assessments.read()` invalidates on `changedAt` (see
  // `src/store/assessments.ts:66-77` — the cache exists to never show
  // "looks ready to publish" about a since-edited draft), but this row's key
  // (`mergeItems.ts`) does not include `changedAt`, so the component does not
  // remount, and a stale local `assessment` would outlive the invalidation.
  //
  // Two render-phase syncs below, each keyed on the one signal that should
  // drive it, and each self-terminating because firing it flips the very
  // condition it is gated on — the property that keeps this out of a render
  // loop (this pane has gone down to exactly that failure mode three times;
  // see AGENTS.md):
  //
  // 1. `syncedFor` tracks which `changedAt` `assessment` currently reflects.
  //    When `item.changedAt` moves, this fires once, advances `syncedFor` to
  //    match, and rewrites `assessment` from whatever the cache says about the
  //    *new* version (which may be nothing) — after which `syncedFor ===
  //    item.changedAt` again, so it cannot fire again until the document
  //    changes once more.
  // 2. Adopting a cache hit that resolves after mount, with the document
  //    unchanged: gated on `assessment.status === 'idle'`, which this branch
  //    is the only thing that clears (to `'done'`) once it fires — so it
  //    cannot fire again until case 1 above resets `assessment` back to
  //    `'idle'`. Deliberately an `else if`, not a second independent `if`: if
  //    case 1 already fired this render, `assessment` (read from the closure,
  //    not yet updated — React only applies a render-phase `setState` on the
  //    *next* call of this function) is stale, so re-checking it here would
  //    risk a redundant, though harmless, second `setAssessment` call.
  //
  // Both are skipped while `assessInFlightRef.current`: a `loading` state, or
  // a just-landed live result whose write to the cache may not have reached
  // `MergedList` yet, must never be clobbered by a cache read.
  const [syncedFor, setSyncedFor] = useState<string | undefined>(item.changedAt)
  // eslint-disable-next-line refs -- adjusting state when a value changes; see the comment above
  if (syncedFor !== item.changedAt && !assessInFlightRef.current) {
    setSyncedFor(item.changedAt)
    setAssessment(initialAssessment ? {status: 'done', ...initialAssessment} : {status: 'idle'})
    // eslint-disable-next-line refs -- adjusting state when a value changes; see the comment above
  } else if (initialAssessment && assessment.status === 'idle' && !assessInFlightRef.current) {
    setAssessment({status: 'done', ...initialAssessment})
  }

  const handleAssess = useCallback(() => {
    if (!onAssess || assessInFlightRef.current) return
    assessInFlightRef.current = true
    const requestId = ++assessRequestRef.current
    setAssessment({status: 'loading'})
    onAssess(item)
      .then((assessment) => {
        assessInFlightRef.current = false
        return requestId === assessRequestRef.current ? setAssessment({status: 'done', ...assessment}) : undefined
      })
      .catch((error: unknown) => {
        assessInFlightRef.current = false
        console.error('[sanity-plugin-structure-inbox] assess failed', error)
        const message = error instanceof AssessmentUnavailableError ? t('assess.unavailable') : t('assess.error')
        return requestId === assessRequestRef.current
          ? setAssessment({status: 'done', message, tone: 'critical'})
          : undefined
      })
  }, [onAssess, item, t])

  // Same two-ref shape as `handleAssess` above, same reason.
  const proposeFixInFlightRef = useRef(false)
  const proposeFixRequestRef = useRef(0)

  const handleProposeFix = useCallback(() => {
    if (!onProposeFix || proposeFixInFlightRef.current) return
    proposeFixInFlightRef.current = true
    const requestId = ++proposeFixRequestRef.current
    setFix({status: 'loading'})
    // A row that advertised a free answer is held to it: asking for anything
    // costlier here would quietly bill for a fix the menu just promised was
    // instant.
    onProposeFix(item, {instantOnly: item.quickFixable})
      .then((proposal) => {
        proposeFixInFlightRef.current = false
        return requestId === proposeFixRequestRef.current
          ? setFix(proposal ? {status: 'proposed', proposal} : {status: 'none'})
          : undefined
      })
      .catch(() => {
        proposeFixInFlightRef.current = false
        return requestId === proposeFixRequestRef.current ? setFix({status: 'error'}) : undefined
      })
  }, [onProposeFix, item])

  // Same reasoning `Inbox.tsx`'s own `handleAddSuggestion` documents: the
  // real write (`proposal.apply()`) happens here, in the handler body,
  // never inside a `setFix` updater — React invokes an updater twice under
  // StrictMode specifically to catch an impure one, and this write is a
  // real, one-shot mutation, not something safe to run twice. The
  // in-flight ref is the same synchronous same-tick guard `handleAssess`/
  // `handleProposeFix` above already use: a plain `fix.status !== 'proposed'`
  // check alone doesn't close a same-tick double-click (both clicks would
  // read the same stale, pre-commit `fix` from the same closure).
  const applyFixInFlightRef = useRef(false)

  const handleApplyFix = useCallback(() => {
    if (fix.status !== 'proposed' || applyFixInFlightRef.current) return
    applyFixInFlightRef.current = true
    const {proposal} = fix
    setFix({status: 'applying', proposal})
    proposal
      .apply()
      .then(() => {
        applyFixInFlightRef.current = false
        setFix({status: 'applied'})
        // The row itself usually leaves within a second, as soon as the
        // source's own live query notices the finding is gone — which means
        // the green "Fixed" line can flash past too fast to read. The toast
        // is what survives that, the same way every other action in this pane
        // confirms itself.
        onFixApplied?.(item, proposal.summary)
        return undefined
      })
      .catch(() => {
        applyFixInFlightRef.current = false
        setFix({status: 'error'})
        return undefined
      })
  }, [fix, item, onFixApplied])

  const handleDismissFix = useCallback(() => setFix({status: 'idle'}), [])

  // A done row drops its own tone: the point of showing it is that it is
  // finished, and a caution-coloured finished row still reads as urgent. A
  // just-fixed row is the same case — it usually leaves on the next live-query
  // tick, but until it does, "Missing alt text" in amber directly contradicts
  // the "Fixed" line underneath it.
  const fixApplied = fix.status === 'applied'
  const tone = done || fixApplied ? 'positive' : item.tone === 'default' ? undefined : item.tone

  // A row on its way out (marked done or snoozed) fades rather than blinking
  // out the instant the action bar fires — the mutation it's fading towards
  // is what actually removes it moments later, see `EXIT_ANIMATION_MS`.
  const exitStyle: CSSProperties = {
    cursor: leaving ? 'default' : 'pointer',
    pointerEvents: leaving ? 'none' : undefined,
    transition: 'opacity 180ms ease',
    opacity: leaving ? 0 : 1,
  }

  const checkbox = onSelectedChange && (
    <Flex
      align="center"
      onClick={stopPropagation}
      paddingLeft={1}
      paddingRight={compact ? 1 : 2}
      // Lines the checkbox's own visual centre up with the title text's
      // line, now that the row's outer `Flex` is always `flex-start` —
      // without this, `flex-start` puts the checkbox's own top edge level
      // with the title's top edge, not its centre.
      paddingTop={1}
      style={RAISED}
    >
      <Checkbox
        aria-labelledby={labelId}
        checked={selected}
        onChange={toggleSelected}
        title={t('selection.select')}
      />
    </Flex>
  )

  // No "idle" state to render here — asking is now the "Ask AI" entry in
  // this row's own three-dot menu (see `onAssess`'s own doc comment), not a
  // permanently-visible link. This only ever appears once that's actually
  // been clicked, and stays until the row itself unmounts.
  const assessRow = onAssess && assessment.status !== 'idle' && (
    <Flex align="center" gap={2}>
      {/* Marks this line as AI-sourced at a glance — without it, a plain
          muted line here read as just another piece of row metadata (same
          size and weight as the subtitle above it), not a read that came
          from asking AI. */}
      <Text muted size={0}>
        <SparklesIcon />
      </Text>
      {assessment.status === 'loading' && (
        <Text muted size={0}>
          {t('assess.loading')}
        </Text>
      )}
      {assessment.status === 'done' &&
        (assessment.tone ? (
          // A tone-carrying assessment gets a small coloured card — `Text`
          // itself has no `tone` prop in this design system, and this is the
          // one place an assessment's own severity actually shows up (never
          // the row's own tone, never the sort — see `InboxAssessment`'s own
          // doc comment on why those stay separate).
          <Card padding={1} radius={2} tone={assessment.tone}>
            <Text muted size={0}>
              {assessment.message}
            </Text>
          </Card>
        ) : (
          <Text muted size={0}>
            {assessment.message}
          </Text>
        ))}
    </Flex>
  )

  // Same trigger/idle rules as `assessRow` above. The marker is the sparkle
  // only where a model was actually involved — a quick fix gets the bolt,
  // because the sparkle is this pane's standing signal for "a model produced
  // this, read it before you trust it", and spending it on a deterministic
  // edit devalues it everywhere else. The one real difference from `assess`:
  // a `'proposed'` (or `'applying'`) result carries its own Apply/Dismiss
  // right there on the same line, since unlike `assess` this can actually
  // change the document — nothing here writes anything until Apply is
  // clicked.
  const fixRow = onProposeFix && fix.status !== 'idle' && (
    <Flex align="center" gap={2} onClick={stopPropagation} style={RAISED} wrap="wrap">
      {!fixApplied && (
        <Text muted size={0}>
          {item.quickFixable ? <BoltIcon /> : <SparklesIcon />}
        </Text>
      )}
      {fix.status === 'loading' && (
        <Text muted size={0}>
          {t('fix.loading')}
        </Text>
      )}
      {fix.status === 'none' && (
        <Text muted size={0}>
          {t('fix.none')}
        </Text>
      )}
      {(fix.status === 'proposed' || fix.status === 'applying') && (
        <>
          <Text muted size={0}>
            {fix.proposal.summary}
          </Text>
          <Button
            disabled={fix.status === 'applying'}
            fontSize={0}
            mode="bleed"
            onClick={handleApplyFix}
            padding={1}
            text={fix.status === 'applying' ? t('fix.applying') : t('fix.apply')}
            tone="primary"
          />
          <Button
            disabled={fix.status === 'applying'}
            fontSize={0}
            mode="bleed"
            onClick={handleDismissFix}
            padding={1}
            text={t('fix.dismiss')}
          />
        </>
      )}
      {fixApplied && (
        <Card padding={1} radius={2} tone="positive">
          <Flex align="center" gap={2}>
            <Text size={0}>
              <CheckmarkCircleIcon />
            </Text>
            <Text size={0}>{t('fix.applied')}</Text>
          </Flex>
        </Card>
      )}
      {fix.status === 'error' && (
        <Card padding={1} radius={2} tone="critical">
          <Text muted size={0}>
            {t('fix.error')}
          </Text>
        </Card>
      )}
    </Flex>
  )

  // A Jira-style avatar chip, not another line of text — the row already
  // says what it is; who it's assigned to reads faster as a face than as
  // "Assigned to you" repeated on every single row. Clicking it opens a
  // proper popup menu, when the row's source offers `assign` — the same
  // "reassign one item without a bulk selection" the direct-manipulation
  // pattern this pane was missing calls for. A native `<select>` did this
  // first, but rendered as an ugly, disconnected system picker on mobile
  // Safari; `MenuButton` is the same floating popover Studio's own assignee
  // pickers use.
  const assigneeAvatar = (() => {
    const assignee = item.assignee
    // Nothing to show, and no picker to open either — an item whose source
    // has no `assign` at all *and* no real assignee concept either (a todo,
    // a release) was never assignable to begin with, so there's no
    // "unassigned" to indicate. `assigneeReadOnly` is the one exception:
    // a real assignee concept this plugin just isn't allowed to edit (see
    // its own doc comment) still shows, same as an editable one would.
    if (!assignee && !canReassign && !assigneeReadOnly) return null

    const readOnlySuffix = assigneeReadOnly ? ` — ${t('assignee.readOnly')}` : ''

    const avatar = (
      <Box style={{position: 'relative'}}>
        <Avatar
          initials={assignee ? initials(assignee.label) : undefined}
          // A faint, empty circle for "assignable, nobody's picked it up yet"
          // — Jira's own convention for an unassigned issue, and why the draft
          // itself didn't already show a placeholder was the actual report:
          // the only sign it could be assigned at all was the bulk selection
          // bar's own "Assign to…" picker.
          //
          // Deliberately NOT `compact ? 0 : 1`: a face is the one piece of
          // this row an editor actually reads at a glance, in an aside card
          // as much as a main one — shrinking it just because the row
          // around it is denser made an aside release's own assignee look
          // like a different, lesser fact than a main row's, which it
          // isn't. Confirmed live: aside rendered at 19px against a main
          // row's 25px before this fix.
          size={1}
          src={assignee?.imageUrl}
          style={
            canReassign
              ? {cursor: 'pointer', opacity: assignee ? 1 : 0.4}
              : assigneeReadOnly
                ? {cursor: 'not-allowed', opacity: assignee ? 1 : 0.4}
                : undefined
          }
          title={
            (assignee
              ? currentUser && assignee.id === currentUser.id
                ? t('assignee.you', {name: assignee.label})
                : assignee.label
              : t('assignee.unassigned')) + readOnlySuffix
          }
        />
        {/* A person glyph on the faint circle above reads as "nobody yet" at
            a glance — an empty circle alone looked like a loading state or a
            rendering bug rather than a deliberate placeholder. Full opacity,
            unlike the circle beneath it: the circle is what's meant to fade,
            not the sign that it's still assignable. */}
        {!assignee && (
          <Flex
            align="center"
            justify="center"
            style={{inset: 0, pointerEvents: 'none', position: 'absolute'}}
          >
            {/* Matches the `Avatar` above always being `size={1}` now,
                regardless of `compact` — see that prop's own comment. */}
            <Text muted size={1}>
              <UserIcon />
            </Text>
          </Flex>
        )}
      </Box>
    )

    return (
      <Box onClick={stopPropagation} style={RAISED}>
        {canReassign ? (
          <MenuButton
            button={avatar}
            id={`${labelId}-assignee`}
            menu={
              <Menu>
                {reassignVerb && (
                  <>
                    {/* A plain label, not a `disabled` `MenuItem`: disabled
                        styling reads as "unavailable," which is the wrong
                        message for a header that's just naming what the
                        list below it does — confirmed live too dim to
                        read at a glance. */}
                    <Box paddingBottom={1} paddingTop={2} paddingX={3}>
                      <Text size={1} weight="semibold">
                        {reassignVerb}
                      </Text>
                    </Box>
                    <MenuDivider />
                  </>
                )}
                {assignableUsers?.map((user) => (
                  <MenuItem
                    key={user.id}
                    onClick={() => onReassign?.(item, user.id)}
                    pressed={user.id === assignee?.id}
                    text={user.label}
                  />
                ))}
                {/* Only once there's an assignee to clear, and only for a
                    source whose `assign` actually offers it. */}
                {assignee && onUnassign && (
                  <>
                    <MenuDivider />
                    <MenuItem
                      onClick={() => onUnassign(item)}
                      text={t('assignee.unassign')}
                      tone="critical"
                    />
                  </>
                )}
              </Menu>
            }
            popover={{placement: 'bottom-end', portal: true}}
          />
        ) : (
          avatar
        )}
      </Box>
    )
  })()

  // "Ask AI" goes first — reading before acting. Never for a `compact` row:
  // those have no menu at all today (every `aside` row — ambient context,
  // not a worklist), and `assess` isn't reason enough to grow one just for
  // this. "Fix with AI" only joins it when the source itself said this
  // particular item is one of the eligible ones (`item.fixable`) — offering
  // it everywhere and having it come back empty most of the time would read
  // as broken, not as a real capability.
  const allMenuActions = [
    ...(onAssess && !compact
      ? [{key: 'assess', label: t('assess.ask'), onClick: handleAssess}]
      : []),
    ...(onProposeFix && !compact && item.fixable
      ? [
          {
            key: 'fix',
            // Only the rows that really involve a model say so. A quick fix
            // is a deterministic edit the plugin already knows the answer
            // to, and calling that "Fix with AI" was both untrue and a
            // reason to hesitate over something free and instant.
            label: item.quickFixable ? t('fix.quick') : t('fix.ask'),
            onClick: handleProposeFix,
          },
        ]
      : []),
    ...(menuActions ?? []),
  ]

  // The same actions the bulk selection bar offers, reachable for just this
  // one row without ticking its checkbox first — the direct-manipulation
  // path the avatar's own reassign picker already established for `assign`.
  // eslint-disable-next-line refs -- false positive: `allMenuActions` embeds `handleAssess`/`handleProposeFix` by reference (for a `MenuItem`'s `onClick`, called later at click time), and those two read `assessRequestRef.current`/`proposeFixRequestRef.current` — but only from inside their own callback bodies, never during this render. The rule's taint tracking can't tell "a ref-touching function is referenced here" from "a ref is read here", and flags this `.length` check (and the `.map()` below) as if it depended on the ref's current value, which it does not.
  const menuButton = allMenuActions.length > 0 && (
    <Box onClick={stopPropagation} style={RAISED}>
      <MenuButton
        button={
          <Button
            aria-label={t('row.menu')}
            icon={EllipsisVerticalIcon}
            mode="bleed"
            padding={2}
          />
        }
        id={`${labelId}-menu`}
        menu={
          <Menu>
            {
              // eslint-disable-next-line refs -- same false positive as `menuButton` above: `menuAction.onClick` is only ever a reference to `handleAssess`/`handleProposeFix`/an external action, invoked later on click, not a ref read happening here.
              allMenuActions.map((menuAction) => (
                <MenuItem
                  key={menuAction.key}
                  onClick={menuAction.onClick}
                  text={menuAction.label}
                  tone={menuAction.tone}
                />
              ))
            }
          </Menu>
        }
        popover={{placement: 'bottom-end', portal: true}}
      />
    </Box>
  )

  // Whether an assess and/or fix result actually renders below the title —
  // used to decide the row's own vertical alignment further down, not just
  // whether to render this block.
  const hasExtraRow = !compact && Boolean(assessRow || fixRow)

  const label = (
    // `minWidth: 0` at every flex level down to the text itself: a flex
    // item's default `min-width: auto` lets its content (an unbreakable
    // long URL, for a broken-link finding's own title) dictate a wider
    // minimum than the row actually has room for, so `textOverflow`
    // "ellipsis" below never got a chance to kick in — the row just forced
    // the whole card wider, past its own container, instead of truncating.
    // Same `gap` regardless of `compact`: an earlier, undocumented `3` for
    // compact rows (vs. `2` for main ones) put visibly *more* space between
    // an aside row's title and subtitle than a main row's, backwards from
    // what "compact" should mean — confirmed live via a side-by-side
    // screenshot, no rationale on record for the difference.
    <Stack flex={1} gap={2} style={{minWidth: 0}}>
      <Flex align="center" gap={2} style={{minWidth: 0}}>
        <Text
          id={labelId}
          muted={done}
          size={1}
          style={{minWidth: 0}}
          textOverflow="ellipsis"
          weight={compact ? undefined : 'medium'}
        >
          {item.title}
        </Text>
        {item.language && <LanguageBadge language={item.language} />}
      </Flex>
      {(sourceLabel || item.subtitle || item.timestamp) && (
        <Text muted size={0} textOverflow="ellipsis">
          {sourceLabel}
          {sourceLabel && (item.subtitle || item.timestamp) ? ' · ' : ''}
          {item.subtitle}
          {item.subtitle && item.timestamp ? ' · ' : ''}
          {item.timestamp && <RelativeTime timestamp={item.timestamp} />}
        </Text>
      )}
      {hasExtraRow && (
        <Stack gap={2}>
          {assessRow}
          {fixRow}
        </Stack>
      )}
    </Stack>
  )

  if (compact) {
    return (
      <HoverableCard
        aria-hidden={leaving}
        onClick={leaving ? undefined : handleRowClick}
        padding={2}
        radius={2}
        style={exitStyle}
        tone={selected ? 'primary' : tone}
      >
        {href && (
          <RowAnchor
            aria-labelledby={labelId}
            href={href}
            onAuxClick={handleLinkAuxClick}
            onClick={handleLinkClick}
            tabIndex={leaving ? -1 : undefined}
          />
        )}
        <Flex align="center" gap={2}>
          {checkbox}
          <Box flex={1} style={{minWidth: 0}}>
          {label}
        </Box>
          {assigneeAvatar}
          {menuButton}
        </Flex>
      </HoverableCard>
    )
  }

  return (
    <HoverableCard
      aria-hidden={leaving}
      onClick={leaving ? undefined : handleRowClick}
      padding={2}
      radius={2}
      style={exitStyle}
      tone={selected ? 'primary' : tone}
    >
      {href && (
        <RowAnchor
          aria-labelledby={labelId}
          href={href}
          onAuxClick={handleLinkAuxClick}
          onClick={handleLinkClick}
          tabIndex={leaving ? -1 : undefined}
        />
      )}
      {/* Always `flex-start`, never centered against the whole row: a
          vertically-centered checkbox sits between the title and subtitle
          lines rather than against the title itself, which reads as
          misaligned regardless of whether the row also has an assess/fix
          line beneath (confirmed live — centering looked wrong even for the
          plain two-line case, not just the taller one). The checkbox's own
          wrapper gets a small `paddingTop` instead, to line its own visual
          centre up with the title text's line, not the row's own top edge. */}
      <Flex align="flex-start" gap={2}>
        {checkbox}

        <Box flex={1} style={{minWidth: 0}}>
          {label}
        </Box>

        {assigneeAvatar}
        {menuButton}
      </Flex>
    </HoverableCard>
  )
}
