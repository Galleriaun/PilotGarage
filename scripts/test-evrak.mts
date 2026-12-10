// Node fixture: node --experimental-strip-types scripts/test-evrak.mts
// Şirket evrakları (073): tür sırası/gruplama, dosya kontrolü, geçerlilik.
import assert from 'node:assert/strict'
import {
  EVRAK_TURLERI,
  EVRAK_MAX_BAYT,
  dosyaKontrol,
  evrakYolu,
  gecerlilik,
  turaGoreGrupla,
  uyarilacakEvraklar,
} from '../src/features/evrak/evrak.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

// tür listesi: DB check listesiyle aynı kodlar, DIGER en sonda
t(() => assert.deepEqual(
  EVRAK_TURLERI.map((x) => x.kod),
  ['VEKALETNAME', 'IMZA_SIRKULERI', 'VERGI_LEVHASI', 'TICARET_SICIL_GAZETESI',
   'FAALIYET_BELGESI', 'TSE_HYB', 'SIGORTA', 'YETKI_BELGESI', 'KIMLIK', 'DIGER'],
))

// dosya kontrolü: pdf / jpg / png, 20 MB sınırı, boş dosya reddi
t(() => assert.deepEqual(dosyaKontrol({ name: 'vekalet.pdf', type: 'application/pdf', size: 1000 }), { ok: true, uzanti: 'pdf' }))
t(() => assert.deepEqual(dosyaKontrol({ name: 'IMG_1.JPG', type: 'image/jpeg', size: 1000 }), { ok: true, uzanti: 'jpg' }))
t(() => assert.deepEqual(dosyaKontrol({ name: 'x.png', type: 'image/png', size: 1 }), { ok: true, uzanti: 'png' }))
// iOS bazen type'ı boş verir: uzantıdan anla
t(() => assert.deepEqual(dosyaKontrol({ name: 'levha.pdf', type: '', size: 10 }), { ok: true, uzanti: 'pdf' }))
t(() => assert.equal(dosyaKontrol({ name: 'a.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 10 }).ok, false))
t(() => assert.equal(dosyaKontrol({ name: 'a.pdf', type: 'application/pdf', size: 0 }).ok, false))
t(() => assert.equal(dosyaKontrol({ name: 'a.pdf', type: 'application/pdf', size: EVRAK_MAX_BAYT }).ok, true))
t(() => assert.equal(dosyaKontrol({ name: 'a.pdf', type: 'application/pdf', size: EVRAK_MAX_BAYT + 1 }).ok, false))
// uzantı ile tür çelişirse reddet (exe'yi pdf diye yüklemesin)
t(() => assert.equal(dosyaKontrol({ name: 'a.exe', type: 'application/pdf', size: 10 }).ok, false))

// depolama yolu: {sirket_id}/{uuid}.{uzantı} — dosya adındaki hiçbir şey yola girmez
t(() => assert.equal(evrakYolu('s1', 'u1', 'pdf'), 's1/u1.pdf'))

// geçerlilik: bitiş yok → null; geçmiş → DOLDU; 30 gün içinde → YAKINDA; sonrası GECERLI
t(() => assert.equal(gecerlilik(null, '2026-12-10'), null))
t(() => assert.equal(gecerlilik('2026-12-09', '2026-12-10'), 'DOLDU'))
t(() => assert.equal(gecerlilik('2026-12-10', '2026-12-10'), 'YAKINDA'))
t(() => assert.equal(gecerlilik('2027-01-09', '2026-12-10'), 'YAKINDA'))
t(() => assert.equal(gecerlilik('2027-01-10', '2026-12-10'), 'GECERLI'))

// gruplama: tür sırasına göre, boş türler yok, grup içinde en yeni belge üstte
t(() => {
  const g = turaGoreGrupla([
    { id: 'a', tur: 'DIGER', belge_tarihi: null, created_at: '2026-12-01T10:00:00Z' },
    { id: 'b', tur: 'VEKALETNAME', belge_tarihi: '2025-01-01', created_at: '2026-12-01T10:00:00Z' },
    { id: 'c', tur: 'VEKALETNAME', belge_tarihi: '2026-05-01', created_at: '2026-11-01T10:00:00Z' },
    { id: 'd', tur: 'VERGI_LEVHASI', belge_tarihi: null, created_at: '2026-12-05T10:00:00Z' },
    { id: 'e', tur: 'VERGI_LEVHASI', belge_tarihi: null, created_at: '2026-12-06T10:00:00Z' },
  ])
  assert.deepEqual(g.map((x) => x.tur), ['VEKALETNAME', 'VERGI_LEVHASI', 'DIGER'])
  assert.equal(g[0].etiket, 'Vekâletname')
  assert.deepEqual(g[0].evraklar.map((x) => x.id), ['c', 'b'])
  assert.deepEqual(g[1].evraklar.map((x) => x.id), ['e', 'd'])
})
// bilinmeyen tür DIGER grubuna düşer, kaybolmaz
t(() => {
  const g = turaGoreGrupla([{ id: 'z', tur: 'YENI_TUR', belge_tarihi: null, created_at: '2026-12-01T10:00:00Z' }])
  assert.equal(g.length, 1)
  assert.equal(g[0].tur, 'DIGER')
})

// belge takibi (075): her şirket+tür için yalnızca EN YENİ bitişli belge sayılır;
// yenisi yüklenen eski sigorta uyarı vermez. Dolmuş önce, sonra en yakın bitiş.
t(() => {
  const e = (id: string, sirket_id: string, tur: string, gecerlilik_bitis: string | null, belge_tarihi: string | null = null) =>
    ({ id, sirket_id, tur, gecerlilik_bitis, belge_tarihi, created_at: '2026-12-01T10:00:00Z' })
  const u = uyarilacakEvraklar([
    e('eskiSig', 'p', 'SIGORTA', '2026-11-01', '2025-11-01'),   // yenisi var → sayılmaz
    e('yeniSig', 'p', 'SIGORTA', '2027-11-01', '2026-11-01'),   // geçerli → sayılmaz
    e('tse', 'p', 'TSE_HYB', '2026-12-20', '2025-12-20'),       // 10 gün → YAKINDA
    e('vek', 'i', 'VEKALETNAME', '2026-12-01'),                 // dolmuş
    e('vekP', 'p', 'VEKALETNAME', '2026-12-25'),                // başka şirket, ayrı sayılır
    e('kim', 'p', 'KIMLIK', null),                              // bitiş yok → sayılmaz
  ], '2026-12-10')
  assert.deepEqual(u.map((x) => [x.evrak.id, x.durum, x.kalanGun]), [
    ['vek', 'DOLDU', -9],
    ['tse', 'YAKINDA', 10],
    ['vekP', 'YAKINDA', 15],
  ])
})
// DIGER türünde her belge ayrı (farklı şeyler olabilir), en yeni kuralı uygulanmaz
t(() => {
  const u = uyarilacakEvraklar([
    { id: 'a', sirket_id: 'p', tur: 'DIGER', gecerlilik_bitis: '2026-12-11', belge_tarihi: null, created_at: '2026-12-01T10:00:00Z' },
    { id: 'b', sirket_id: 'p', tur: 'DIGER', gecerlilik_bitis: '2027-12-11', belge_tarihi: null, created_at: '2026-12-02T10:00:00Z' },
  ], '2026-12-10')
  assert.deepEqual(u.map((x) => x.evrak.id), ['a'])
})

console.log(`test-evrak: ${n} OK`)
