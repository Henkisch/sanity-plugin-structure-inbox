import {Box, Button, Flex, TextInput} from '@sanity/ui'
import {useCallback, useRef, useState} from 'react'
import {useTranslation} from 'sanity/i18n'

import {describeRows, selectionFromResponse} from '../ai/askInbox'
import {promptJson} from '../ai/promptJson'
import {useAgentClient} from '../ai/useAgentClient'
import {STRUCTURE_INBOX_NAMESPACE} from '../constants'
import {type MergedRow} from './mergeItems'
import {formatContentGapsDigest, type ContentTypeSummary} from './projectDigest'

/** @public */
export type AskState =
  | {status: 'idle'}
  | {status: 'loading'}
  | {status: 'done'; reason: string; matched: boolean}
  | {status: 'unparseable'}
  | {status: 'error'}

interface AskInboxProps {
  /** Only rows currently on screen (already view- and filter-scoped) — the only candidates a question can select from. */
  rows: readonly MergedRow[]
  onSelect: (keys: string[]) => void
  /** See `StructureInboxConfig.context`'s own doc comment. */
  context?: string
  /**
   * The same automated project survey `Inbox.tsx`'s "Find content gaps"
   * read uses (per-type document counts, samples, schema descriptions,
   * reference graph) — see `Inbox.tsx`'s own `getProjectDigest`, a
   * short-TTL-cached function shared between both reads so asking a
   * question here never triggers a second independent dataset survey.
   * Optional: `AskInbox` has no direct `client`/`schema` access of its
   * own, and a not-yet-loaded or intentionally omitted survey just means
   * this question gets asked without it, the same as a missing `context`
   * already does. Never called speculatively — only the first time a
   * question is actually submitted.
   */
  getProjectDigest?: () => Promise<ContentTypeSummary[]>
  /**
   * Owned by `Inbox.tsx`, not this component — its answer renders as
   * another dismissible card in `mainColumnResults`, the same shape
   * Summarize/Suggest todos/Find content gaps already use, rather than
   * squeezed into this input's own row inside the checkbox/filter
   * header. See `Inbox.tsx`'s own `askResult` for where this state
   * actually lives and renders.
   */
  result: AskState
  onResultChange: (state: AskState) => void
}

/**
 * A single-line "ask about these items" input for the Open view's own
 * header — see `StructureInboxConfig.ask`'s own doc comment for the whole
 * feature's design. Its only effect is `onSelect`: it never resolves,
 * dismisses, or snoozes anything, and the reason is always shown alongside
 * the selection so it stays reviewable rather than authoritative.
 */
export function AskInbox(props: AskInboxProps) {
  const {rows, onSelect, context, getProjectDigest, result, onResultChange} = props
  const {t} = useTranslation(STRUCTURE_INBOX_NAMESPACE)
  const agentClient = useAgentClient()
  const [question, setQuestion] = useState('')
  // `submitInFlightRef` (a plain ref, mutated synchronously) gates the
  // *request*; `submitRequestRef` below (bump-then-compare) decides which
  // *response* is authoritative if one somehow still lands late. A
  // `result.status === 'loading'` state check alone isn't enough here — two
  // submits landing in the same React batch (e.g. two rapid Enter presses,
  // or `act(() => { fireEvent.click(x); fireEvent.click(x) })`) both run
  // before React commits the first one's `onResultChange({status:
  // 'loading'})`, so a state read is stale for both and both would fire; a
  // `ref.current` write is visible to the very next line of JS regardless of
  // whether React has re-rendered, so checking that instead closes the
  // same-tick race too.
  const submitInFlightRef = useRef(false)
  const submitRequestRef = useRef(0)

  const handleSubmit = useCallback(async () => {
    const trimmed = question.trim()
    if (!trimmed || !agentClient || submitInFlightRef.current) return
    submitInFlightRef.current = true

    try {
      const requestId = ++submitRequestRef.current
      onResultChange({status: 'loading'})

      try {
        let projectDigest = ''
        try {
          if (getProjectDigest) projectDigest = formatContentGapsDigest(await getProjectDigest())
        } catch {
          // Optional enrichment — a failed survey should not fail the whole read.
        }

        const described = describeRows(rows)
        const raw = await promptJson<unknown>(
          agentClient,
          (context ? `About this project: ${context}\n---\n` : '') +
            (projectDigest
              ? `Here is a survey of every content type in this Sanity project:\n${projectDigest}\n---\n`
              : '') +
            'Given this list of inbox items, one per line as JSON:\n$items\n---\n' +
            'A question about them: "' +
            trimmed +
            '"\n' +
            'Reply with JSON only, no prose and no code fences: ' +
            '{"keys": [<the "key" of every item that matches, chosen only from the list above>], ' +
            '"reason": "<one short sentence explaining the selection>"}. ' +
            'If nothing matches, return {"keys": [], "reason": "<why nothing matched>"}.',
          {items: JSON.stringify(described)},
        )

        const selection = selectionFromResponse(raw, rows)
        if (!selection) {
          if (requestId === submitRequestRef.current) onResultChange({status: 'unparseable'})
          return
        }

        if (requestId === submitRequestRef.current) {
          onSelect(selection.keys)
          onResultChange({status: 'done', reason: selection.reason, matched: selection.keys.length > 0})
        }
      } catch (error: unknown) {
        console.error('[sanity-plugin-structure-inbox] ask-the-inbox failed', error)
        if (requestId === submitRequestRef.current) onResultChange({status: 'error'})
      }
    } finally {
      submitInFlightRef.current = false
    }
  }, [question, agentClient, rows, onSelect, context, getProjectDigest, onResultChange])

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') void handleSubmit()
    },
    [handleSubmit],
  )

  return (
    <Box>
      <Flex align="center" gap={2}>
        {/* `minWidth`, not just `flex={1}`: this box's own grid column
            (`HeaderGrid`'s `ask` area, in `MergedList.tsx`) is a bare `1fr`
            track sharing the row with the selection bar's own `auto`-sized
            content — a `flex={1}` child with no floor happily shrinks all
            the way to near-zero once that bar gets busy (Suggest + Assign,
            say), rather than wrapping or reserving anything usable.
            Confirmed live: this input rendered at 56px, its placeholder
            fully hidden, at a container width where the selection bar's
            own content was just wide enough to squeeze it. A floor here
            means the *worst* case is a tight-but-legible input, never an
            invisible one. */}
        <Box flex={1} style={{minWidth: 140}}>
          <TextInput
            disabled={result.status === 'loading'}
            fontSize={1}
            onChange={(event) => setQuestion(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('ask.placeholder')}
            value={question}
          />
        </Box>
        <Button
          disabled={result.status === 'loading' || !question.trim()}
          fontSize={1}
          mode="ghost"
          onClick={() => void handleSubmit()}
          text={result.status === 'loading' ? t('ask.loading') : t('ask.submit')}
        />
      </Flex>
    </Box>
  )
}
