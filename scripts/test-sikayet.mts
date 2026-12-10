// Node fixture: node --experimental-strip-types scripts/test-sikayet.mts
// Şikayet / itiraz (073): kalan gün, gecikme, sıralama (açık+geciken üstte).
import assert from 'node:assert/strict'
import { kalanGun, sikayetDurumu, sikayetSirala, acikSayisi, KANAL_ETIKET, type Sikayet } from '../src/features/sikayet/sikayet.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }
const s = (o: Partial<Sikayet>): Sikayet => ({
  id: 'x', business_id: 'b', kayit_id: null, kanal: 'TELEFON', konu: 'k', durum: 'ACIK',
  cozum: '', son_tarih: '2026-12-13', created_by: null, created_at: '2026-12-10T10:00:00Z',
  cozuldu_at: null, ...o,
})

t(() => assert.equal(kalanGun('2026-12-13', '2026-12-10'), 3))
t(() => assert.equal(kalanGun('2026-12-10', '2026-12-10'), 0))
t(() => assert.equal(kalanGun('2026-12-08', '2026-12-10'), -2))
// ay/yıl geçişi
t(() => assert.equal(kalanGun('2027-01-02', '2026-12-30'), 3))

t(() => assert.deepEqual(sikayetDurumu(s({}), '2026-12-10'), { etiket: '3 gün kaldı', ton: 'acik' }))
t(() => assert.deepEqual(sikayetDurumu(s({ son_tarih: '2026-12-10' }), '2026-12-10'), { etiket: 'Bugün son gün', ton: 'acil' }))
t(() => assert.deepEqual(sikayetDurumu(s({ son_tarih: '2026-12-08' }), '2026-12-10'), { etiket: '2 gün gecikti', ton: 'gecikti' }))
t(() => assert.deepEqual(sikayetDurumu(s({ durum: 'COZULDU', son_tarih: '2026-12-01' }), '2026-12-10'), { etiket: 'Çözüldü', ton: 'kapali' }))

t(() => {
  const a = s({ id: 'a', son_tarih: '2026-12-12' })
  const b = s({ id: 'b', son_tarih: '2026-12-09' })
  const c = s({ id: 'c', durum: 'COZULDU', cozuldu_at: '2026-12-09T10:00:00Z' })
  const d = s({ id: 'd', durum: 'COZULDU', cozuldu_at: '2026-12-10T10:00:00Z' })
  assert.deepEqual(sikayetSirala([c, a, d, b]).map((x) => x.id), ['b', 'a', 'd', 'c'])
})
t(() => assert.equal(acikSayisi([s({}), s({ durum: 'COZULDU' }), s({})]), 2))
t(() => assert.equal(KANAL_ETIKET.SIKAYETVAR, 'Şikayetvar'))

console.log(`test-sikayet: ${n} passed`)
