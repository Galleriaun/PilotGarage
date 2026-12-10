// Node fixture: node --experimental-strip-types scripts/test-gunsonu.mts
// Günsonu: el yazısı "Günsonu Bornova" formu yerine günün özeti —
// araç sayısı, bitmeyen işler, bedelsizler, yönteme göre peşin tahsilat,
// cariye yazılanlar, paket dağılımı ve WhatsApp metni.
import assert from 'node:assert/strict'
import { gunsonuMetni, gunsonuOzeti, type GunsonuKayit } from '../src/features/kayit/gunsonu.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }
const k = (o: Partial<GunsonuKayit>): GunsonuKayit => ({
  tarih: '2026-12-10', durum: 'TAMAMLANDI', tutar: null, paket: null,
  odeme_yontemi: null, cari_isletme_id: null, cari: null, ...o,
})
const eko = { name: 'EKO CLASS', price: '7500.00' }
const first = { name: 'FIRST CLASS', price: '12500.00' }

const rows = [
  k({ paket: first, odeme_yontemi: 'KREDI_KARTI' }), // 12.500 KK (paket fiyatı)
  k({ paket: eko, tutar: '7000.00', odeme_yontemi: 'NAKIT' }), // 7.000 nakit (tutar paketi ezer)
  k({ paket: eko, tutar: '7500.00', odeme_yontemi: null }), // yöntem belirsiz
  k({ tutar: '2100.00', cari_isletme_id: 'c1', cari: { name: 'BORUSAN' } }),
  k({ tutar: '2100.00', cari_isletme_id: 'c1', cari: { name: 'BORUSAN' } }),
  k({}), // bedelsiz (tutar ve paket yok)
  k({ paket: first, durum: 'AKTIF' }), // bitmedi: ciroya girmez
  k({ tarih: '2026-12-09', paket: first, odeme_yontemi: 'NAKIT' }), // başka gün
]

t(() => {
  const o = gunsonuOzeti(rows, '2026-12-10')
  assert.equal(o.arac, 7)
  assert.equal(o.tamamlanan, 6)
  assert.equal(o.devamEden, 1)
  assert.equal(o.bedelsiz, 1)
  assert.deepEqual(o.pesin, { NAKIT: 700000, KREDI_KARTI: 1250000, HAVALE: 0, BELIRSIZ: 750000 })
  assert.equal(o.pesinToplam, 2700000)
  assert.deepEqual(o.cari, [{ ad: 'BORUSAN', adet: 2, kurus: 420000 }])
  assert.equal(o.toplam, 3120000)
  assert.deepEqual(o.paketler, [{ ad: 'EKO CLASS', adet: 2 }, { ad: 'FIRST CLASS', adet: 2 }, { ad: 'Paketsiz', adet: 3 }])
})
t(() => {
  const m = gunsonuMetni(gunsonuOzeti(rows, '2026-12-10'), '2026-12-10', 'Bornova Otogar')
  assert.ok(m.startsWith('Günsonu Bornova Otogar · 10.12.2026'), m)
  for (const s of ['Araç: 7 (1 devam ediyor, 1 bedelsiz)', 'Nakit: 7.000 ₺', 'Kredi Kartı: 12.500 ₺', 'Yöntemi girilmemiş: 7.500 ₺',
    'Peşin toplam: 27.000 ₺', 'BORUSAN (cari): 2 iş · 4.200 ₺', 'Genel toplam: 31.200 ₺', 'EKO CLASS 2'])
    assert.ok(m.includes(s), `${s}\n${m}`)
  assert.ok(!m.includes('Havale'), 'sıfır kalem yazılmaz')
})
t(() => {
  const o = gunsonuOzeti(rows, '2026-12-11')
  assert.equal(o.arac, 0)
  assert.match(gunsonuMetni(o, '2026-12-11', 'X'), /Araç: 0/)
})

console.log(`test-gunsonu: ${n} OK`)
