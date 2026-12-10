// Node fixture: node --experimental-strip-types scripts/test-cari-tarife.mts
// Cari iş başı ücreti (072): Borusan 2.100, Has / Galeri Fatih 4.000 TL gibi.
// Ödeme düzeni formunda girilir, Yeni Kayıt'ta cari seçilince tutara gelir.
import assert from 'node:assert/strict'
import { tarifeGirdisi, tarifeTutarInput } from '../src/features/yonetim/cariTarife.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

t(() => assert.deepEqual(tarifeGirdisi(''), { ok: true, numeric: null }))
t(() => assert.deepEqual(tarifeGirdisi('  '), { ok: true, numeric: null }))
t(() => assert.deepEqual(tarifeGirdisi('2100'), { ok: true, numeric: '2100.00' }))
t(() => assert.deepEqual(tarifeGirdisi('4.000'), { ok: true, numeric: '4000.00' }))
t(() => assert.deepEqual(tarifeGirdisi('2.100,50'), { ok: true, numeric: '2100.50' }))
t(() => assert.equal(tarifeGirdisi('0').ok, false))
t(() => assert.equal(tarifeGirdisi('abc').ok, false))
t(() => assert.equal(tarifeGirdisi('-5').ok, false))
t(() => assert.equal(tarifeTutarInput('2100.00'), '2100'))
t(() => assert.equal(tarifeTutarInput('2100.50'), '2100,50'))
t(() => assert.equal(tarifeTutarInput(null), null))
t(() => assert.equal(tarifeTutarInput(undefined), null))

console.log(`test-cari-tarife: ${n} OK`)
