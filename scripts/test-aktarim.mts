// Node fixture: node --experimental-strip-types scripts/test-aktarim.mts
// eksper.mobi günlük aktarımının (20:30 İstanbul) sağlığı: son aktarım ne zaman,
// beklenen çalışma geçti mi. 8-9.12.2026'da görev hiçbir şey yazmadı ve kimse
// fark etmedi; bu kart onu aynı akşam gösterir.
import assert from 'node:assert/strict'
import { aktarimDurumu, type AktarimKayit } from '../src/features/kayit/aktarim.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }
const k = (created_at: string, harici_kaynak: string | null = 'EKSPER'): AktarimKayit => ({ created_at, harici_kaynak })

// 07.12 20:23 İstanbul = 17:23Z
const rows = [
  k('2026-12-07T17:23:10Z'),
  k('2026-12-07T17:23:40Z'),
  k('2026-12-06T17:30:00Z'),
  k('2026-12-09T09:00:00Z', null), // elle girilen kayıt sayılmaz
]

// 07.12 23:00 İstanbul: o akşamki çalışma yazmış → sorun yok
t(() => {
  const d = aktarimDurumu(rows, new Date('2026-12-07T20:00:00Z'))
  assert.equal(d.son, '2026-12-07T17:23:40Z')
  assert.equal(d.sonAdet, 2)
  assert.equal(d.gecikti, false)
})
// 08.12 15:00 İstanbul: bugünkü çalışma daha gelmedi, dünkü var → sorun yok
t(() => assert.equal(aktarimDurumu(rows, new Date('2026-12-08T12:00:00Z')).gecikti, false))
// 08.12 20:50 İstanbul: 21:00 tamponu dolmadı → henüz uyarı yok
t(() => assert.equal(aktarimDurumu(rows, new Date('2026-12-08T17:50:00Z')).gecikti, false))
// 08.12 21:05 İstanbul: 08.12 akşamı yazılmadı → gecikti
t(() => {
  const d = aktarimDurumu(rows, new Date('2026-12-08T18:05:00Z'))
  assert.equal(d.gecikti, true)
  assert.equal(d.beklenenGun, '2026-12-08')
})
// 10.12 10:00 İstanbul: dünkü (09.12) çalışma yok → gecikti, beklenen 09.12
t(() => {
  const d = aktarimDurumu(rows, new Date('2026-12-10T07:00:00Z'))
  assert.equal(d.gecikti, true)
  assert.equal(d.beklenenGun, '2026-12-09')
})
// gün içinde elle yapılan telafi aktarımı (18:00 sonrası) o günü karşılar
t(() => {
  const d = aktarimDurumu([...rows, k('2026-12-08T15:30:00Z')], new Date('2026-12-08T19:00:00Z'))
  assert.equal(d.gecikti, false)
})
// 18:00'dan önceki aktarım o akşamın çalışması sayılmaz
t(() => {
  const d = aktarimDurumu([...rows, k('2026-12-08T12:00:00Z')], new Date('2026-12-08T19:00:00Z'))
  assert.equal(d.gecikti, true)
})
// hiç aktarım yoksa: son null, gecikti
t(() => {
  const d = aktarimDurumu([k('2026-12-09T09:00:00Z', null)], new Date('2026-12-10T07:00:00Z'))
  assert.equal(d.son, null)
  assert.equal(d.sonAdet, 0)
  assert.equal(d.gecikti, true)
})
// yıl/ay geçişi: 01.01 08:00 İstanbul → beklenen 31.12
t(() => assert.equal(aktarimDurumu([], new Date('2027-01-01T05:00:00Z')).beklenenGun, '2026-12-31'))

console.log(`test-aktarim: ${n} OK`)
