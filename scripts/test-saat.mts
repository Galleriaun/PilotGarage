// Node fixture: node --experimental-strip-types scripts/test-saat.mts
// Kayıt saat dilimleri: dükkân 07:00'de açılıyor (owner 2026-12-10), eski kayıtlar 21:00'e kadar seçilebilir kalsın.
import assert from 'node:assert/strict'
import { KAPANIS_SAAT_OPTIONS, SAAT_OPTIONS } from '../src/features/kayit/saatler.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }
t(() => assert.equal(SAAT_OPTIONS[0], '07:00'))
t(() => assert.equal(SAAT_OPTIONS[1], '07:30'))
t(() => assert.equal(SAAT_OPTIONS.at(-1), '21:00'))
t(() => assert.equal(SAAT_OPTIONS.length, 29))
t(() => assert.ok(SAAT_OPTIONS.includes('08:00') && SAAT_OPTIONS.includes('18:00')))
// mesai kapanışı değişmez (060)
t(() => assert.equal(KAPANIS_SAAT_OPTIONS[0], '06:00'))
t(() => assert.equal(KAPANIS_SAAT_OPTIONS.at(-1), '23:00'))
console.log(`test-saat: ${n} passed`)
