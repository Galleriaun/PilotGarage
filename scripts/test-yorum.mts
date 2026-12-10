// Node fixture: node --experimental-strip-types scripts/test-yorum.mts
// "Yorum iste": iş bitince müşteriye WhatsApp'tan teşekkür + Google yorum linki.
import assert from 'node:assert/strict'
import { GOOGLE_YORUM_URL, yorumIstenebilir, yorumMesaji, yorumWhatsappLinki } from '../src/features/kayit/yorum.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }
const base = { durum: 'TAMAMLANDI', musteri_tel: '5321234567', musteri_tipi: 'BIREYSEL', musteri_adi: 'ahmet yılmaz', plaka: '35ABC123' }

t(() => assert.match(GOOGLE_YORUM_URL, /^https:\/\/search\.google\.com\/local\/writereview\?placeid=ChIJ/))
// yalnızca PilotGarage (SERVIS), tamamlanmış, telefonu tam, Arabam.com olmayan iş
t(() => assert.equal(yorumIstenebilir(base, 'SERVIS'), true))
t(() => assert.equal(yorumIstenebilir(base, 'GALERI'), false))
t(() => assert.equal(yorumIstenebilir({ ...base, durum: 'AKTIF' }, 'SERVIS'), false))
t(() => assert.equal(yorumIstenebilir({ ...base, musteri_tel: '532123' }, 'SERVIS'), false))
t(() => assert.equal(yorumIstenebilir({ ...base, musteri_tel: '' }, 'SERVIS'), false))
t(() => assert.equal(yorumIstenebilir({ ...base, musteri_tipi: 'ARABAM' }, 'SERVIS'), false))
t(() => assert.equal(yorumIstenebilir({ ...base, musteri_tipi: null }, 'SERVIS'), true))
// mesaj: ilk ad, büyük harfli plaka, link
t(() => {
  const m = yorumMesaji(base)
  assert.match(m, /^Merhaba Ahmet,/)
  assert.ok(m.includes('35 ABC 123'))
  assert.ok(m.includes(GOOGLE_YORUM_URL))
})
t(() => assert.match(yorumMesaji({ ...base, musteri_adi: '' }), /^Merhaba,/))
t(() => assert.match(yorumMesaji({ ...base, musteri_adi: 'İSMAİL KAYA' }), /^Merhaba İsmail,/))
// wa.me linki: 90 + numara, mesaj encode edilmiş
t(() => {
  const l = yorumWhatsappLinki('5321234567', 'a b&c')
  assert.equal(l, 'https://wa.me/905321234567?text=a%20b%26c')
})

console.log(`test-yorum: ${n} OK`)
