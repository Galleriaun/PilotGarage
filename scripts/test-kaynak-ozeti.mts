// Node fixture: node --experimental-strip-types scripts/test-kaynak-ozeti.mts
// Reklam kaynak raporu: ayın web randevuları kaynağa göre (Google Ads / utm /
// doğrudan) → kaç randevu, kaçı kayda döndü, o kayıtların cirosu (kuruş).
import assert from 'node:assert/strict'
import { kaynakOzeti } from '../src/features/randevu/kaynakOzeti.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

const r = (id: string, created_at: string, kaynak: Record<string, string> | null, kayit_id: string | null = null, durum = 'YENI') =>
  ({ id, created_at, kaynak, kayit_id, durum })
const randevular = [
  r('1', '2026-12-03T09:00:00Z', { gclid: 'x' }, 'k1', 'GELDI'),
  r('2', '2026-12-04T09:00:00Z', { gbraid: 'y' }),
  r('3', '2026-12-05T09:00:00Z', { utm_source: 'instagram' }, 'k2', 'GELDI'),
  r('4', '2026-12-06T09:00:00Z', null, 'k3', 'GELDI'),
  r('5', '2026-12-07T09:00:00Z', { sayfa: '/randevu' }, null, 'IPTAL'),
  r('6', '2026-11-30T22:30:00Z', { gclid: 'z' }), // İstanbul'da 01.12 → Aralık
  r('7', '2026-11-29T09:00:00Z', { gclid: 'q' }), // Kasım
]
const kurus = new Map([['k1', 1250000], ['k2', 750000], ['k3', 900000]])

t(() => {
  const o = kaynakOzeti(randevular, kurus, '2026-12')
  assert.deepEqual(o, [
    { kaynak: 'Google Ads', randevu: 3, kayit: 1, kurus: 1250000 },
    { kaynak: 'Doğrudan / Google haritalar', randevu: 2, kayit: 1, kurus: 900000 },
    { kaynak: 'instagram', randevu: 1, kayit: 1, kurus: 750000 },
  ])
})
// kayıt silinmiş / tutarı bilinmiyorsa ciro 0 sayılır, kayıt yine sayılır
t(() => {
  const o = kaynakOzeti([r('1', '2026-12-03T09:00:00Z', { gclid: 'x' }, 'kX', 'GELDI')], kurus, '2026-12')
  assert.deepEqual(o, [{ kaynak: 'Google Ads', randevu: 1, kayit: 1, kurus: 0 }])
})
t(() => assert.deepEqual(kaynakOzeti(randevular, kurus, '2026-10'), []))

console.log(`test-kaynak-ozeti: ${n} OK`)
