// PilotGarage (SERVIS) ana ekranı — ay özeti ve satılan paketler için saf
// kurallar. Para integer kuruş. Test: scripts/test-servis-ay.mts
import type { AyKayit } from './galeriAy'

export interface ServisAyKayit extends AyKayit {
  /** kaydın paketinin adı; paket seçilmediyse null */
  paket_adi: string | null
  /** geliri (ya da vadeli işte cari tahsilatı) henüz onaylanmadı */
  onayBekliyor: boolean
}

export interface PaketSatiri {
  ad: string
  adet: number
  kurus: number
  /** paket seçilmeden yapılan işler satırı */
  paketsiz?: true
}

export interface ServisAyOzeti {
  /** aydaki tüm işler (devam edenler dâhil) */
  adet: number
  /** devam eden (AKTIF/BEKLENEN) işler */
  acikAdet: number
  /** tamamlanmış işler */
  tamamAdet: number
  /** tamamlanmış işlerin cirosu */
  kurus: number
  /** tamamlanmış ama geliri onaylanmamış işler */
  onayBekleyenAdet: number
  /** tamamlanmış işlerde satılan paketler: adede göre azalan, paketsiz en sonda */
  paketler: PaketSatiri[]
}

export const PAKETSIZ = 'Paketsiz'

export function servisAyOzeti(kayitlar: ServisAyKayit[], ay: string): ServisAyOzeti {
  const o: ServisAyOzeti = {
    adet: 0, acikAdet: 0, tamamAdet: 0, kurus: 0, onayBekleyenAdet: 0, paketler: [],
  }
  const m = new Map<string, PaketSatiri>()
  let paketsiz: PaketSatiri | null = null
  for (const k of kayitlar) {
    if (!k.tarih.startsWith(`${ay}-`)) continue
    o.adet++
    if (k.durum === 'AKTIF' || k.durum === 'BEKLENEN') {
      o.acikAdet++
      continue
    }
    if (k.durum !== 'TAMAMLANDI') continue
    const kurus = k.kurus ?? 0
    o.tamamAdet++
    o.kurus += kurus
    if (k.onayBekliyor) o.onayBekleyenAdet++
    const ad = k.paket_adi?.trim() ?? ''
    let s: PaketSatiri
    if (ad === '') {
      paketsiz ??= { ad: PAKETSIZ, adet: 0, kurus: 0, paketsiz: true }
      s = paketsiz
    } else {
      s = m.get(ad) ?? { ad, adet: 0, kurus: 0 }
      m.set(ad, s)
    }
    s.adet++
    s.kurus += kurus
  }
  o.paketler = [...m.values()].sort(
    (a, b) => b.adet - a.adet || b.kurus - a.kurus || a.ad.localeCompare(b.ad, 'tr'),
  )
  if (paketsiz) o.paketler.push(paketsiz)
  return o
}
