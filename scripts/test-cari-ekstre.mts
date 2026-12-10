// Node fixture: node --experimental-strip-types scripts/test-cari-ekstre.mts
// Cari tahsilat takibi: açık (tahsil edilmemiş) borçlar, en eski borcun yaşı,
// ve cariye WhatsApp'tan gönderilecek ekstre metni.
import assert from 'node:assert/strict'
import { acikBorclar, ekstreMetni } from '../src/features/yonetim/cariEkstre.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }
const h = (tarih: string, tutar: string, kasa_durumu: 'YOK' | 'BEKLIYOR' | 'YANSIDI', tur: 'GELIR' | 'GIDER' = 'GELIR', note = '') =>
  ({ tarih, tutar, kasa_durumu, tur, note })

const hareketler = [
  h('2026-11-03', '2100.00', 'YANSIDI', 'GELIR', '35AAA111'), // tahsil edildi
  h('2026-11-10', '2100.00', 'YOK', 'GELIR', '35 BBB 222'),
  h('2026-11-25', '4200.50', 'YOK', 'GELIR', 'Toplu 13–22.11'),
  h('2026-12-05', '2100.00', 'BEKLIYOR', 'GELIR', '35CCC333'), // tahsilat onayda
  h('2026-12-06', '500.00', 'YOK', 'GIDER', 'iade'), // borç değil
]

t(() => {
  const a = acikBorclar(hareketler, '2026-12-10')
  assert.equal(a.adet, 2)
  assert.equal(a.kurus, 630050)
  assert.equal(a.enEski, '2026-11-10')
  assert.equal(a.gun, 30)
  assert.deepEqual(a.kalemler.map((k) => k.tarih), ['2026-11-10', '2026-11-25'])
})
t(() => {
  const a = acikBorclar([h('2026-11-03', '2100.00', 'YANSIDI')], '2026-12-10')
  assert.deepEqual([a.adet, a.kurus, a.enEski, a.gun], [0, 0, null, 0])
})
t(() => {
  const m = ekstreMetni('BORUSAN', hareketler, '2026-12-10')
  assert.ok(m.startsWith('Merhaba, BORUSAN hesabının 10.12.2026 itibarıyla açık bakiyesi:'))
  assert.ok(m.includes('10.11.2026 · 35 BBB 222 · 2.100,00 ₺'), m)
  assert.ok(m.includes('25.11.2026 · Toplu 13–22.11 · 4.200,50 ₺'), m)
  assert.ok(m.includes('Toplam: 6.300,50 ₺'), m)
  assert.ok(m.includes('Pilot Garage Bornova Otogar'))
  assert.ok(!m.includes('35AAA111') && !m.includes('35CCC333'))
})
t(() => assert.match(ekstreMetni('X', [], '2026-12-10'), /açık bakiyesi bulunmuyor/))

console.log(`test-cari-ekstre: ${n} OK`)
