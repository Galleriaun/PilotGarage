// Node fixture: node --experimental-strip-types scripts/test-plaka.mts
// Plaka: tek biçim (boşluksuz büyük harf), TR plaka kuralı, benzer plaka
// uyarısı (çift kayıt ve 1 harflik yazım hatası: 35FU507 / 35AFU507).
import assert from 'node:assert/strict'
import { benzerPlakalar, plakaBicimle, plakaGecerli, plakaNormalize } from '../src/features/kayit/plaka.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

t(() => assert.equal(plakaNormalize(' 35 abc 123 '), '35ABC123'))
t(() => assert.equal(plakaNormalize('35-ab-1234'), '35AB1234'))
t(() => assert.equal(plakaNormalize('35 ıi 99'), '35II99'))
// TR kuralı
for (const ok of ['35ABC123', '35AB1234', '35A1234', '06AB123', '81ABC12', '01A1234', '35ABC12'])
  t(() => assert.equal(plakaGecerli(ok), true, ok))
for (const bad of ['', '35', '00ABC123', '82ABC123', '35ABCD12', '35A12', '35ABC1234', 'ABC123', '35AB12', '3ABC123', '35ÇAB123'])
  t(() => assert.equal(plakaGecerli(bad), false, bad))
// biçimleme
t(() => assert.equal(plakaBicimle('35ABC123'), '35 ABC 123'))
t(() => assert.equal(plakaBicimle('35a1234'), '35 A 1234'))
t(() => assert.equal(plakaBicimle('YABANCI1'), 'YABANCI1'))

// benzer plakalar (±30 gün)
const rows = [
  { id: '1', plaka: '35 FU 507', tarih: '2026-12-01' },
  { id: '2', plaka: '35AFU507', tarih: '2026-12-02' },
  { id: '3', plaka: '35CKG160', tarih: '2026-12-03' },
  { id: '4', plaka: '35FU507', tarih: '2026-09-01' }, // 30 günden eski
  { id: '5', plaka: '34XYZ999', tarih: '2026-12-03' },
]
t(() => {
  const b = benzerPlakalar('35FU507', '2026-12-05', rows)
  assert.deepEqual(b.map((r) => [r.id, r.ayni]), [['1', true], ['2', false]])
})
// düzenlerken kaydın kendisi sayılmaz
t(() => assert.deepEqual(benzerPlakalar('35FU507', '2026-12-05', rows, '1').map((r) => r.id), ['2']))
// kısa/boş giriş uyarı üretmez
t(() => assert.deepEqual(benzerPlakalar('35', '2026-12-05', rows), []))
// iki harf farkı benzer değil
t(() => assert.deepEqual(benzerPlakalar('35CKG999', '2026-12-05', rows), []))
t(() => assert.deepEqual(benzerPlakalar('35CKG169', '2026-12-05', rows).map((r) => r.id), ['3']))

console.log(`test-plaka: ${n} OK`)
