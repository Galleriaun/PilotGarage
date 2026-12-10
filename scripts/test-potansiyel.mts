// Node fixture: node --experimental-strip-types scripts/test-potansiyel.mts
// Potansiyel cari (076): sıralama, açık/geciken sayısı, tür ve durum etiketleri.
import assert from 'node:assert/strict'
import {
  DURUMLAR, TURLER, acikMi, adaySirala, takipDurumu, ozet,
} from '../src/features/potansiyel/potansiyel.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

// kodlar DB check listesiyle aynı
t(() => assert.deepEqual(TURLER.map((x) => x.kod), ['GALERI', 'FILO', 'SIGORTA', 'BANKA', 'BAYI', 'DIGER']))
t(() => assert.deepEqual(DURUMLAR.map((x) => x.kod), ['YENI', 'GORUSULDU', 'TEKLIF', 'KAZANILDI', 'KAYBEDILDI']))

t(() => assert.equal(acikMi('TEKLIF'), true))
t(() => assert.equal(acikMi('KAZANILDI'), false))
t(() => assert.equal(acikMi('KAYBEDILDI'), false))

// takip: sıradaki tarih geçmiş → GECIKTI, bugün → BUGUN, yok → null; kapalıda hep null
const bugun = '2026-12-10'
t(() => assert.equal(takipDurumu({ durum: 'YENI', sonraki_tarih: '2026-12-09' }, bugun), 'GECIKTI'))
t(() => assert.equal(takipDurumu({ durum: 'YENI', sonraki_tarih: '2026-12-10' }, bugun), 'BUGUN'))
t(() => assert.equal(takipDurumu({ durum: 'YENI', sonraki_tarih: '2026-12-11' }, bugun), null))
t(() => assert.equal(takipDurumu({ durum: 'YENI', sonraki_tarih: null }, bugun), null))
t(() => assert.equal(takipDurumu({ durum: 'KAZANILDI', sonraki_tarih: '2026-12-01' }, bugun), null))

// sıralama: açıklar önce; açıklarda en erken sıradaki tarih önce (tarihsizler sonda, sonra ada göre);
// kapalılar en son güncellenen önce
const a = (id: string, durum: string, sonraki_tarih: string | null, ad = id, updated_at = '2026-12-01T10:00:00Z') =>
  ({ id, durum, sonraki_tarih, ad, updated_at })
t(() => {
  const r = adaySirala([
    a('kaz', 'KAZANILDI', null, 'kaz', '2026-12-05T10:00:00Z'),
    a('kay', 'KAYBEDILDI', null, 'kay', '2026-12-08T10:00:00Z'),
    a('tarihsizB', 'YENI', null, 'B Filo'),
    a('tarihsizA', 'YENI', null, 'A Galeri'),
    a('gec', 'TEKLIF', '2026-12-01'),
    a('yarin', 'GORUSULDU', '2026-12-11'),
  ], bugun)
  assert.deepEqual(r.map((x) => x.id), ['gec', 'yarin', 'tarihsizA', 'tarihsizB', 'kay', 'kaz'])
})

// özet: açık, takibi bugün/geçmiş olan, kazanılan
t(() => {
  assert.deepEqual(ozet([
    a('1', 'YENI', '2026-12-09'), a('2', 'TEKLIF', '2026-12-10'), a('3', 'GORUSULDU', '2026-12-20'),
    a('4', 'KAZANILDI', '2026-12-01'), a('5', 'KAYBEDILDI', null),
  ], bugun), { acik: 3, takipGerekli: 2, kazanilan: 1 })
})

console.log(`test-potansiyel: ${n} OK`)
