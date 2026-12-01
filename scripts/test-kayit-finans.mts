// Node fixture: node --experimental-strip-types scripts/test-kayit-finans.mts
// buildFinansAlanlari (034) + Cari (Vadeli) (068): vadeli kayıtta ödeme yöntemi
// ve komisyon YOK (tahsilatta seçilir), cari zorunlu; vadeli değilse eski davranış.
import assert from 'node:assert/strict'
import { buildFinansAlanlari } from '../src/features/kayit/finans.ts'
import { vadeliDurumLabel, vadeliTahsilEdildi } from '../src/features/kayit/fatura.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }
const base = { paketId: 'p1', tutar: '', odemeYontemi: null, komisyon: '', cariIsletmeId: null } as const

// eski davranış aynen (vadeli değil)
t(() => assert.deepEqual(buildFinansAlanlari({ ...base }), { error: 'Ödeme yöntemi seçin.' }))
t(() => assert.deepEqual(
  buildFinansAlanlari({ ...base, tutar: '1.250,50', odemeYontemi: 'KREDI_KARTI', komisyon: '30' }),
  { finans: { tutar: '1250.50', odeme_yontemi: 'KREDI_KARTI', komisyon: '30.00', cari_isletme_id: null } },
))
t(() => assert.deepEqual(
  buildFinansAlanlari({ ...base, odemeYontemi: 'NAKIT', komisyon: '30' }),
  { finans: { tutar: null, odeme_yontemi: 'NAKIT', komisyon: null, cari_isletme_id: null } },
))
// cariIsletmeId verilmezse (eski çağıranlar) de çalışır
t(() => assert.deepEqual(
  buildFinansAlanlari({ paketId: null, tutar: '', odemeYontemi: null, komisyon: '' }),
  { finans: { tutar: null, odeme_yontemi: null, komisyon: null, cari_isletme_id: null } },
))

// vadeli: yöntem/komisyon atılır, yöntem zorunluluğu yok
t(() => assert.deepEqual(
  buildFinansAlanlari({ ...base, tutar: '900', odemeYontemi: 'KREDI_KARTI', komisyon: '10', cariIsletmeId: 'c1' }),
  { finans: { tutar: '900.00', odeme_yontemi: null, komisyon: null, cari_isletme_id: 'c1' } },
))
t(() => assert.deepEqual(
  buildFinansAlanlari({ ...base, cariIsletmeId: 'c1' }),
  { finans: { tutar: null, odeme_yontemi: null, komisyon: null, cari_isletme_id: 'c1' } },
))
// vadeli seçilip cari seçilmediyse ('' = seçilmedi) hata
t(() => assert.deepEqual(buildFinansAlanlari({ ...base, cariIsletmeId: '' }), { error: 'Cari hesap seçin.' }))
// tutar doğrulaması vadelide de geçerli
t(() => assert.deepEqual(buildFinansAlanlari({ ...base, tutar: 'abc', cariIsletmeId: 'c1' }), { error: 'Geçerli bir tutar girin.' }))

// ── vadeli durum etiketi + "kasaya girdi mi" (Onaylanmamış süzgeci ile aynı kural) ──
const k = (durum: string, borc?: string[]) => ({
  durum, cari_isletme_id: 'c1', vadeli_borc: borc?.map((kasa_durumu) => ({ kasa_durumu })),
}) as never
t(() => assert.equal(vadeliDurumLabel(k('AKTIF', [])), 'Tamamlanınca cariye borç yazılır'))
t(() => assert.equal(vadeliDurumLabel(k('TAMAMLANDI', ['YOK'])), 'Tahsil edilmedi'))
t(() => assert.equal(vadeliDurumLabel(k('TAMAMLANDI', ['BEKLIYOR'])), 'Tahsilat onay bekliyor'))
t(() => assert.equal(vadeliDurumLabel(k('TAMAMLANDI', ['YANSIDI'])), 'Tahsil edildi'))
t(() => assert.equal(vadeliDurumLabel(k('TAMAMLANDI', [])), 'Borç yazılmadı (tutar yok)'))
t(() => assert.equal(vadeliTahsilEdildi(k('TAMAMLANDI', ['YANSIDI'])), true))
t(() => assert.equal(vadeliTahsilEdildi(k('TAMAMLANDI', ['BEKLIYOR'])), false))
t(() => assert.equal(vadeliTahsilEdildi(k('TAMAMLANDI')), false)) // embed yoksa (personel) kasaya girmiş sayılmaz

console.log(`kayit-finans: ALL TESTS PASSED (${n})`)
