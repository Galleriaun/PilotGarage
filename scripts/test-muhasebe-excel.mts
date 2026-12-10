// Node fixture: node --experimental-strip-types scripts/test-muhasebe-excel.mts
// Fatura & KDV → Muhasebe Excel'i: seçilen ayın satış faturaları (kayıt),
// alış belgeleri (onaylı gider), faturası kesilmemiş işler ve KDV özeti.
// KDV satır bazında yuvarlanır: toplamlar v_kdv_aylik (066) ve
// v_kdv_ozet_aylik (067) ile kuruşu kuruşuna aynı olmalı.
import assert from 'node:assert/strict'
import {
  alisSatirlari,
  ayAraligi,
  ayKaydir,
  kesilmemisSatirlari,
  muhasebeDosyaAdi,
  muhasebeVerisi,
  oncekiAy,
  satisSatirlari,
} from '../src/features/yonetim/muhasebeExcel.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

// ── ay yardımcıları ──
t(() => assert.deepEqual(ayAraligi('2026-11'), { baslangic: '2026-11-01', bitis: '2026-11-30' }))
t(() => assert.deepEqual(ayAraligi('2028-02'), { baslangic: '2028-02-01', bitis: '2028-02-29' }))
t(() => assert.equal(ayAraligi('2026-13'), null))
t(() => assert.equal(ayAraligi('26-11'), null))
t(() => assert.equal(ayKaydir('2026-01', -1), '2025-12'))
t(() => assert.equal(ayKaydir('2026-12', 1), '2027-01'))
t(() => assert.equal(oncekiAy('2026-12-10'), '2026-11'))
t(() => assert.equal(oncekiAy('2026-01-31'), '2025-12'))

// ── satış: kesilmiş faturalar, fatura TARİHİNİN ayına göre ──
const paket = { id: 'p1', name: 'Tam Ekspertiz', price: '2500.00' }
const kayit = (o: Record<string, unknown>) => ({
  id: 'k', plaka: '35 ABC 01', musteri_adi: 'Ali Veli', tarih: '2026-11-03', created_at: '2026-11-03T08:00:00Z',
  durum: 'TAMAMLANDI', tutar: null, paket, fatura_kesildi: true, fatura_no: 'PG2026000001',
  fatura_tarihi: '2026-11-04', kdv_orani: 20, musteri_tipi: 'BIREYSEL', cari: null, toplu_fatura_id: null, ...o,
})
const kayitlar = [
  kayit({ id: 'a', fatura_no: 'PG2026000002', fatura_tarihi: '2026-11-20', tutar: '1800.00', plaka: '35 B 2' }),
  kayit({ id: 'b' }), // paket fiyatı 2500 → KDV 416,67
  kayit({ id: 'c', fatura_tarihi: '2026-12-01', fatura_no: 'PG2026000003' }), // aralık: girmez
  kayit({ id: 'd', fatura_kesildi: false, fatura_no: null, fatura_tarihi: null, tarih: '2026-11-25' }), // kesilmemiş
  kayit({ id: 'e', tutar: null, paket: null, fatura_no: 'PG2026000004' }), // tutarsız: view'e girmez
  kayit({ id: 'f', kdv_orani: 0, tutar: '999.99', fatura_no: 'PG2026000005', fatura_tarihi: '2026-11-30' }),
  kayit({ id: 'g', fatura_kesildi: false, fatura_no: null, fatura_tarihi: null, tarih: '2026-10-20' }), // önceki ayın işi
  kayit({ id: 'h', fatura_kesildi: false, fatura_no: null, fatura_tarihi: null, tarih: '2026-11-10', durum: 'AKTIF' }),
  kayit({ id: 'i', fatura_kesildi: false, fatura_no: null, fatura_tarihi: null, tarih: '2026-11-12', tutar: null, paket: null }),
  kayit({ id: 'j', fatura_no: 'ARB-48', cari: { id: 'c1', name: 'Arabam.com' }, toplu_fatura_id: 't1', tutar: '1500.00', musteri_tipi: 'ARABAM' }),
]
const satis = satisSatirlari(kayitlar, '2026-11')
t(() => assert.deepEqual(satis.map((s) => s.kayitId), ['j', 'b', 'a', 'f'])) // fatura tarihi, sonra no
t(() => assert.deepEqual(
  { brut: satis[1].brut, kdv: satis[1].kdv, matrah: satis[1].matrah, oran: satis[1].kdvOrani, paket: satis[1].paket },
  { brut: 250000, kdv: 41667, matrah: 208333, oran: 20, paket: 'Tam Ekspertiz' },
))
t(() => assert.equal(satis[0].cari, 'Arabam.com'))
t(() => assert.equal(satis[0].musteriTipi, 'Arabam.com'))
t(() => assert.equal(satis[0].toplu, true))
t(() => assert.equal(satis[1].toplu, false))
t(() => assert.equal(satis[1].cari, ''))
t(() => assert.deepEqual([satis[3].kdv, satis[3].matrah], [0, 99999])) // %0
t(() => assert.equal(satis[2].brut, 180000))
// yarım kuruş yukarı yuvarlanır (SQL round ile aynı): 1000,05 × 20/120 = 166,675 → 166,68
t(() => assert.equal(satisSatirlari([kayit({ tutar: '1000.05' })], '2026-11')[0]?.kdv, 16668))
// kesildi ama tarih yok (bozuk/eski veri) → hiçbir aya yazılmaz, çökmez
t(() => assert.deepEqual(satisSatirlari([kayit({ fatura_tarihi: null })], '2026-11'), []))
// 066 çalışmadan önce alanlar yok → boş
t(() => assert.deepEqual(satisSatirlari([{ ...kayit({}), fatura_kesildi: undefined }], '2026-11'), []))

// ── alış: onaylı gider, belgeli; KDV yalnızca faturada ──
const gider = (o: Record<string, unknown>) => ({
  id: 'x', tur: 'GIDER', durum: 'ONAYLANDI', kaynak: 'MANUEL', kurus: 120000, islem_tarihi: '2026-11-05',
  created_at: '2026-11-05T09:00:00Z', baslik: 'Kırtasiye', kategori: { label: 'Ofis' }, odeme_yontemi: 'NAKIT',
  belge_turu: 'FATURA', belge_no: 'ABC123', kdv_orani: 20, komisyon_of: null, ...o,
})
const islemler = [
  gider({ id: 'g1' }), // KDV 200,00
  gider({ id: 'g2', belge_turu: 'FIS', belge_no: 'F-9', kdv_orani: null, kurus: 35050, islem_tarihi: '2026-11-02' }),
  gider({ id: 'g3', belge_turu: 'FATURA', kdv_orani: 10, kurus: 55555, islem_tarihi: '2026-11-30', belge_no: null }),
  gider({ id: 'g4', belge_turu: null, belge_no: null, kdv_orani: null }), // belge girilmemiş
  gider({ id: 'g5', belge_turu: 'BELGESIZ', belge_no: null, kdv_orani: null }),
  gider({ id: 'g6', durum: 'BEKLIYOR' }), // onaysız
  gider({ id: 'g7', islem_tarihi: '2026-12-01' }), // başka ay
  gider({ id: 'g8', kaynak: 'TRANSFER' }),
  gider({ id: 'g9', kaynak: 'CEPTEN' }),
  gider({ id: 'g10', tur: 'GELIR' }),
  gider({ id: 'g11', kaynak: 'PERSONEL', belge_turu: null, kdv_orani: null }), // maaş: belge beklenmez
  gider({ id: 'g12', komisyon_of: 'g1', belge_turu: null, kdv_orani: null }), // KK komisyonu: belge beklenmez
]
const alis = alisSatirlari(islemler, '2026-11')
t(() => assert.deepEqual(alis.map((a) => a.islemId), ['g2', 'g1', 'g3']))
t(() => assert.deepEqual([alis[1].kdv, alis[1].matrah, alis[1].kdvOrani], [20000, 100000, 20]))
t(() => assert.deepEqual([alis[0].kdv, alis[0].matrah, alis[0].kdvOrani, alis[0].belgeTuru], [0, 35050, null, 'Fiş']))
t(() => assert.deepEqual([alis[2].kdv, alis[2].belgeNo], [5050, ''])) // 555,55 × 10/110 = 50,5045 → 50,50
t(() => assert.equal(alis[1].kategori, 'Ofis'))
t(() => assert.equal(alis[1].yontem, 'Nakit'))

// ── kesilmemiş: o ayın tamamlanmış, faturasız işleri ──
const kes = kesilmemisSatirlari(kayitlar, '2026-11')
t(() => assert.deepEqual(kes.map((k) => k.kayitId), ['i', 'd']))
t(() => assert.deepEqual([kes[0].brut, kes[1].brut], [null, 250000]))
// fatura başlangıcından (05.10.2026) önceki işler hiç sayılmaz
t(() => assert.deepEqual(kesilmemisSatirlari([kayit({ id: 'z', fatura_kesildi: false, tarih: '2026-10-04' })], '2026-10'), []))

// ── özet ──
const v = muhasebeVerisi(kayitlar, islemler, '2026-11')
t(() => assert.deepEqual([v.satis, v.alis, v.kesilmemis], [satis, alis, kes]))
const o = v.ozet
t(() => assert.deepEqual(o.satis, { adet: 4, brut: 250000 + 150000 + 180000 + 99999, kdv: 41667 + 25000 + 30000 + 0, matrah: 208333 + 125000 + 150000 + 99999 }))
t(() => assert.deepEqual(o.satisOranlar.map((r) => [r.oran, r.adet, r.kdv]), [[20, 3, 96667], [0, 1, 0]]))
t(() => assert.deepEqual(o.alis, { faturaAdet: 2, fisAdet: 1, brut: 120000 + 35050 + 55555, indirilecekKdv: 25050 }))
t(() => assert.equal(o.odenecekKdv, 96667 - 25050))
t(() => assert.deepEqual(o.kesilmemis, { adet: 2, brut: 250000, tutarsiz: 1 }))
t(() => assert.equal(o.belgesizGiderAdet, 2)) // g4 (girilmemiş) + g5 (belgesiz); maaş ve komisyon sayılmaz
// tutarsız kesilmiş fatura (e) view'e girmez — özette ayrıca söylenir
t(() => assert.equal(o.tutarsizFaturaAdet, 1))

// ── dosya adı ──
t(() => assert.equal(muhasebeDosyaAdi('PilotGarage Bornova', '2026-11'), 'Muhasebe_PilotGarage-Bornova_2026-11.xlsx'))
t(() => assert.equal(muhasebeDosyaAdi('Arabam.com Şube', '2026-11'), 'Muhasebe_Arabam-com-Sube_2026-11.xlsx'))

console.log(`muhasebe-excel: ALL TESTS PASSED (${n})`)
