// Reklam kaynak raporu: web randevuları kaynağa göre gruplanır ve kayda
// dönüşenlerin cirosu toplanır — "reklama verilen para kaç müşteri getirdi".
// Telefonla gelen reklam müşterileri burada görünmez (Google Ads'te ölçülür).
import { istanbulDateISO } from '../../lib/dates.ts'
import { kaynakEtiketi } from './randevu.ts'

export interface KaynakRandevu {
  created_at: string
  kaynak: Record<string, string> | null
  kayit_id: string | null
}

export interface KaynakSatir {
  kaynak: string
  randevu: number
  kayit: number
  kurus: number
}

const DOGRUDAN = 'Doğrudan / Google haritalar'

/** ay = "YYYY-MM" (İstanbul); kurusByKayit = kayıt id → kuruş. Randevu sayısına göre azalan. */
export function kaynakOzeti(
  randevular: readonly KaynakRandevu[],
  kurusByKayit: ReadonlyMap<string, number>,
  ay: string,
): KaynakSatir[] {
  const m = new Map<string, KaynakSatir>()
  for (const r of randevular) {
    if (!istanbulDateISO(r.created_at).startsWith(`${ay}-`)) continue
    const ad = kaynakEtiketi(r.kaynak) ?? DOGRUDAN
    const s = m.get(ad) ?? { kaynak: ad, randevu: 0, kayit: 0, kurus: 0 }
    s.randevu++
    if (r.kayit_id) {
      s.kayit++
      s.kurus += kurusByKayit.get(r.kayit_id) ?? 0
    }
    m.set(ad, s)
  }
  return [...m.values()].sort((a, b) => b.randevu - a.randevu || b.kurus - a.kurus)
}
