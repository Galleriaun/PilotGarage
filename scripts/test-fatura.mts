// Node fixture: node --experimental-strip-types scripts/test-fatura.mts
// Kayıt fatura bilgisi + aylık KDV özeti (066) — istemci kuralları.
import assert from 'node:assert/strict'
import {
  KDV_ORANLARI,
  ayEtiketi,
  aylikKdvOzeti,
  faturaDogrula,
  FATURA_BASLANGIC,
  faturaKesilmemisler,
  giderBelgeAlanlari,
  kdvKurus,
  MUSTERI_TIPLERI,
  odenecekKdvOzeti,
} from '../src/features/kayit/fatura.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

// ── KDV: tutar KDV dâhil, satır bazında yuvarlanır (SQL round ile aynı) ──
t(() => assert.deepEqual([...KDV_ORANLARI], [0, 1, 10, 20]))
t(() => assert.equal(kdvKurus(120000, 20), 20000)) // 1.200 ₺ → 200 ₺
t(() => assert.equal(kdvKurus(110000, 10), 10000))
t(() => assert.equal(kdvKurus(10100, 1), 100))
t(() => assert.equal(kdvKurus(50000, 0), 0))
t(() => assert.equal(kdvKurus(100, 20), 17)) // 16,67 → 17 kuruş
t(() => assert.equal(kdvKurus(3, 20), 1)) // 0,5 → yukarı (SQL round: sıfırdan uzağa)
t(() => assert.equal(kdvKurus(99999999999, 20), 16666666667))

// ── form doğrulama ──
const bugun = '2026-12-01'
t(() => assert.deepEqual(
  faturaDogrula({ no: '  PG-2026-001 ', tarih: '2026-11-30', kesildi: true, oran: 20 }, bugun),
  { ok: true, alanlar: { fatura_no: 'PG-2026-001', fatura_tarihi: '2026-11-30', fatura_kesildi: true, kdv_orani: 20 } },
))
t(() => assert.deepEqual(
  faturaDogrula({ no: '', tarih: '', kesildi: false, oran: 10 }, bugun),
  { ok: true, alanlar: { fatura_no: null, fatura_tarihi: null, fatura_kesildi: false, kdv_orani: 10 } },
))
const hata = (x: ReturnType<typeof faturaDogrula>) => (x.ok ? null : x.hata)
t(() => assert.equal(hata(faturaDogrula({ no: '', tarih: '2026-11-30', kesildi: true, oran: 20 }, bugun)), 'Fatura kesildiyse fatura numarası girin.'))
t(() => assert.equal(hata(faturaDogrula({ no: 'A1', tarih: '', kesildi: true, oran: 20 }, bugun)), 'Fatura kesildiyse fatura tarihi girin.'))
t(() => assert.equal(hata(faturaDogrula({ no: 'A1', tarih: '2026-12-02', kesildi: true, oran: 20 }, bugun)), 'Fatura tarihi bugünden ileri olamaz.'))
t(() => assert.equal(hata(faturaDogrula({ no: 'A1', tarih: '2026-02-30', kesildi: true, oran: 20 }, bugun)), 'Geçersiz fatura tarihi.'))
t(() => assert.equal(hata(faturaDogrula({ no: 'x'.repeat(41), tarih: '', kesildi: false, oran: 20 }, bugun)), 'Fatura numarası en fazla 40 karakter olabilir.'))
t(() => assert.equal(hata(faturaDogrula({ no: '', tarih: '', kesildi: false, oran: 18 as never }, bugun)), 'Geçersiz KDV oranı.'))

// ── faturası kesilmemişler: yalnızca TAMAMLANDI + kesilmemiş; kolon yoksa (migration öncesi) liste boş ──
type K = { id: string; durum: string; fatura_kesildi?: boolean; tarih: string; created_at: string }
const kayitlar: K[] = [
  { id: '1', durum: 'TAMAMLANDI', fatura_kesildi: false, tarih: '2026-11-01', created_at: '2026-11-01T10:00:00Z' },
  { id: '2', durum: 'TAMAMLANDI', fatura_kesildi: true, tarih: '2026-11-02', created_at: '2026-11-02T10:00:00Z' },
  { id: '3', durum: 'AKTIF', fatura_kesildi: false, tarih: '2026-11-03', created_at: '2026-11-03T10:00:00Z' },
  { id: '4', durum: 'TAMAMLANDI', fatura_kesildi: false, tarih: '2026-11-05', created_at: '2026-11-05T10:00:00Z' },
  { id: '5', durum: 'TAMAMLANDI', tarih: '2026-11-06', created_at: '2026-11-06T10:00:00Z' },
]
t(() => assert.deepEqual(faturaKesilmemisler(kayitlar).map((k) => k.id), ['1', '4'])) // en eski önce (en uzun bekleyen)

// ── fatura başlangıcı (owner 2026-12-10): 05.10.2026 dâhil sonrası faturalanır, öncesi "kesilmemiş" sayılmaz ──
t(() => assert.equal(FATURA_BASLANGIC, '2026-10-05'))
t(() => assert.deepEqual(faturaKesilmemisler([
  { id: 'a', durum: 'TAMAMLANDI', fatura_kesildi: false, tarih: '2026-10-04', created_at: '2026-10-04T10:00:00Z' },
  { id: 'b', durum: 'TAMAMLANDI', fatura_kesildi: false, tarih: '2026-10-05', created_at: '2026-10-05T10:00:00Z' },
  { id: 'c', durum: 'TAMAMLANDI', fatura_kesildi: false, tarih: '2026-09-30', created_at: '2026-09-30T10:00:00Z' },
]).map((k) => k.id), ['b']))

// ── aylık özet: v_kdv_aylik satırları → ay grupları (yeni ay önce), kuruş toplamları ──
const ozet = aylikKdvOzeti([
  { ay: '2026-10-01', kdv_orani: 20, fatura_adet: 2, brut: '2400.00', kdv: '400.00', matrah: '2000.00' },
  { ay: '2026-11-01', kdv_orani: 20, fatura_adet: 1, brut: '1200.00', kdv: '200.00', matrah: '1000.00' },
  { ay: '2026-11-01', kdv_orani: 10, fatura_adet: 3, brut: 1100, kdv: 100, matrah: 1000 },
])
t(() => assert.deepEqual(ozet.map((a) => a.ay), ['2026-11-01', '2026-10-01']))
t(() => assert.deepEqual(ozet[0].oranlar.map((o) => o.kdv_orani), [20, 10]))
t(() => assert.deepEqual(ozet[0].toplam, { adet: 4, brut: 230000, kdv: 30000, matrah: 200000 }))
t(() => assert.deepEqual(ozet[1].toplam, { adet: 2, brut: 240000, kdv: 40000, matrah: 200000 }))
t(() => assert.deepEqual(aylikKdvOzeti([]), []))
t(() => assert.equal(ayEtiketi('2026-01-01'), 'Ocak 2026'))
t(() => assert.equal(ayEtiketi('2026-08-01'), 'Ağustos 2026'))

// ── gider belgesi (067): belge yoksa hepsi null; KDV yalnızca faturada; no fiş/faturada ──
t(() => assert.deepEqual(giderBelgeAlanlari({ belge: null, no: 'X', oran: 20 }),
  { ok: true, alanlar: { belge_turu: null, belge_no: null, kdv_orani: null } }))
t(() => assert.deepEqual(giderBelgeAlanlari({ belge: 'FATURA', no: '  A-1 ', oran: 10 }),
  { ok: true, alanlar: { belge_turu: 'FATURA', belge_no: 'A-1', kdv_orani: 10 } }))
t(() => assert.deepEqual(giderBelgeAlanlari({ belge: 'FIS', no: '77', oran: 20 }),
  { ok: true, alanlar: { belge_turu: 'FIS', belge_no: '77', kdv_orani: null } }))
t(() => assert.deepEqual(giderBelgeAlanlari({ belge: 'BELGESIZ', no: '77', oran: 20 }),
  { ok: true, alanlar: { belge_turu: 'BELGESIZ', belge_no: null, kdv_orani: null } }))
t(() => assert.deepEqual(giderBelgeAlanlari({ belge: 'FATURA', no: '', oran: 20 }),
  { ok: true, alanlar: { belge_turu: 'FATURA', belge_no: null, kdv_orani: 20 } }))
t(() => assert.deepEqual(giderBelgeAlanlari({ belge: 'FATURA', no: 'x'.repeat(41), oran: 20 }),
  { ok: false, hata: 'Belge numarası en fazla 40 karakter olabilir.' }))

// ── müşteri tipleri (067) ──
t(() => assert.deepEqual(MUSTERI_TIPLERI.map((m) => m.value), ['BIREYSEL', 'ARABAM', 'KURUMSAL', 'GALERI', 'SIGORTA']))

// ── ödenecek KDV (067 v_kdv_ozet_aylik): kuruş, yeni ay önce, eksi = devreden ──
const okdv = odenecekKdvOzeti([
  { ay: '2026-10-01', hesaplanan_kdv: '400.00', indirilecek_kdv: '500.00', odenecek_kdv: '-100.00', satis_fatura_adet: 2, alis_fatura_adet: 3 },
  { ay: '2026-11-01', hesaplanan_kdv: 200, indirilecek_kdv: 50.5, odenecek_kdv: 149.5, satis_fatura_adet: 1, alis_fatura_adet: 1 },
])
t(() => assert.deepEqual(okdv.map((r) => [r.ay, r.hesaplanan, r.indirilecek, r.odenecek]), [
  ['2026-11-01', 20000, 5050, 14950],
  ['2026-10-01', 40000, 50000, -10000],
]))

console.log(`fatura: ALL TESTS PASSED (${n})`)
