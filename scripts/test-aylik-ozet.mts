// Node fixture: node --experimental-strip-types scripts/test-aylik-ozet.mts
// Fatura & KDV → Aylık Özet: işletme (şube) başına ay ay araç sayısı, ciro,
// gider, net kâr, ödenecek KDV ve KDV sonrası net. Para kuruş, float yok.
// Ciro/gider: ONAYLI işlemler, TRANSFER (kovalar arası) ve CEPTEN (giderin
// telafisi / borç iadesi — gerçek gelir/gider değil) HARİÇ.
import assert from 'node:assert/strict'
import { aylikOzet } from '../src/features/finans/aylikOzet.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

const islemler = [
  { tur: 'GELIR', kurus: 120000, kaynak: 'KAYIT', islem_tarihi: '2026-11-03' },
  { tur: 'GELIR', kurus: 50000, kaynak: 'CARI_HESAP', islem_tarihi: '2026-11-20' },
  { tur: 'GIDER', kurus: 30000, kaynak: 'MANUEL', islem_tarihi: '2026-11-05' },
  { tur: 'GIDER', kurus: 10000, kaynak: 'PERSONEL', islem_tarihi: '2026-11-28' },
  // hariç tutulanlar
  { tur: 'GIDER', kurus: 99900, kaynak: 'TRANSFER', islem_tarihi: '2026-11-10' },
  { tur: 'GELIR', kurus: 99900, kaynak: 'TRANSFER', islem_tarihi: '2026-11-10' },
  { tur: 'GELIR', kurus: 30000, kaynak: 'CEPTEN', islem_tarihi: '2026-11-06' },
  { tur: 'GIDER', kurus: 30000, kaynak: 'CEPTEN', islem_tarihi: '2026-11-25' },
  // ekim
  { tur: 'GELIR', kurus: 40000, kaynak: 'MANUEL', islem_tarihi: '2026-10-31' },
] as const
const kayitlar = [
  { durum: 'TAMAMLANDI', tarih: '2026-11-03' },
  { durum: 'TAMAMLANDI', tarih: '2026-11-30' },
  { durum: 'AKTIF', tarih: '2026-11-15' }, // sayılmaz
  { durum: 'TAMAMLANDI', tarih: '2026-09-02' }, // işlemsiz ay da listelenir
]
const odenecek = [
  { ay: '2026-11-01', odenecek: 15000 },
  { ay: '2026-08-01', odenecek: -2000 }, // devreden: KDV sonrası neti ARTIRMAZ
]

const r = aylikOzet([...islemler], kayitlar, odenecek)
t(() => assert.deepEqual(r.map((a) => a.ay), ['2026-11-01', '2026-10-01', '2026-09-01', '2026-08-01']))
t(() => assert.deepEqual(r[0], {
  ay: '2026-11-01', aracSayisi: 2, ciro: 170000, gider: 40000, net: 130000,
  odenecekKdv: 15000, kdvSonrasiNet: 115000, aracBasiCiro: 85000, aracBasiGider: 20000,
}))
t(() => assert.deepEqual(r[1], {
  ay: '2026-10-01', aracSayisi: 0, ciro: 40000, gider: 0, net: 40000,
  odenecekKdv: 0, kdvSonrasiNet: 40000, aracBasiCiro: null, aracBasiGider: null,
}))
t(() => assert.deepEqual(r[2], {
  ay: '2026-09-01', aracSayisi: 1, ciro: 0, gider: 0, net: 0, odenecekKdv: 0, kdvSonrasiNet: 0,
  aracBasiCiro: 0, aracBasiGider: 0,
}))
// devreden KDV (eksi) ödenecek değildir: 0 sayılır, net azalmaz/artmaz
t(() => assert.deepEqual(r[3], {
  ay: '2026-08-01', aracSayisi: 0, ciro: 0, gider: 0, net: 0, odenecekKdv: -2000, kdvSonrasiNet: 0,
  aracBasiCiro: null, aracBasiGider: null,
}))
t(() => assert.deepEqual(aylikOzet([], [], []), []))
// araç başı (plan): kuruşa yuvarlanır, float kalmaz — 100,00 TL / 3 araç = 33,33 TL
t(() => {
  const x = aylikOzet([{ tur: 'GELIR', kurus: 10000, kaynak: 'KAYIT', islem_tarihi: '2026-12-01' }],
    [1, 2, 3].map(() => ({ durum: 'TAMAMLANDI', tarih: '2026-12-02' })), [])
  assert.equal(x[0].aracBasiCiro, 3333)
})
console.log(`aylik-ozet: ALL TESTS PASSED (${n})`)
