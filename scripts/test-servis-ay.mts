// Node fixture: node --experimental-strip-types scripts/test-servis-ay.mts
// PilotGarage (SERVIS) ana ekranı: ay özeti (iş/ciro, onay bekleyen) ve
// o ay satılan paketlerin dağılımı. Günlere göre gruplama galeriAy'dan gelir.
import assert from 'node:assert/strict'
import { servisAyOzeti, type ServisAyKayit } from '../src/features/kayit/servisAy.ts'

let n = 0
const t = (f: () => void) => { f(); n++ }

const k = (o: Partial<ServisAyKayit> & { id: string; tarih: string }): ServisAyKayit => ({
  durum: 'TAMAMLANDI',
  musteri_adi: 'X',
  paket_adi: 'Full Ekspertiz',
  kurus: 300000,
  onayBekliyor: false,
  ...o,
})
const liste: ServisAyKayit[] = [
  k({ id: 'a', tarih: '2026-12-10' }),
  k({ id: 'b', tarih: '2026-12-10', paket_adi: 'Motor + Yürüyen', kurus: 150000 }),
  k({ id: 'c', tarih: '2026-12-09', onayBekliyor: true }),
  k({ id: 'd', tarih: '2026-12-08', paket_adi: 'Motor + Yürüyen', kurus: 150000 }),
  k({ id: 'e', tarih: '2026-12-08', paket_adi: 'Motor + Yürüyen', kurus: 150000 }),
  k({ id: 'f', tarih: '2026-12-07', paket_adi: null, kurus: 50000 }), // paketsiz
  k({ id: 'g', tarih: '2026-12-11', durum: 'AKTIF' }), // devam ediyor → ciro/paket dışı
  k({ id: 'h', tarih: '2026-12-11', durum: 'BEKLENEN' }),
  k({ id: 'i', tarih: '2026-12-06', kurus: null }), // tutarsız → adette sayılır, ciroda 0
  k({ id: 'j', tarih: '2026-11-30' }), // başka ay
]

t(() =>
  assert.deepEqual(servisAyOzeti(liste, '2026-12'), {
    adet: 9,
    acikAdet: 2,
    tamamAdet: 7,
    kurus: 300000 + 150000 + 300000 + 150000 + 150000 + 50000,
    onayBekleyenAdet: 1,
    // satış adedine göre azalan, eşitlikte tutar, sonra ad; paketsiz en sonda
    paketler: [
      { ad: 'Full Ekspertiz', adet: 3, kurus: 600000 },
      { ad: 'Motor + Yürüyen', adet: 3, kurus: 450000 },
      { ad: 'Paketsiz', adet: 1, kurus: 50000, paketsiz: true },
    ],
  }),
)

// boş ay
t(() =>
  assert.deepEqual(servisAyOzeti(liste, '2026-10'), {
    adet: 0, acikAdet: 0, tamamAdet: 0, kurus: 0, onayBekleyenAdet: 0, paketler: [],
  }),
)

// paketsiz satış adedi büyük olsa da en sonda kalır
t(() =>
  assert.deepEqual(
    servisAyOzeti(
      [
        k({ id: 'p1', tarih: '2026-12-01', paket_adi: null }),
        k({ id: 'p2', tarih: '2026-12-01', paket_adi: null }),
        k({ id: 'p3', tarih: '2026-12-01', paket_adi: 'Kaporta' }),
      ],
      '2026-12',
    ).paketler.map((p) => p.ad),
    ['Kaporta', 'Paketsiz'],
  ),
)

console.log(`test-servis-ay: ${n} PASS`)
