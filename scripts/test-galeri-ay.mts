// Node fixture: node --experimental-strip-types scripts/test-galeri-ay.mts
// Arabam.com (GALERI) ana ekranı: ay seçici, ay özeti (iş/ciro, cari/peşin,
// müşteri dağılımı), günlere göre gruplama, sıradaki cari ödemesi.
import assert from 'node:assert/strict'
import {
  ayEtiketi,
  ayKaydir,
  ayOzeti,
  gunGruplari,
  siradakiOdeme,
  type AyKayit,
} from '../src/features/kayit/galeriAy.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

// ay etiketi + kaydırma (yıl geçişi)
t(() => assert.equal(ayEtiketi('2026-12'), 'Aralık 2026'))
t(() => assert.equal(ayEtiketi('2027-01'), 'Ocak 2027'))
t(() => assert.equal(ayKaydir('2026-12', 1), '2027-01'))
t(() => assert.equal(ayKaydir('2026-01', -1), '2025-12'))
t(() => assert.equal(ayKaydir('2026-07', -7), '2025-12'))

const CARI = 'cari-1'
const k = (o: Partial<AyKayit> & { id: string; tarih: string }): AyKayit => ({
  durum: 'TAMAMLANDI',
  musteri_adi: 'ARABAM TEDARİK',
  cari_isletme_id: CARI,
  kurus: 240000,
  ...o,
})
const liste: AyKayit[] = [
  k({ id: 'a', tarih: '2026-12-07' }),
  k({ id: 'b', tarih: '2026-12-07', musteri_adi: 'DENİZBANK', kurus: 282000 }),
  k({ id: 'c', tarih: '2026-12-05', musteri_adi: 'KAAN PLANA', cari_isletme_id: null, kurus: 1020000 }), // peşin
  k({ id: 'd', tarih: '2026-12-03' }),
  k({ id: 'e', tarih: '2026-12-04', durum: 'AKTIF', kurus: 500000 }), // devam ediyor → ciroya girmez
  k({ id: 'f', tarih: '2026-12-04', kurus: null }), // tutarsız → adet sayılır, ciro sayılmaz
  k({ id: 'g', tarih: '2026-11-30' }), // başka ay
]

t(() =>
  assert.deepEqual(ayOzeti(liste, '2026-12'), {
    adet: 6,
    acikAdet: 1,
    kurus: 240000 + 282000 + 1020000 + 240000,
    cariAdet: 4, // a, b, d, f (tamamlanmış cari işler)
    cariKurus: 240000 + 282000 + 240000,
    pesinAdet: 1,
    pesinKurus: 1020000,
    // cari müşteri dağılımı, tutara göre azalan; tutarsız iş adette sayılır
    musteriler: [
      { ad: 'ARABAM TEDARİK', adet: 3, kurus: 480000 },
      { ad: 'DENİZBANK', adet: 1, kurus: 282000 },
    ],
  }),
)
t(() =>
  assert.deepEqual(ayOzeti(liste, '2026-10'), {
    adet: 0, acikAdet: 0, kurus: 0, cariAdet: 0, cariKurus: 0, pesinAdet: 0, pesinKurus: 0, musteriler: [],
  }),
)
// müşteri adı boşsa "Belirtilmemiş" altında toplanır; ad büyük/küçük harf farkı tek satır
t(() =>
  assert.deepEqual(
    ayOzeti([k({ id: 'x', tarih: '2026-12-01', musteri_adi: '' }), k({ id: 'y', tarih: '2026-12-01', musteri_adi: 'arabam tedarik ' })], '2026-12').musteriler,
    [
      { ad: 'ARABAM TEDARİK', adet: 1, kurus: 240000 },
      { ad: 'Belirtilmemiş', adet: 1, kurus: 240000 },
    ],
  ),
)

// günlere göre: yeni gün önce; devam eden (AKTIF/BEKLENEN) işler gün gruplarına girmez
t(() => {
  const g = gunGruplari(liste.filter((x) => x.tarih.startsWith('2026-12')))
  assert.deepEqual(
    g.map((d) => [d.tarih, d.items.map((x) => x.id), d.adet, d.kurus]),
    [
      ['2026-12-07', ['a', 'b'], 2, 522000],
      ['2026-12-05', ['c'], 1, 1020000],
      ['2026-12-04', ['f'], 1, 0],
      ['2026-12-03', ['d'], 1, 240000],
    ],
  )
})

// sıradaki ödeme: ödenmemiş (açık/gecikmiş/onayda) EN ESKİ ay; hepsi ödendiyse null
const alacak = [
  { ay: '2026-12-01', adet: 53, tutar: 1, tahsil: 0, onayda: 0, kalan: 1, vade: '2027-01-17', durum: 'ACIK' as const },
  { ay: '2026-11-01', adet: 467, tutar: 1, tahsil: 0, onayda: 0, kalan: 1, vade: '2026-12-17', durum: 'ACIK' as const },
  { ay: '2026-10-01', adet: 10, tutar: 1, tahsil: 1, onayda: 0, kalan: 0, vade: '2026-11-17', durum: 'ODENDI' as const },
]
t(() => assert.equal(siradakiOdeme(alacak)?.ay, '2026-11-01'))
t(() => assert.equal(siradakiOdeme(alacak.slice(2)), null))
t(() => assert.equal(siradakiOdeme([]), null))

console.log(`test-galeri-ay: ${n} PASS`)
