// Günsonu (2026-12-10): el yazısı "Günsonu Bornova" formu yerine günün özeti.
// Yalnızca TAMAMLANDI işler ciroya girer; tutar yoksa paket fiyatı, ikisi de
// yoksa bedelsiz. Peşin = cari dışı, yöntemine göre; cari = vadeli (068).
// Kayıt yazmaz: kasa ve onay akışı değişmez.
import { formatDateDots } from '../../lib/dates.ts'
import { formatTL, numericStringToKurus } from '../../lib/money.ts'

type Yontem = 'NAKIT' | 'KREDI_KARTI' | 'HAVALE'

export interface GunsonuKayit {
  tarih: string
  durum: string
  tutar: number | string | null
  paket: { name: string; price: number | string } | null
  odeme_yontemi: Yontem | null
  cari_isletme_id?: string | null
  cari?: { name: string } | null
}

export interface GunsonuOzeti {
  arac: number
  tamamlanan: number
  devamEden: number
  bedelsiz: number
  pesin: Record<Yontem | 'BELIRSIZ', number>
  pesinToplam: number
  cari: { ad: string; adet: number; kurus: number }[]
  toplam: number
  paketler: { ad: string; adet: number }[]
}

function kurusOf(k: GunsonuKayit): number | null {
  if (k.tutar != null) return numericStringToKurus(k.tutar)
  if (k.paket?.price != null) return numericStringToKurus(k.paket.price)
  return null
}

export function gunsonuOzeti(kayitlar: readonly GunsonuKayit[], gun: string): GunsonuOzeti {
  const o: GunsonuOzeti = {
    arac: 0, tamamlanan: 0, devamEden: 0, bedelsiz: 0,
    pesin: { NAKIT: 0, KREDI_KARTI: 0, HAVALE: 0, BELIRSIZ: 0 },
    pesinToplam: 0, cari: [], toplam: 0, paketler: [],
  }
  const cari = new Map<string, { ad: string; adet: number; kurus: number }>()
  const paket = new Map<string, number>()
  for (const k of kayitlar) {
    if (k.tarih !== gun) continue
    o.arac++
    const pAd = k.paket?.name ?? 'Paketsiz'
    paket.set(pAd, (paket.get(pAd) ?? 0) + 1)
    if (k.durum !== 'TAMAMLANDI') {
      o.devamEden++
      continue
    }
    o.tamamlanan++
    const kurus = kurusOf(k)
    if (kurus == null || kurus === 0) {
      o.bedelsiz++
      continue
    }
    o.toplam += kurus
    if (k.cari_isletme_id) {
      const ad = k.cari?.name ?? 'Cari'
      const c = cari.get(k.cari_isletme_id) ?? { ad, adet: 0, kurus: 0 }
      c.adet++
      c.kurus += kurus
      cari.set(k.cari_isletme_id, c)
    } else {
      o.pesin[k.odeme_yontemi ?? 'BELIRSIZ'] += kurus
      o.pesinToplam += kurus
    }
  }
  o.cari = [...cari.values()].sort((a, b) => b.kurus - a.kurus)
  o.paketler = [...paket.entries()]
    .map(([ad, adet]) => ({ ad, adet }))
    .sort((a, b) => (a.ad === 'Paketsiz' ? 1 : b.ad === 'Paketsiz' ? -1 : b.adet - a.adet || a.ad.localeCompare(b.ad, 'tr')))
  return o
}

const YONTEM_ADI: [keyof GunsonuOzeti['pesin'], string][] = [
  ['NAKIT', 'Nakit'],
  ['KREDI_KARTI', 'Kredi Kartı'],
  ['HAVALE', 'Havale'],
  ['BELIRSIZ', 'Yöntemi girilmemiş'],
]

export function gunsonuMetni(o: GunsonuOzeti, gun: string, sube: string): string {
  const ek = [o.devamEden ? `${o.devamEden} devam ediyor` : '', o.bedelsiz ? `${o.bedelsiz} bedelsiz` : '']
    .filter(Boolean)
    .join(', ')
  const satir: string[] = [`Günsonu ${sube} · ${formatDateDots(gun)}`, `Araç: ${o.arac}${ek ? ` (${ek})` : ''}`]
  for (const [key, ad] of YONTEM_ADI) if (o.pesin[key]) satir.push(`${ad}: ${formatTL(o.pesin[key])}`)
  if (o.pesinToplam) satir.push(`Peşin toplam: ${formatTL(o.pesinToplam)}`)
  for (const c of o.cari) satir.push(`${c.ad} (cari): ${c.adet} iş · ${formatTL(c.kurus)}`)
  satir.push(`Genel toplam: ${formatTL(o.toplam)}`)
  if (o.paketler.length) satir.push(`Paketler: ${o.paketler.map((p) => `${p.ad} ${p.adet}`).join(', ')}`)
  return satir.join('\n')
}
