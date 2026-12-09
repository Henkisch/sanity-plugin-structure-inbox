import {type CommentRow} from './unresolvedComments'

/**
 * Studio v7 stores comments in the Comments API, an organization-scoped store
 * reached through `client.collaboration.comments`, rather than in the
 * per-project add-on dataset. A workspace can opt back into the add-on dataset
 * with `comments: {legacy: true}`. Studio v6 (6.28+, this plugin's floor) only
 * has the add-on dataset.
 *
 * Everything here is reached structurally rather than through named imports or
 * `@sanity/client`'s own types: the studio's client on a v6 studio has no
 * `collaboration` at all, and the plugin is built against 6.28.
 */

/** The part of `client.collaboration.comments` this source reads. */
export interface CommentsApiLike {
  /** A promise on the plain client (`client.observable` has the Observable variant). */
  fetch: <R>(query: string, params?: Record<string, unknown>) => Promise<R>
  getTargetDocumentRef: (documentId: string) => string
}

/**
 * Whether this studio reads comments from the Comments API: a v7 studio whose
 * workspace has not set `comments: {legacy: true}`. `workspace` is `unknown`
 * because the v6 workspace type has no `comments.legacy`.
 */
export function usesCommentsApi(sanityVersion: string, workspace: unknown): boolean {
  const major = Number.parseInt(sanityVersion, 10)
  if (!Number.isFinite(major) || major < 7) return false
  const comments: unknown = isRecord(workspace) ? workspace.comments : undefined
  return !(isRecord(comments) && comments.legacy === true)
}

/**
 * The Comments API client for `dataset`, built the way the studio builds its
 * own (`withConfig({collaboration: {organizationId}, dataset})`). `null` when
 * the client has no Comments API.
 */
export function commentsApiOf(
  client: unknown,
  organizationId: string,
  dataset: string,
): CommentsApiLike | null {
  if (!isRecord(client) || typeof client.withConfig !== 'function') return null
  const configured: unknown = Reflect.apply(client.withConfig, client, [
    {collaboration: {organizationId}, dataset},
  ])
  const collaboration: unknown = isRecord(configured) ? configured.collaboration : undefined
  if (!isRecord(collaboration)) return null
  const comments: unknown = collaboration.comments
  return isCommentsApi(comments) ? comments : null
}

function isCommentsApi(value: unknown): value is CommentsApiLike {
  return (
    isRecord(value) &&
    typeof value.fetch === 'function' &&
    typeof value.getTargetDocumentRef === 'function'
  )
}

/**
 * The organization a project belongs to, from the projects API. Read through
 * the client rather than the Studio's `useProjectStore`, which v7 moves to a
 * private entry that only lazily loaded code may import.
 */
export function organizationIdOf(project: unknown): string | null {
  const id: unknown = isRecord(project) ? project.organizationId : undefined
  return typeof id === 'string' && id ? id : null
}

/**
 * The error card shown when the project lookup that yields the organization id
 * fails, for example because the user cannot read the project. Without it that
 * failure would render as an empty list, which this pane reserves for "Sanity
 * answered, and there is nothing to do".
 */
export function organizationLookupError(cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause)
  return new Error(
    `Unresolved comments are unavailable: could not read this project's organization (${detail}).`,
    {cause},
  )
}

/**
 * The prefix every `target.document._ref` on this resource starts with
 * (`dataset:<projectId>.<dataset>:`), the same way the studio derives it: the
 * organization store returns comments from every resource the user can read,
 * so the query has to name its own.
 */
export function resourcePrefixOf(api: Pick<CommentsApiLike, 'getTargetDocumentRef'>): string {
  const ref = api.getTargetDocumentRef('document')
  return ref.slice(0, ref.length - 'document'.length)
}

/**
 * Same filter as the legacy `QUERY` in `unresolvedComments.ts`, against the
 * Comments API's `sanity.comment` type. Change one, change both.
 */
export const COMMENTS_API_QUERY = `*[
  _type == "sanity.comment" &&
  string::startsWith(target.document._ref, $resourcePrefix) &&
  status == "open" &&
  !defined(parentCommentId) &&
  defined(target.path)
] | order(_createdAt desc)[0...$limit]{
  _id, _createdAt, message, target
}`

/**
 * A Comments API row, rewritten to the shape the legacy rows have: its
 * `target.document._ref` is a global reference
 * (`dataset:<projectId>.<dataset>:<documentId>`), and every row links to the
 * plain published document id. A row whose ref is on another resource is
 * dropped.
 */
export function toCommentRow(row: CommentRow, resourcePrefix: string): CommentRow | null {
  const ref = row.target?.document?._ref
  if (typeof ref !== 'string' || !ref.startsWith(resourcePrefix)) return null
  return {
    ...row,
    target: {...row.target, document: {_ref: ref.slice(resourcePrefix.length)}},
  }
}

/**
 * Whether `error` is the Comments API's answer for an organization that has
 * no comments store yet: a 404 naming an `org:` dataset. Nobody has left a
 * comment, so there is nothing to show, not an error. Matched on shape, not
 * class, so it holds for every copy of `@sanity/client`.
 */
export function isOrganizationStoreMissing(error: unknown): boolean {
  if (!isRecord(error)) return false
  const status = error.statusCode
  const details: unknown = isRecord(error.response) ? error.response.body : error.data
  const message = isRecord(details) ? details.message : error.message
  return (
    (status === 404 || (isRecord(details) && details.statusCode === 404)) &&
    typeof message === 'string' &&
    message.includes('"org:')
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
