import { assert, mountWorker, test } from 'orca/testing'
import * as worker from './worker.mjs'

const sample = new URL('../assets/sample.png', import.meta.url).href

test('accepts a single copied file path including Explorer quotes and Unicode', () => {
  const local = worker.localPath(sample)
  const path = local.replace('sample.png', '작업 01.PNG')
  assert.equal(worker.localPath('  "' + path + '"\r\n'), path)
  assert.equal(worker.localPath("'" + path + "'"), path)
  assert.equal(worker.localPath(sample.replace('sample.png', encodeURIComponent('작업 01.PNG'))), path)
})

test('rejects URLs, relative paths, shares, lists and non-image paths', () => {
  for (const path of ['image.png', 'https://example.com/test.png', 'file://other/share/test.png',
    '\\\\server\\share\\test.png', sample + '\n' + sample, sample.replace('.png', '.js')]) {
    assert.throws(() => worker.localPath(path))
  }
})

test('worker delivers bounded chunks, checks the version and rejects invalid offsets', async () => {
  const host = await mountWorker(worker)
  try {
    const first = await host.request('image.read', { path: sample, offset: 0, stamp: '' })
    assert.equal(first.name, 'sample.png')
    assert.equal(first.mime, 'image/png')
    assert.ok(first.data.startsWith('iVBORw0KGgo'))
    assert.ok(JSON.stringify(first).length < 1024 * 1024)
    const offset = 512 * 1024
    assert.ok(first.total > offset)
    const last = await host.request('image.read', { path: sample, offset, stamp: first.stamp })
    assert.equal(last.data.length, Math.ceil((first.total - offset) / 3) * 4)
    await assert.rejects(host.request('image.read', { path: sample, offset, stamp: 'stale' }))
    await assert.rejects(host.request('image.read', { path: sample, offset: -1, stamp: first.stamp }))
    await assert.rejects(host.request('image.read', { path: sample, offset: first.total, stamp: first.stamp }))
    assert.deepEqual(host.refusals, [])
  } finally {
    await host.deactivate()
  }
})
