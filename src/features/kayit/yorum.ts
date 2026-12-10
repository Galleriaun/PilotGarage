// "Yorum iste" (2026-12-10): iş bitince müşteriye WhatsApp'tan teşekkür ve
// Google yorum linki. Bornova Otogar profili 4,3 / 156 yorumda; komşu Pilot
// bayileri 4,8–4,9. Mesaj herkese aynı gider (Google, yalnızca memnunlardan
// yorum istemeyi yasaklıyor).
import { plakaBicimle } from './plaka.ts'
import { isTelComplete } from './telefon.ts'

/** Pilot Garage Oto Ekspertiz Bornova Otogar — Google yer kimliği */
export const GOOGLE_YORUM_URL =
  'https://search.google.com/local/writereview?placeid=ChIJdRK3mIdjuRQR0p8B6InEBTA'

export interface YorumKayit {
  durum: string
  musteri_tel: string
  musteri_tipi?: string | null
  musteri_adi: string
  plaka: string
}

export function yorumIstenebilir(k: YorumKayit, businessCode: string | null | undefined): boolean {
  return (
    businessCode === 'SERVIS' &&
    k.durum === 'TAMAMLANDI' &&
    isTelComplete(k.musteri_tel) &&
    k.musteri_tipi !== 'ARABAM'
  )
}

function ilkAd(ad: string): string {
  const ilk = ad.trim().split(/\s+/)[0] ?? ''
  if (!ilk) return ''
  const kucuk = ilk.toLocaleLowerCase('tr-TR')
  return kucuk.charAt(0).toLocaleUpperCase('tr-TR') + kucuk.slice(1)
}

export function yorumMesaji(k: Pick<YorumKayit, 'musteri_adi' | 'plaka'>): string {
  const ad = ilkAd(k.musteri_adi)
  return [
    `Merhaba${ad ? ` ${ad}` : ''},`,
    `${plakaBicimle(k.plaka)} plakalı aracınızın ekspertizi için Pilot Garage Bornova Otogar'ı tercih ettiğiniz için teşekkür ederiz.`,
    `Deneyiminizi Google'da birkaç kelimeyle paylaşırsanız çok seviniriz: ${GOOGLE_YORUM_URL}`,
  ].join(' ')
}

/** "5321234567" → https://wa.me/905321234567?text=… */
export function yorumWhatsappLinki(tel: string, mesaj: string): string {
  return `https://wa.me/90${tel}?text=${encodeURIComponent(mesaj)}`
}
