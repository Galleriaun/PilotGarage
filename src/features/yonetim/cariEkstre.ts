// Cari tahsilat takibi: açık borç = GELIR hareketi, kasaya yansıtılmamış
// (kasa_durumu YOK). Tahsilatı onayda olan (BEKLIYOR) açık sayılmaz.
// Ekstre metni cariye WhatsApp'tan gönderilir.
import { formatDateDots } from '../../lib/dates.ts'
import { formatTL, numericStringToKurus } from '../../lib/money.ts'

export interface EkstreHareket {
  tarih: string
  tutar: number | string
  kasa_durumu: 'YOK' | 'BEKLIYOR' | 'YANSIDI'
  tur: string
  note: string
}

export interface AcikBorc {
  adet: number
  kurus: number
  enEski: string | null
  /** en eski açık borcun yaşı (gün) */
  gun: number
  kalemler: { tarih: string; note: string; kurus: number }[]
}

export function acikBorclar(hareketler: readonly EkstreHareket[], bugun: string): AcikBorc {
  const kalemler = hareketler
    .filter((h) => h.tur === 'GELIR' && h.kasa_durumu === 'YOK')
    .map((h) => ({ tarih: h.tarih, note: h.note, kurus: numericStringToKurus(h.tutar) }))
    .sort((a, b) => a.tarih.localeCompare(b.tarih))
  const enEski = kalemler[0]?.tarih ?? null
  const gun = enEski
    ? Math.round((Date.parse(`${bugun}T00:00:00Z`) - Date.parse(`${enEski}T00:00:00Z`)) / 86_400_000)
    : 0
  return { adet: kalemler.length, kurus: kalemler.reduce((s, k) => s + k.kurus, 0), enEski, gun, kalemler }
}

export function ekstreMetni(cariAdi: string, hareketler: readonly EkstreHareket[], bugun: string): string {
  const a = acikBorclar(hareketler, bugun)
  const tarih = formatDateDots(bugun)
  if (a.adet === 0) return `Merhaba, ${cariAdi} hesabının ${tarih} itibarıyla açık bakiyesi bulunmuyor. Pilot Garage Bornova Otogar`
  const satirlar = a.kalemler.map(
    (k) => `${formatDateDots(k.tarih)}${k.note ? ` · ${k.note}` : ''} · ${formatTL(k.kurus, { decimals: 2 })}`,
  )
  return [
    `Merhaba, ${cariAdi} hesabının ${tarih} itibarıyla açık bakiyesi:`,
    ...satirlar,
    `Toplam: ${formatTL(a.kurus, { decimals: 2 })}`,
    'Ödemeniz için şimdiden teşekkür ederiz. Pilot Garage Bornova Otogar',
  ].join('\n')
}
