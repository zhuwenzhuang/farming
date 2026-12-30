import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkspaceMediaStore, type WatchWorkspaceFiles } from '../src/hooks/useWorkspaceMedia'

test('media share one Project watch, deduplicate writes and revalidate changed versions only', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const calls: string[][] = []
  let event!: Parameters<WatchWorkspaceFiles>[2]
  let ready!: NonNullable<Parameters<WatchWorkspaceFiles>[3]>
  const store = createWorkspaceMediaStore((root, paths, notify, onReady) => {
    assert.equal(root, 'project')
    event = notify
    ready = onReady!
    calls.push([...paths])
    return { update: paths => calls.push([...paths]), close: () => calls.push([]) }
  })
  const clip = store('project', 'clip.mp4')
  const poster = store('project', 'poster.jpg')
  let notifications = 0
  const stopClip = clip.subscribe(() => notifications++)
  const stopDuplicate = store('project', 'clip.mp4').subscribe(() => notifications++)
  const stopPoster = poster.subscribe(() => notifications++)
  await Promise.resolve()
  assert.deepEqual(calls, [['clip.mp4', 'poster.jpg']])
  const versions = { 'clip.mp4': 'a', 'poster.jpg': 'b' }
  ready(Object.keys(versions), 'watch-added', versions)
  ready(Object.keys(versions), 'reconnected', versions)
  t.mock.timers.tick(500)
  assert.equal(notifications, 0)
  const changed = { rootId: 'project', path: 'clip.mp4', type: 'change', mediaVersion: 'c' } as const
  event({ ...changed, type: 'unlink', mediaVersion: undefined })
  event({ ...changed, type: 'add' })
  event(changed)
  t.mock.timers.tick(500)
  assert.equal(clip.snapshot(), 1)
  assert.equal(notifications, 2)
  ready(Object.keys(versions), 'reconnected', { 'clip.mp4': 'c', 'poster.jpg': 'd' })
  t.mock.timers.tick(500)
  assert.equal(poster.snapshot(), 1)
  assert.equal(clip.snapshot(), 1)
  assert.equal(notifications, 3)
  stopDuplicate()
  await Promise.resolve()
  assert.equal(calls.length, 1)
  event({ ...changed, mediaVersion: 'e' })
  stopClip()
  await Promise.resolve()
  stopPoster()
  await Promise.resolve()
  t.mock.timers.tick(500)
  assert.equal(notifications, 3)
  assert.deepEqual(calls, [['clip.mp4', 'poster.jpg'], ['poster.jpg'], []])
})
