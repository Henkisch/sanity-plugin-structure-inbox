import {describe, expect, it, vi} from 'vitest'

import {
  organizationLookupError,
  commentsApiOf,
  isOrganizationStoreMissing,
  organizationIdOf,
  resourcePrefixOf,
  toCommentRow,
  usesCommentsApi,
} from './commentsApi'
import {type CommentRow} from './unresolvedComments'

describe('usesCommentsApi', () => {
  it('is off on Studio v6, which only has the add-on dataset', () => {
    expect(usesCommentsApi('6.28.0', {})).toBe(false)
    expect(usesCommentsApi('6.28.0', {comments: {legacy: false}})).toBe(false)
  })

  it('is on by default on Studio v7', () => {
    expect(usesCommentsApi('7.0.0', {})).toBe(true)
    expect(usesCommentsApi('7.0.0-next-major.20261207112403', {comments: {}})).toBe(true)
    expect(usesCommentsApi('7.0.0', {comments: {legacy: false}})).toBe(true)
  })

  it('is off on Studio v7 when the workspace sets comments: {legacy: true}', () => {
    expect(usesCommentsApi('7.0.0', {comments: {legacy: true}})).toBe(false)
  })

  it('is off for a version it cannot read', () => {
    expect(usesCommentsApi('', {})).toBe(false)
    expect(usesCommentsApi('unknown', {})).toBe(false)
  })
})

describe('commentsApiOf', () => {
  function clientWith(collaboration: unknown) {
    const withConfig = vi.fn(() => ({collaboration}))
    return {client: {withConfig}, withConfig}
  }

  it('configures the client the way the Studio does', () => {
    const comments = {fetch: async () => [], getTargetDocumentRef: () => ''}
    const {client, withConfig} = clientWith({comments})

    expect(commentsApiOf(client, 'org-1', 'production')).toBe(comments)
    expect(withConfig).toHaveBeenCalledWith({
      collaboration: {organizationId: 'org-1'},
      dataset: 'production',
    })
  })

  it('is null for a client without the Comments API', () => {
    expect(commentsApiOf({}, 'org-1', 'production')).toBeNull()
    expect(commentsApiOf(clientWith(undefined).client, 'org-1', 'production')).toBeNull()
    expect(
      commentsApiOf(clientWith({comments: {fetch: async () => []}}).client, 'org-1', 'production'),
    ).toBeNull()
  })
})

describe('resourcePrefixOf', () => {
  it('strips the document id from a target ref', () => {
    const api = {getTargetDocumentRef: (id: string) => `dataset:abc123.production:${id}`}
    expect(resourcePrefixOf(api)).toBe('dataset:abc123.production:')
  })
})

describe('toCommentRow', () => {
  const prefix = 'dataset:abc123.production:'
  const row: CommentRow = {
    _id: 'comment-1',
    _createdAt: '2026-12-07T10:00:00Z',
    message: [],
    target: {document: {_ref: `${prefix}post-1`}, documentType: 'post', path: {field: 'title'}},
  }

  it('rewrites the global ref to the plain document id', () => {
    expect(toCommentRow(row, prefix)?.target.document._ref).toBe('post-1')
    expect(toCommentRow(row, prefix)?.target.path).toEqual({field: 'title'})
  })

  it('drops a row on another resource', () => {
    expect(toCommentRow(row, 'dataset:abc123.staging:')).toBeNull()
  })

  it('drops a row without a target ref', () => {
    expect(toCommentRow({...row, target: undefined} as unknown as CommentRow, prefix)).toBeNull()
  })
})

describe('organizationIdOf', () => {
  it('reads the organization id from a project', () => {
    expect(organizationIdOf({id: 'abc123', organizationId: 'org-1'})).toBe('org-1')
  })

  it('is null for a project without one', () => {
    expect(organizationIdOf({id: 'abc123'})).toBeNull()
    expect(organizationIdOf({id: 'abc123', organizationId: ''})).toBeNull()
    expect(organizationIdOf(null)).toBeNull()
  })
})

describe('isOrganizationStoreMissing', () => {
  const message = 'Dataset for id "org:o123" not found'

  it('matches a 404 that names an org store', () => {
    expect(isOrganizationStoreMissing({statusCode: 404, message})).toBe(true)
    expect(isOrganizationStoreMissing({statusCode: 404, response: {body: {message}}})).toBe(true)
    expect(
      isOrganizationStoreMissing({name: 'ChannelError', data: {statusCode: 404, message}}),
    ).toBe(true)
  })

  it('does not match a missing dataset or any other error', () => {
    expect(
      isOrganizationStoreMissing({
        statusCode: 404,
        message: 'Dataset for id "dataset:abc" not found',
      }),
    ).toBe(false)
    expect(isOrganizationStoreMissing({statusCode: 500, message})).toBe(false)
    expect(isOrganizationStoreMissing(new Error('network'))).toBe(false)
    expect(isOrganizationStoreMissing(undefined)).toBe(false)
  })
})

describe('organizationLookupError', () => {
  it('turns a failed project lookup into an error card — an empty list would claim there is nothing to resolve', () => {
    const cause = Object.assign(new Error('Forbidden'), {statusCode: 403})
    const error = organizationLookupError(cause)
    expect(error.message).toContain('could not read this project')
    expect(error.message).toContain('Forbidden')
    expect(error.cause).toBe(cause)
  })

  it('still reads when the rejection is not an Error', () => {
    expect(organizationLookupError('timeout').message).toContain('(timeout)')
  })
})
