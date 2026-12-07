// Arabam.com (GALERI) ana ekranı — aylık çalışma düzeni için saf kurallar.
// Para integer kuruş. Test: scripts/test-galeri-ay.mts
import type { AylikAlacak } from '../yonetim/cariTakvim'

const AYLAR = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
]

/** 'YYYY-MM' → 'Aralık 2026' */
export function ayEtiketi(ay: string): string {
  const [y, m] = ay.split('-').map(Number)
  return `${AYLAR[m - 1]} ${y}`
}

/** 'YYYY-MM' ± n ay */
export function ayKaydir(ay: string, n: number): string {
  const [y, m] = ay.split('-').map(Number)
  const toplam = y * 12 + (m - 1) + n
  const ny = Math.floor(toplam / 12)
  const nm = (toplam % 12) + 1
  return `${ny}-${String(nm).padStart(2, '0')}`
}

export interface AyKayit {
  id: string
  tarih: string // YYYY-MM-DD
  durum: string
  musteri_adi: string
  cari_isletme_id?: string | null
  /** kaydın tutarı (tutar ya da paket fiyatı); bilinmiyorsa null */
  kurus: number | null
}

export interface MusteriSatiri {
  ad: string
  adet: number
  kurus: number
}

export interface AyOzeti {
  /** aydaki tüm işler (devam edenler dâhil) */
  adet: number
  /** devam eden (AKTIF/BEKLENEN) işler */
  acikAdet: number
  /** tamamlanmış işlerin cirosu */
  kurus: number
  cariAdet: number
  cariKurus: number
  pesinAdet: number
  pesinKurus: number
  /** tamamlanmış cari işlerin müşteri (referans) dağılımı, tutara göre azalan */
  musteriler: MusteriSatiri[]
}

function acik(durum: string): boolean {
  return durum === 'AKTIF' || durum === 'BEKLENEN'
}

function musteriAnahtari(ad: string): string {
  const a = ad.trim().toLocaleUpperCase('tr-TR')
  return a === '' ? 'Belirtilmemiş' : a
}

export function ayOzeti(kayitlar: AyKayit[], ay: string): AyOzeti {
  const o: AyOzeti = {
    adet: 0, acikAdet: 0, kurus: 0, cariAdet: 0, cariKurus: 0, pesinAdet: 0, pesinKurus: 0, musteriler: [],
  }
  const m = new Map<string, MusteriSatiri>()
  for (const k of kayitlar) {
    if (!k.tarih.startsWith(`${ay}-`)) continue
    o.adet++
    if (acik(k.durum)) {
      o.acikAdet++
      continue
    }
    if (k.durum !== 'TAMAMLANDI') continue
    const kurus = k.kurus ?? 0
    o.kurus += kurus
    if (k.cari_isletme_id) {
      o.cariAdet++
      o.cariKurus += kurus
      const ad = musteriAnahtari(k.musteri_adi)
      let s = m.get(ad)
      if (!s) {
        s = { ad, adet: 0, kurus: 0 }
        m.set(ad, s)
      }
      s.adet++
      s.kurus += kurus
    } else {
      o.pesinAdet++
      o.pesinKurus += kurus
    }
  }
  o.musteriler = [...m.values()].sort((a, b) => b.kurus - a.kurus || a.ad.localeCompare(b.ad, 'tr'))
  return o
}

export interface GunGrubu<T extends AyKayit> {
  tarih: string
  adet: number
  kurus: number
  items: T[]
}

/** Tamamlanmış/iptal işleri güne göre toplar (yeni gün önce); devam eden işler hariç. */
export function gunGruplari<T extends AyKayit>(kayitlar: T[]): GunGrubu<T>[] {
  const m = new Map<string, GunGrubu<T>>()
  for (const k of kayitlar) {
    if (acik(k.durum)) continue
    let g = m.get(k.tarih)
    if (!g) {
      g = { tarih: k.tarih, adet: 0, kurus: 0, items: [] }
      m.set(k.tarih, g)
    }
    g.adet++
    if (k.durum === 'TAMAMLANDI') g.kurus += k.kurus ?? 0
    g.items.push(k)
  }
  return [...m.values()].sort((a, b) => b.tarih.localeCompare(a.tarih))
}

/** Henüz kapanmamış (açık / gecikmiş / onayda) en eski iş ayı; hepsi ödendiyse null. */
export function siradakiOdeme(alacak: AylikAlacak[]): AylikAlacak | null {
  let en: AylikAlacak | null = null
  for (const r of alacak) {
    if (r.durum === 'ODENDI') continue
    if (!en || r.ay < en.ay) en = r
  }
  return en
}
