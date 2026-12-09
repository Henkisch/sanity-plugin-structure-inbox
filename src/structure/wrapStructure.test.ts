import {createStructureBuilder} from 'sanity/_dangerously_use_private_internals_that_do_not_follow_semver/structure'
import {type StructureBuilder, type StructureResolverContext} from 'sanity/structure'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import {INBOX_PANE_ID} from '../constants'
import {resetWarnings} from '../warnOnce'
import {isInboxAvailable, resetInboxAvailability} from './inboxAvailability'
import {inboxListItem} from './inboxNode'
import {resolveConfig} from './resolveConfig'
import {type PaneNode, type PaneSiblingContext, wrapStructure} from './wrapStructure'

/**
 * A real `StructureBuilder`, so these tests exercise the actual builders
 * `wrapStructure` wraps rather than stubs that agree with it.
 *
 * `createStructureBuilder` wants a Studio `Source`, which is far too large to
 * construct here. Building and serializing the nodes below only reaches for
 * three pieces of it — the schema, i18n, and new-document options (plus, on
 * v7, the workspace's ids and `document.singletons`) — so those stubs are the
 * whole of the fixture.
 */
// v6 reads `source`, v7 reads `workspace` - the same stub serves both majors.
const studioStub = {
  projectId: 'test',
  dataset: 'test',
  schema: {get: () => undefined, getTypeNames: () => []},
  i18n: {t: (key: string) => key},
  document: {resolveNewDocumentOptions: () => [], singletons: []},
}

const S: StructureBuilder = createStructureBuilder({
  source: studioStub,
  workspace: studioStub,
  perspectiveStack: [],
} as never)

const context = {} as StructureResolverContext

/** Serializes whatever a wrapped resolver returned, builder or plain node. */
function serialize(root: unknown): PaneNode {
  const node = root as {serialize?: (options?: unknown) => PaneNode}
  return typeof node.serialize === 'function' ? node.serialize({path: []}) : (root as PaneNode)
}

/** The ids and types of a serialized list's items, in order. */
function itemsOf(root: unknown): {id: string; type: string}[] {
  const {items} = serialize(root) as unknown as {items?: {id: string; type: string}[]}
  return items ?? []
}

function resolveChild(root: unknown, itemId: string): unknown {
  const node = serialize(root)
  // A list's default child resolver looks the item up on its parent, so the
  // serialized node has to be passed back in the way real resolution does.
  const options = {parent: node} as PaneSiblingContext
  return typeof node.child === 'function' ? node.child(itemId, options) : node.child
}

beforeEach(() => {
  resetInboxAvailability()
  resetWarnings()
})

describe('wrapStructure', () => {
  it('resolves the Inbox id whether or not an entry produced it', () => {
    const wrapped = wrapStructure(
      () =>
        S.list()
          .id('content')
          .items([S.listItem().id('post').title('Posts')]),
      resolveConfig(),
    )

    // Resolution reaches a child purely by id, so the landing redirect and a
    // hand-placed item both work without the plugin's own entry being there.
    const home = resolveChild(wrapped(S, context), INBOX_PANE_ID) as {getId: () => string}

    expect(home.getId()).toBe(INBOX_PANE_ID)
  })

  it('leaves a hand-placed Inbox item alone rather than adding a second one', () => {
    const wrapped = wrapStructure(
      () =>
        S.list()
          .id('content')
          .items([S.listItem().id('post').title('Posts'), inboxListItem(S)]),
      resolveConfig(),
    )

    expect(itemsOf(wrapped(S, context)).map((item) => item.id)).toEqual(['post', INBOX_PANE_ID])
  })

  it('leaves every other id to the structure it wrapped', () => {
    const wrapped = wrapStructure(
      () =>
        S.list()
          .id('content')
          .items([
            S.listItem()
              .title('Posts')
              .id('post')
              .child(
                S.documentList().id('posts').apiVersion('2024-01-01').filter('_type == "post"'),
              ),
          ]),
      resolveConfig(),
    )

    // Serializing the list serializes its items too, so this is the developer's
    // own child arriving through the untouched default resolver.
    const child = resolveChild(wrapped(S, context), 'post') as {id: string; type: string}

    expect(child.type).toBe('documentList')
    expect(child.id).toBe('posts')
  })

  it('works when the root is not a list at all', () => {
    // The case that used to be unsupported: there is no list to add an item to,
    // but a child resolver does not need one.
    const wrapped = wrapStructure(
      () => S.documentList().id('posts').apiVersion('2024-01-01').filter('_type == "post"'),
      resolveConfig(),
    )

    const home = resolveChild(wrapped(S, context), INBOX_PANE_ID) as {getId: () => string}

    expect(home.getId()).toBe(INBOX_PANE_ID)
    expect(isInboxAvailable('structure')).toBe(true)
  })

  it('falls back to S.defaults() when no structure was configured', () => {
    const home = resolveChild(wrapStructure(undefined, resolveConfig())(S, context), INBOX_PANE_ID)

    expect((home as {getId: () => string}).getId()).toBe(INBOX_PANE_ID)
  })

  it('awaits an async structure resolver', async () => {
    const wrapped = wrapStructure(() => Promise.resolve(S.list().id('content')), resolveConfig())

    const home = resolveChild(await wrapped(S, context), INBOX_PANE_ID)

    expect((home as {getId: () => string}).getId()).toBe(INBOX_PANE_ID)
  })

  it('adds a visible list item above a divider', () => {
    const wrapped = wrapStructure(
      () =>
        S.list()
          .id('content')
          .items([S.listItem().id('post').title('Posts')]),
      resolveConfig(),
    )

    const items = itemsOf(wrapped(S, context))

    expect(items.map((item) => item.id)).toEqual([INBOX_PANE_ID, items[1].id, 'post'])
    expect(items[1].type).toBe('divider')
  })

  it('adds a visible list item above a divider when the resolver is async', async () => {
    const wrapped = wrapStructure(
      () =>
        Promise.resolve(
          S.list()
            .id('content')
            .items([S.listItem().id('post').title('Posts')]),
        ),
      resolveConfig(),
    )

    const items = itemsOf(await wrapped(S, context))

    expect(items.map((item) => item.id)).toEqual([INBOX_PANE_ID, items[1].id, 'post'])
    expect(items[1].type).toBe('divider')
  })

  it('reports availability only once the async resolver settles', async () => {
    const wrapped = wrapStructure(() => Promise.resolve(S.list().id('content')), resolveConfig())

    const result = wrapped(S, context)
    expect(isInboxAvailable('structure')).toBe(false)

    await result

    expect(isInboxAvailable('structure')).toBe(true)
  })

  it('warns but keeps the pane reachable when there is no list to add to', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const wrapped = wrapStructure(
      () => S.documentList().id('posts').apiVersion('2024-01-01').filter('_type == "post"'),
      resolveConfig(),
    )
    const home = resolveChild(wrapped(S, context), INBOX_PANE_ID)

    expect(warn.mock.calls.flat().join(' ')).toContain('does not have a list at its root')
    expect((home as {getId: () => string}).getId()).toBe(INBOX_PANE_ID)
  })

  it('disables the redirect when the root cannot be extended', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // An observable root — the one shape there is no way to extend from here.
    const observable = {subscribe: () => ({unsubscribe: () => {}})}

    const result = wrapStructure(() => observable, resolveConfig())(S, context)

    expect(result).toBe(observable)
    expect(warn).toHaveBeenCalledOnce()
    expect(isInboxAvailable('structure')).toBe(false)
  })

  it('tracks availability per tool name', () => {
    wrapStructure(() => S.list().id('content'), resolveConfig({toolName: 'cars'}))(S, context)

    expect(isInboxAvailable('cars')).toBe(true)
    expect(isInboxAvailable('structure')).toBe(false)
  })

  it('builds a Inbox pane that carries its sources and refuses intents', () => {
    const wrapped = wrapStructure(() => S.list().id('content'), resolveConfig())
    const home = resolveChild(wrapped(S, context), INBOX_PANE_ID) as {
      getOptions: () => Record<string, unknown>
      spec: {canHandleIntent?: () => boolean}
    }

    expect(home.getOptions()).toEqual({
      sources: [],
      ask: false,
      summarize: true,
      suggestTodos: true,
      contentGaps: undefined,
      context: undefined,
    })
    // A dashboard pane must never win the race to handle an `edit` intent.
    expect(home.spec.canHandleIntent?.()).toBe(false)
  })
})
