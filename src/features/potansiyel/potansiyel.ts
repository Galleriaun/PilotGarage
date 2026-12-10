/**
 * Potansiyel cari (076) — kurumsal satış takibi, saf mantık.
 * Kodlar DB check listeleriyle birebir aynı olmalı. Test: scripts/test-potansiyel.mts
 */

export const TURLER = [
  { kod: 'GALERI', etiket: 'Galeri' },
  { kod: 'FILO', etiket: 'Filo kiralama' },
  { kod: 'SIGORTA', etiket: 'Sigorta acentesi' },
  { kod: 'BANKA', etiket: 'Banka / kredi' },
  { kod: 'BAYI', etiket: 'Bayi / servis' },
  { kod: 'DIGER', etiket: 'Diğer' },
] as const

export const DURUMLAR = [
  { kod: 'YENI', etiket: 'Yeni' },
  { kod: 'GORUSULDU', etiket: 'Görüşüldü' },
  { kod: 'TEKLIF', etiket: 'Teklif verildi' },
  { kod: 'KAZANILDI', etiket: 'Kazanıldı' },
  { kod: 'KAYBEDILDI', etiket: 'Kaybedildi' },
] as const

export type AdayTur = (typeof TURLER)[number]['kod']
export type AdayDurum = (typeof DURUMLAR)[number]['kod']

export const turEtiketi = (kod: string) => TURLER.find((t) => t.kod === kod)?.etiket ?? 'Diğer'
export const durumEtiketi = (kod: string) => DURUMLAR.find((d) => d.kod === kod)?.etiket ?? kod

export function acikMi(durum: string): boolean {
  return durum !== 'KAZANILDI' && durum !== 'KAYBEDILDI'
}

/** Açık adayda sıradaki adımın tarihi geldiyse BUGUN, geçtiyse GECIKTI. Tarihler YYYY-MM-DD. */
export function takipDurumu(a: { durum: string; sonraki_tarih: string | null }, bugun: string): 'BUGUN' | 'GECIKTI' | null {
  if (!acikMi(a.durum) || !a.sonraki_tarih) return null
  if (a.sonraki_tarih < bugun) return 'GECIKTI'
  if (a.sonraki_tarih === bugun) return 'BUGUN'
  return null
}

interface Siralanir {
  durum: string
  sonraki_tarih: string | null
  ad: string
  updated_at: string
}

/** Açıklar önce (en erken sıradaki tarih önce, tarihsizler sonra ada göre); kapalılar en son güncellenen önce. */
export function adaySirala<T extends Siralanir>(adaylar: T[], _bugun: string): T[] {
  return [...adaylar].sort((x, y) => {
    const ax = acikMi(x.durum), ay = acikMi(y.durum)
    if (ax !== ay) return ax ? -1 : 1
    if (!ax) return y.updated_at.localeCompare(x.updated_at)
    if (x.sonraki_tarih && y.sonraki_tarih) {
      return x.sonraki_tarih.localeCompare(y.sonraki_tarih) || x.ad.localeCompare(y.ad, 'tr')
    }
    if (x.sonraki_tarih || y.sonraki_tarih) return x.sonraki_tarih ? -1 : 1
    return x.ad.localeCompare(y.ad, 'tr')
  })
}

export function ozet(adaylar: { durum: string; sonraki_tarih: string | null }[], bugun: string) {
  return {
    acik: adaylar.filter((a) => acikMi(a.durum)).length,
    takipGerekli: adaylar.filter((a) => takipDurumu(a, bugun) !== null).length,
    kazanilan: adaylar.filter((a) => a.durum === 'KAZANILDI').length,
  }
}
