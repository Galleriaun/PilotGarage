// Node fixture: node --experimental-strip-types scripts/test-siralama.mts
// usePendingIslemler (Onay kuyruğu) ve usePersonelOdemeler (avans borcu bu
// satırlardan hesaplanır) tek select ile 1000 satırda sessizce kırpılıyordu.
// Sayfalı çekim id sırasıyla döner; ekranın sırası bu yardımcılarla kurulur.
import assert from 'node:assert/strict'
import { MAX_ROWS, tumSayfalar } from '../src/lib/sayfala.ts'
import { eskidenYeniye, odemeSirasi } from '../src/lib/siralama.ts'

let n = 0
const t = async (f: () => void | Promise<void>) => { await f(); n++ }

interface P { id: string; created_at: string }
interface O { id: string; tarih: string; created_at: string }

function fakeServer<T extends { id: string }>(rows: T[]) {
  const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
  return (sonId: string | null, limit: number) =>
    Promise.resolve({
      data: sorted.filter((r) => sonId === null || r.id > sonId).slice(0, Math.min(limit, MAX_ROWS)),
      error: null,
    })
}

// ── Onay kuyruğu: en eski önce, eşitlikte id artan ──
const bekleyen: P[] = Array.from({ length: 1500 }, (_, i) => ({
  id: `p-${String((i * 37) % 1500).padStart(5, '0')}`,
  created_at: new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString(),
}))
await t(async () => {
  const tek = await fakeServer(bekleyen)(null, 100000)
  assert.equal(tek.data.length, 1000) // hatanın kendisi
  const tum = eskidenYeniye(await tumSayfalar(fakeServer(bekleyen)))
  assert.equal(tum.length, 1500)
  for (let i = 1; i < tum.length; i++) assert.ok(tum[i - 1].created_at <= tum[i].created_at)
})
await t(() => assert.deepEqual(
  eskidenYeniye([
    { id: 'b', created_at: '2026-01-01T00:00:00Z' },
    { id: 'a', created_at: '2026-01-01T00:00:00Z' },
  ]).map((r) => r.id),
  ['a', 'b'],
))

// ── personel ödemeleri: tarih azalan → created_at azalan → id azalan ──
const odemeler: O[] = Array.from({ length: 2100 }, (_, i) => ({
  id: `o-${String((i * 53) % 2100).padStart(5, '0')}`,
  tarih: `2026-${String(1 + (i % 12)).padStart(2, '0')}-15`,
  created_at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
}))
await t(async () => {
  const tum = odemeSirasi(await tumSayfalar(fakeServer(odemeler)))
  assert.equal(tum.length, 2100)
  for (let i = 1; i < tum.length; i++) {
    const a = tum[i - 1], b = tum[i]
    assert.ok(a.tarih > b.tarih || (a.tarih === b.tarih && a.created_at >= b.created_at), `sıra ${i}`)
  }
})
await t(() => assert.deepEqual(
  odemeSirasi([
    { id: 'x', tarih: '2026-01-01', created_at: '2026-01-01T00:00:00Z' },
    { id: 'y', tarih: '2026-01-02', created_at: '2026-01-01T00:00:00Z' },
    { id: 'z', tarih: '2026-01-01', created_at: '2026-01-01T00:00:00Z' },
  ]).map((r) => r.id),
  ['y', 'z', 'x'],
))
// girdi dizisi değiştirilmez
await t(() => {
  const g = [{ id: 'b', created_at: '2' }, { id: 'a', created_at: '1' }]
  eskidenYeniye(g)
  assert.deepEqual(g.map((r) => r.id), ['b', 'a'])
})
console.log(`siralama: ALL TESTS PASSED (${n})`)
