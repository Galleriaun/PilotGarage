// Node fixture: node --experimental-strip-types scripts/test-cari-takvim.mts
// Düzenli cari (Arabam.com) takibi (069): haftalık (Pzt–Paz) faturalanacak
// dönemler + aylık alacak / vade takvimi (iş ayının bir sonraki ayının vade günü).
import assert from 'node:assert/strict'
import { aylikAlacak, faturaDonemleri, haftaBaslangici } from '../src/features/yonetim/cariTakvim.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

// hafta Pazartesi başlar (tr)
t(() => assert.equal(haftaBaslangici('2026-12-02'), '2026-11-30')) // Çarşamba → Pzt
t(() => assert.equal(haftaBaslangici('2026-11-30'), '2026-11-30')) // Pazartesi
t(() => assert.equal(haftaBaslangici('2026-12-06'), '2026-11-30')) // Pazar
t(() => assert.equal(haftaBaslangici('2026-01-01'), '2025-12-29')) // yıl geçişi

const kayitlar = [
  { tarih: '2026-11-30', durum: 'TAMAMLANDI', fatura_kesildi: false, kurus: 221000 },
  { tarih: '2026-12-01', durum: 'TAMAMLANDI', fatura_kesildi: false, kurus: 221000 },
  { tarih: '2026-12-06', durum: 'TAMAMLANDI', fatura_kesildi: false, kurus: 150000 },
  { tarih: '2026-12-07', durum: 'TAMAMLANDI', fatura_kesildi: false, kurus: 100000 },
  { tarih: '2026-12-02', durum: 'AKTIF', fatura_kesildi: false, kurus: 999900 },       // tamamlanmamış
  { tarih: '2026-12-03', durum: 'TAMAMLANDI', fatura_kesildi: true, kurus: 999900 },   // faturalı
  { tarih: '2026-12-04', durum: 'TAMAMLANDI', fatura_kesildi: false, kurus: null },     // tutarsız → sayılmaz
]
t(() => assert.deepEqual(faturaDonemleri(kayitlar, '2026-12-08'), [
  { bas: '2026-11-30', bit: '2026-12-06', adet: 3, tutar: 592000, tamamlandi: true },
  { bas: '2026-12-07', bit: '2026-12-13', adet: 1, tutar: 100000, tamamlandi: false }, // hafta sürüyor
]))
t(() => assert.deepEqual(faturaDonemleri([], '2026-12-08'), []))

// aylık alacak: borç hareketleri (tur GELIR) iş ayına göre; vade = sonraki ayın vade günü
const hareketler = [
  { tarih: '2026-10-05', tur: 'GELIR', kurus: 221000, kasa_durumu: 'YANSIDI' },
  { tarih: '2026-10-20', tur: 'GELIR', kurus: 221000, kasa_durumu: 'YANSIDI' },
  { tarih: '2026-11-03', tur: 'GELIR', kurus: 221000, kasa_durumu: 'BEKLIYOR' },
  { tarih: '2026-11-28', tur: 'GELIR', kurus: 150000, kasa_durumu: 'YOK' },
  { tarih: '2026-12-01', tur: 'GELIR', kurus: 221000, kasa_durumu: 'YOK' },
  { tarih: '2026-11-15', tur: 'GIDER', kurus: 50000, kasa_durumu: 'BEKLIYOR' }, // genel ödeme: aylara dağıtılmaz
] as const
const a = aylikAlacak([...hareketler], 17, '2026-12-18')
t(() => assert.deepEqual(a.map((r) => r.ay), ['2026-12-01', '2026-11-01', '2026-10-01']))
t(() => assert.deepEqual(a[1], {
  ay: '2026-11-01', adet: 2, tutar: 371000, tahsil: 0, onayda: 221000, kalan: 150000,
  vade: '2026-12-17', durum: 'GECIKTI',
}))
t(() => assert.deepEqual(a[2], {
  ay: '2026-10-01', adet: 2, tutar: 442000, tahsil: 442000, onayda: 0, kalan: 0,
  vade: '2026-11-17', durum: 'ODENDI',
}))
t(() => assert.deepEqual(a[0], {
  ay: '2026-12-01', adet: 1, tutar: 221000, tahsil: 0, onayda: 0, kalan: 221000,
  vade: '2027-01-17', durum: 'ACIK',
}))
// vade günü yoksa vade null, gecikme hesaplanmaz
t(() => assert.equal(aylikAlacak([...hareketler], null, '2026-12-18')[1].vade, null))
t(() => assert.equal(aylikAlacak([...hareketler], null, '2026-12-18')[1].durum, 'ACIK'))
// vade günü: tahsilat onayda ise gecikmiş sayılmaz
t(() => assert.equal(aylikAlacak([{ tarih: '2026-11-03', tur: 'GELIR', kurus: 100, kasa_durumu: 'BEKLIYOR' }], 17, '2026-12-20')[0].durum, 'ONAYDA'))
console.log(`cari-takvim: ALL TESTS PASSED (${n})`)

// ── fatura başlangıcı (owner 2026-12-10): 05.10.2026 öncesi işler fatura dönemi oluşturmaz ──
{
  const d = faturaDonemleri([
    { tarih: '2026-10-04', durum: 'TAMAMLANDI', fatura_kesildi: false, kurus: 100 },
    { tarih: '2026-10-05', durum: 'TAMAMLANDI', fatura_kesildi: false, kurus: 200 },
  ], '2026-12-10')
  assert.deepEqual(d.map((x) => [x.bas, x.adet, x.tutar]), [['2026-10-05', 1, 200]])
  console.log('fatura başlangıcı: ok')
}
