// Node fixture: node --experimental-strip-types scripts/test-cari-arac.mts
// Cari hareketindeki aracın marka/modeli (077): elle girilen borçta hareketin
// kendi alanı, kayıttan doğan borçta kaydın güncel bilgisi gösterilir.
import assert from 'node:assert/strict'
import { aracAdi, aracDuzenlenebilir } from '../src/features/yonetim/cariArac.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }
const h = (o: object = {}) => ({ tur: 'GELIR', tekrar_kural_id: null, ...o })

t(() => assert.equal(aracAdi(h({ marka: 'Honda', model: 'Civic' })), 'Honda Civic'))
t(() => assert.equal(aracAdi(h({ marka: ' Honda ', model: null })), 'Honda'))
t(() => assert.equal(aracAdi(h({ marka: null, model: 'Civic' })), 'Civic'))
t(() => assert.equal(aracAdi(h()), '')) // 077 öncesi satır: alan yok
// kayıttan doğan borç: kaydın bilgisi geçerli
t(() => assert.equal(aracAdi(h({ kayit_id: 'k', kayit: { marka: 'Fiat', model: 'Egea' } })), 'Fiat Egea'))
t(() => assert.equal(aracAdi(h({ kayit_id: 'k', kayit: null })), ''))
// düzenleme: yalnızca elle girilen, tekrarsız borç
t(() => assert.equal(aracDuzenlenebilir(h({ kayit_id: null })), true))
t(() => assert.equal(aracDuzenlenebilir(h({ kayit_id: 'k' })), false))
t(() => assert.equal(aracDuzenlenebilir(h({ tur: 'GIDER' })), false))
t(() => assert.equal(aracDuzenlenebilir(h({ tekrar_kural_id: 'r' })), false))

console.log(`test-cari-arac: ${n} OK`)
