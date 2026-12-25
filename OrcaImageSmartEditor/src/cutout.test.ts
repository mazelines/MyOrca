import { assert, test } from 'orca/testing'
import { freeJob, removeBackground } from './cutout.mjs'

const id = '277146ef-9eb1-4d44-8943-4b6930c64515'
const url = 'https://d8j0ntlcm91z4.cloudfront.net/example.png'

function simulation(quotes: unknown[], result = url) {
  const calls: string[][] = []
  const run = async (args: string[]) => {
    calls.push(args)
    if (args[1] === 'cost') return quotes.shift()
    if (args[0] === 'upload') return { id }
    return [{ status: 'completed', result_url: result }]
  }
  return { run, calls }
}

test('paid, missing or malformed prices never upload an image or submit a job', async () => {
  for (const credits of [1, .1, -1, false, '0', null, undefined]) {
    const { run, calls } = simulation([{ credits }])
    assert.equal(await freeJob('local.png', run), null)
    assert.equal(calls.length, 1)
    assert.equal(calls[0][1], 'cost')
    assert.ok(!calls[0].includes('local.png'))
  }
})

test('only the exact uploaded reference at zero credits can be submitted, once', async () => {
  const { run, calls } = simulation([{ credits: 0 }, { credits: 0 }])
  const result = await freeJob('input.png', run)
  assert.equal(result?.href, url)
  assert.deepEqual(calls.map(c => c.slice(0, 2).join(' ')), ['generate cost', 'upload create', 'generate cost', 'generate create'])
  assert.deepEqual(calls[2].slice(2), ['image_background_remover', '--image', id])
  assert.deepEqual(calls[3].slice(2, 5), calls[2].slice(2))
})

test('a changed quote after upload stops before generation, and foreign URLs are refused', async () => {
  const { run, calls } = simulation([{ credits: 0 }, { credits: 1 }])
  assert.equal(await freeJob('input.png', run), null)
  assert.equal(calls.length, 3)
  for (const invalid of ['file:///out.png', 'https://example.com/out.png', 'http://127.0.0.1/']) {
    await assert.rejects(freeJob('input.png', simulation([{ credits: 0 }, { credits: 0 }], invalid).run))
  }
})

test('quote errors fall back locally without ever retrying a cloud submission', async () => {
  const offline = async () => { throw new Error('offline') }
  assert.equal(await freeJob('local.png', offline), null)
  const { run, calls } = simulation([{ credits: 0 }, { credits: 0 }])
  await assert.rejects(freeJob('local.png', async (args: string[]) => {
    const result = await run(args)
    if (args[0] === 'generate' && args[1] === 'create') throw new Error('lost response')
    return result
  }))
  assert.equal(calls.length, 4)
})

test('invalid input never reaches either cutout engine', async () => {
  for (const key of ['local', 'higgsfield']) {
    await assert.rejects(removeBackground(new Uint8Array(8), key, new AbortController().signal))
  }
})
