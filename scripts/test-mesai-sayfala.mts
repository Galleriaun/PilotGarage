// Node fixture: node --experimental-strip-types scripts/test-mesai-sayfala.mts
// Mesai raporu tek select ile 1000 satırda sessizce kırpılıyordu (aralıksız
// "Tümü"de .limit(1000), aralıklıda sunucunun max_rows'u). Saat toplamı bu
// satırlardan eşleştirildiği için eksik satır = eksik saat. Sayfalı çekim tüm
// satırları getirmeli ve ekranın beklediği sırayı (yeni → eski) kurmalı.
import assert from 'node:assert/strict'
import { MAX_ROWS } from '../src/lib/sayfala.ts'
import { mesaiTumSayfalar } from '../src/features/mesai/sayfa.ts'

interface Row { id: string; created_at: string }

function fakeServer(rows: Row[]) {
  const sorted = [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))
  return (sonId: string | null, limit: number) =>
    Promise.resolve({
      data: sorted.filter((r) => sonId === null || r.id > sonId).slice(0, Math.min(limit, MAX_ROWS)),
      error: null,
    })
}

// id sırası created_at sırasından BAĞIMSIZ (uuid) — sıralamanın gerçekten kurulduğunu sınar
const rows: Row[] = Array.from({ length: 2345 }, (_, i) => ({
  id: `id-${String((i * 7919) % 2345).padStart(5, '0')}`,
  created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
}))

// hatanın kendisi: tek sorgu yalnızca 1000 satır görür
const tek = await fakeServer(rows)(null, 100000)
assert.equal(tek.data.length, 1000)

const tum = await mesaiTumSayfalar<Row>(fakeServer(rows))
assert.equal(tum.length, rows.length, 'tüm satırlar gelmeli')
assert.equal(new Set(tum.map((r) => r.id)).size, rows.length, 'tekrar eden satır olmamalı')
for (let i = 1; i < tum.length; i++) {
  assert.ok(tum[i - 1].created_at >= tum[i].created_at, `sıra yeni → eski olmalı (${i})`)
}
// aynı created_at'te id azalan (kararlı sıra)
const esit = await mesaiTumSayfalar<Row>(fakeServer([
  { id: 'a', created_at: '2026-01-01T00:00:00Z' },
  { id: 'b', created_at: '2026-01-01T00:00:00Z' },
]))
assert.deepEqual(esit.map((r) => r.id), ['b', 'a'])

assert.deepEqual(await mesaiTumSayfalar<Row>(fakeServer([])), [])
await assert.rejects(
  mesaiTumSayfalar<Row>(() => Promise.resolve({ data: null, error: { message: 'boom' } })),
  /boom/,
)
console.log('mesai-sayfala: ALL TESTS PASSED')
