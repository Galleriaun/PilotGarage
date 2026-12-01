// Node fixture (no test runner in this repo): node --experimental-strip-types scripts/test-sayfala.mts
// Reproduces the bakiye bug: Supabase returns at most 1000 rows per request, so a
// single unpaged select of ONAYLANDI işlemler silently drops the oldest rows once a
// business passes 1000 — adding a 10.000 ₺ gelir then pushes an old 9.000 ₺ gelir
// out of the window and the bakiye moves by only +1.000 ₺.
import assert from 'node:assert/strict'
import { tumSayfalar, MAX_ROWS } from '../src/lib/sayfala.ts'

interface Row { id: string; kurus: number }

/** Fake PostgREST: keyset by id ascending, capped at MAX_ROWS like hosted Supabase. */
function fakeServer(rows: Row[]) {
  const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
  return (sonId: string | null, limit: number) =>
    Promise.resolve({
      data: sorted.filter((r) => sonId === null || r.id > sonId).slice(0, Math.min(limit, MAX_ROWS)),
      error: null,
    })
}

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`

// 1000 old rows: the oldest is a 9.000 ₺ gelir, the rest 100 ₺ each.
const rows: Row[] = [{ id: id(0), kurus: 900_000 }]
for (let n = 1; n < 1000; n++) rows.push({ id: id(n), kurus: 10_000 })
const sum = (r: Row[]) => r.reduce((s, x) => s + x.kurus, 0)

const once = async (all: Row[]) => (await fakeServer(all)(null, 100_000)).data // old behaviour
const before = sum(await once(rows))
const withNew = [...rows, { id: id(5000), kurus: 1_000_000 }] // +10.000 ₺
// Old behaviour: capped, newest kept (desc order) → oldest 9.000 ₺ falls out.
const oldAfter = sum([...withNew].sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, MAX_ROWS))
assert.equal(oldAfter - before, 100_000, 'repro: tek sorgu ile bakiye yalnızca +1.000 ₺ artar')

// Fixed behaviour: every page fetched → exactly +10.000 ₺.
const fetch = fakeServer(withNew)
const all = await tumSayfalar<Row>((sonId, limit) => fetch(sonId, limit))
assert.equal(all.length, 1001)
assert.equal(sum(all) - before, 1_000_000, 'sayfalı çekim: bakiye tam +10.000 ₺ artar')
assert.equal(new Set(all.map((r) => r.id)).size, 1001, 'satır tekrarı yok')

// Exactly a page boundary (2000 rows) and empty table.
const two = Array.from({ length: 2000 }, (_, n) => ({ id: id(n), kurus: 1 }))
assert.equal((await tumSayfalar<Row>(fakeServer(two))).length, 2000)
assert.equal((await tumSayfalar<Row>(fakeServer([]))).length, 0)

// Errors propagate.
await assert.rejects(tumSayfalar<Row>(() => Promise.resolve({ data: null, error: new Error('x') })))

console.log('sayfala: ALL TESTS PASSED')
