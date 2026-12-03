// Web randevuları (071) — saf kurallar. Test: scripts/test-web-randevu.mts

export type WebRandevuDurum = 'YENI' | 'ARANDI' | 'GELDI' | 'IPTAL'

export type WebRandevuOzet = {
  id: string
  durum: WebRandevuDurum
  created_at: string
  tercih_tarih: string | null
  tercih_saat: string | null
}

export type WebRandevu = WebRandevuOzet & {
  business_id: string
  ad_soyad: string
  telefon: string
  plaka: string
  arac: string
  paket: string
  notu: string
  kaynak: Record<string, string> | null
  kayit_id: string | null
  updated_at: string
}

export type RandevuFiltre = 'ACIK' | 'GELDI' | 'IPTAL' | 'TUMU'

const yeniOnce = (a: WebRandevuOzet, b: WebRandevuOzet) => b.created_at.localeCompare(a.created_at)

/** AÇIK (YENI + ARANDI): tercih tarihi olanlar önce, en yakın tarih/saat başta;
 *  tarihsizler sonra, en yeni başvuru başta. Diğer filtreler: en yeni başvuru başta. */
export function randevuFiltrele<T extends WebRandevuOzet>(list: readonly T[], filtre: RandevuFiltre): T[] {
  if (filtre === 'TUMU') return [...list].sort(yeniOnce)
  if (filtre !== 'ACIK') return list.filter((r) => r.durum === filtre).sort(yeniOnce)
  return list
    .filter((r) => r.durum === 'YENI' || r.durum === 'ARANDI')
    .sort((a, b) => {
      if (a.tercih_tarih && b.tercih_tarih) {
        const ka = `${a.tercih_tarih} ${a.tercih_saat ?? '99:99'}`
        const kb = `${b.tercih_tarih} ${b.tercih_saat ?? '99:99'}`
        return ka.localeCompare(kb) || yeniOnce(a, b)
      }
      if (a.tercih_tarih) return -1
      if (b.tercih_tarih) return 1
      return yeniOnce(a, b)
    })
}

/** Henüz kimsenin dokunmadığı randevular (rozet sayısı). */
export function bekleyenSayisi(list: readonly WebRandevuOzet[]): number {
  return list.filter((r) => r.durum === 'YENI').length
}

/** Randevunun geldiği kanal: Google Ads tıklama kimliği varsa "Google Ads". */
export function kaynakEtiketi(kaynak: Record<string, string> | null | undefined): string | null {
  if (!kaynak) return null
  if (kaynak.gclid || kaynak.gbraid || kaynak.wbraid) return 'Google Ads'
  return kaynak.utm_source || null
}

const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const GUNLER = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi']

export function tercihMetni(tarih: string | null, saat: string | null): string {
  if (!tarih) return 'Tarih belirtilmedi'
  const [y, m, d] = tarih.split('-').map(Number)
  const gun = GUNLER[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  const metin = `${d} ${AYLAR[m - 1]} ${gun}`
  return saat ? `${metin}, ${saat}` : metin
}

/** 5XXXXXXXXX → 05XX XXX XX XX */
export function telefonGoster(tel: string): string {
  if (!/^5\d{9}$/.test(tel)) return tel
  return `0${tel.slice(0, 3)} ${tel.slice(3, 6)} ${tel.slice(6, 8)} ${tel.slice(8)}`
}
