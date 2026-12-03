// Node fixture: node --experimental-strip-types scripts/test-web-randevu.mts
// Web randevuları (071): filtre, sıralama, bekleyen sayısı, kaynak etiketi,
// tercih metni, telefon biçimi.
import assert from 'node:assert/strict'
import {
  bekleyenSayisi,
  kaynakEtiketi,
  randevuFiltrele,
  telefonGoster,
  tercihMetni,
  type WebRandevuOzet,
} from '../src/features/randevu/randevu.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

const r = (id: string, durum: WebRandevuOzet['durum'], created_at: string, tercih_tarih: string | null = null, tercih_saat: string | null = null): WebRandevuOzet =>
  ({ id, durum, created_at, tercih_tarih, tercih_saat })

const list = [
  r('a', 'YENI', '2026-12-03T08:00:00Z', '2026-12-05', '10:00'),
  r('b', 'ARANDI', '2026-12-03T09:00:00Z', '2026-12-04', '09:30'),
  r('c', 'GELDI', '2026-12-02T09:00:00Z'),
  r('d', 'IPTAL', '2026-12-01T09:00:00Z'),
  r('e', 'YENI', '2026-12-03T10:00:00Z'),
]

// AÇIK = YENI + ARANDI; tercih tarihi olanlar önce (yakın tarih önce), sonra en yeni
t(() => assert.deepEqual(randevuFiltrele(list, 'ACIK').map((x) => x.id), ['b', 'a', 'e']))
t(() => assert.deepEqual(randevuFiltrele(list, 'GELDI').map((x) => x.id), ['c']))
t(() => assert.deepEqual(randevuFiltrele(list, 'IPTAL').map((x) => x.id), ['d']))
// TÜMÜ en yeni başvuru önce
t(() => assert.deepEqual(randevuFiltrele(list, 'TUMU').map((x) => x.id), ['e', 'b', 'a', 'c', 'd']))
// girdi dizisi değişmez
t(() => assert.equal(list[0].id, 'a'))

t(() => assert.equal(bekleyenSayisi(list), 2)) // yalnızca YENI
t(() => assert.equal(bekleyenSayisi([]), 0))

t(() => assert.equal(kaynakEtiketi({ gclid: 'x' }), 'Google Ads'))
t(() => assert.equal(kaynakEtiketi({ gbraid: 'x', utm_source: 'google' }), 'Google Ads'))
t(() => assert.equal(kaynakEtiketi({ utm_source: 'instagram' }), 'instagram'))
t(() => assert.equal(kaynakEtiketi({}), null))
t(() => assert.equal(kaynakEtiketi(null), null))

t(() => assert.equal(tercihMetni('2026-12-05', '10:00'), '5 Aralık Cumartesi, 10:00'))
t(() => assert.equal(tercihMetni('2026-12-05', null), '5 Aralık Cumartesi'))
t(() => assert.equal(tercihMetni(null, null), 'Tarih belirtilmedi'))

t(() => assert.equal(telefonGoster('5421166436'), '0542 116 64 36'))
t(() => assert.equal(telefonGoster('123'), '123'))

console.log(`test-web-randevu: ${n} kontrol geçti`)
