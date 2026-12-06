import {useMemo} from 'react'

import {optionalHook} from './sources/capability'

/** Stands in for Sanity's `useRelativeTime` if it is ever renamed or removed. */
function useFallbackRelativeTime(date: Date): string {
  return date.toLocaleString()
}

// `useRelativeTime` is `@internal` (v7 moved it to the private entry), so it is
// reached through `optionalHook` rather than a named import - see that
// function's doc comment for why a named import of an internal is a crash risk.
const useRelativeTime = optionalHook<
  (date: Date, options: {minimal?: boolean; useTemporalPhrase?: boolean}) => string
>('useRelativeTime', useFallbackRelativeTime)

/**
 * Renders a timestamp the way the rest of the Studio does — "2 hours ago",
 * localized, and refreshing on its own — rather than a raw date string.
 */
export function RelativeTime({timestamp}: {timestamp: string}) {
  const date = useMemo(() => new Date(timestamp), [timestamp])
  const formatted = useRelativeTime(date, {minimal: true, useTemporalPhrase: true})
  return <>{formatted}</>
}
