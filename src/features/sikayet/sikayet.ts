// Şikayet / itiraz kaydı (073). Para hareketi yok; süre 3 gün (son_tarih sunucuda).
export type SikayetKanal = 'YERINDE' | 'TELEFON' | 'WHATSAPP' | 'GOOGLE' | 'SIKAYETVAR' | 'DIGER'
export type SikayetDurum = 'ACIK' | 'COZULDU'

export interface Sikayet {
  id: string
  business_id: string
  kayit_id: string | null
  kanal: SikayetKanal
  konu: string
  durum: SikayetDurum
  cozum: string
  son_tarih: string
  created_by: string | null
  created_at: string
  cozuldu_at: string | null
}

export const KANAL_ETIKET: Record<SikayetKanal, string> = {
  YERINDE: 'Yerinde',
  TELEFON: 'Telefon',
  WHATSAPP: 'WhatsApp',
  GOOGLE: 'Google yorumu',
  SIKAYETVAR: 'Şikayetvar',
  DIGER: 'Diğer',
}

/** son_tarih − bugün, gün olarak (ISO YYYY-MM-DD, takvim günü). */
export function kalanGun(sonTarih: string, bugun: string): number {
  const ms = Date.parse(`${sonTarih}T00:00:00Z`) - Date.parse(`${bugun}T00:00:00Z`)
  return Math.round(ms / 86_400_000)
}

export type SikayetTon = 'acik' | 'acil' | 'gecikti' | 'kapali'

export function sikayetDurumu(s: Sikayet, bugun: string): { etiket: string; ton: SikayetTon } {
  if (s.durum === 'COZULDU') return { etiket: 'Çözüldü', ton: 'kapali' }
  const k = kalanGun(s.son_tarih, bugun)
  if (k < 0) return { etiket: `${-k} gün gecikti`, ton: 'gecikti' }
  if (k === 0) return { etiket: 'Bugün son gün', ton: 'acil' }
  return { etiket: `${k} gün kaldı`, ton: 'acik' }
}

/** Açıklar üstte (son tarihi en yakın önce), çözülenler en yeni kapanan önce. */
export function sikayetSirala(liste: readonly Sikayet[]): Sikayet[] {
  return [...liste].sort((a, b) => {
    if (a.durum !== b.durum) return a.durum === 'ACIK' ? -1 : 1
    if (a.durum === 'ACIK') return a.son_tarih.localeCompare(b.son_tarih) || a.created_at.localeCompare(b.created_at)
    return (b.cozuldu_at ?? '').localeCompare(a.cozuldu_at ?? '')
  })
}

export function acikSayisi(liste: readonly Sikayet[]): number {
  return liste.filter((s) => s.durum === 'ACIK').length
}
