// Kayıt fatura bilgisi + aylık KDV özeti (066). Saf kurallar — test:
// scripts/test-fatura.mts. Tutarlar KDV DÂHİL; KDV fatura (satır) bazında
// yuvarlanır ve v_kdv_aylik'in SQL formülüyle birebir aynıdır:
//   KDV = round(brüt × oran / (100 + oran))   (integer kuruş)
import { numericStringToKurus } from '../../lib/money.ts'

export const KDV_ORANLARI = [0, 1, 10, 20] as const
export type KdvOrani = (typeof KDV_ORANLARI)[number]
export const FATURA_NO_MAX = 40

const AYLAR = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
]

/** KDV dâhil brüt tutardan KDV payı (kuruş). SQL `round` gibi .5 yukarı. */
export function kdvKurus(brutKurus: number, oran: number): number {
  if (oran === 0) return 0
  return Math.round((brutKurus * oran) / (100 + oran))
}

export interface FaturaAlanlari {
  fatura_no: string | null
  fatura_tarihi: string | null
  fatura_kesildi: boolean
  kdv_orani: KdvOrani
}

export interface FaturaForm {
  no: string
  tarih: string // YYYY-MM-DD ya da ''
  kesildi: boolean
  oran: KdvOrani
}

function gecerliTarih(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return false
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  return d.toISOString().slice(0, 10) === iso
}

/** Formu DB'nin kurallarına göre doğrular (kesildi ⇒ no + tarih; tarih ileri olamaz). */
export function faturaDogrula(
  f: FaturaForm,
  bugunISO: string,
): { ok: true; alanlar: FaturaAlanlari } | { ok: false; hata: string } {
  const no = f.no.trim()
  const tarih = f.tarih.trim()
  if (!(KDV_ORANLARI as readonly number[]).includes(f.oran)) return { ok: false, hata: 'Geçersiz KDV oranı.' }
  if (no.length > FATURA_NO_MAX) {
    return { ok: false, hata: `Fatura numarası en fazla ${FATURA_NO_MAX} karakter olabilir.` }
  }
  if (tarih !== '') {
    if (!gecerliTarih(tarih)) return { ok: false, hata: 'Geçersiz fatura tarihi.' }
    if (tarih > bugunISO) return { ok: false, hata: 'Fatura tarihi bugünden ileri olamaz.' }
  }
  if (f.kesildi && no === '') return { ok: false, hata: 'Fatura kesildiyse fatura numarası girin.' }
  if (f.kesildi && tarih === '') return { ok: false, hata: 'Fatura kesildiyse fatura tarihi girin.' }
  return {
    ok: true,
    alanlar: {
      fatura_no: no === '' ? null : no,
      fatura_tarihi: tarih === '' ? null : tarih,
      fatura_kesildi: f.kesildi,
      kdv_orani: f.oran,
    },
  }
}

/**
 * Faturası kesilmemiş tamamlanmış kayıtlar, en uzun bekleyen önce.
 * `fatura_kesildi === false` bilerek: kolon yoksa (066 çalışmadan önce)
 * undefined gelir ve hiçbir kayıt "kesilmemiş" sayılmaz.
 */
export function faturaKesilmemisler<
  T extends { durum: string; fatura_kesildi?: boolean; tarih: string; created_at: string },
>(kayitlar: T[]): T[] {
  return kayitlar
    .filter((k) => k.durum === 'TAMAMLANDI' && k.fatura_kesildi === false)
    .sort((a, b) => a.tarih.localeCompare(b.tarih) || a.created_at.localeCompare(b.created_at))
}

export interface KdvSatir {
  ay: string // YYYY-MM-01
  kdv_orani: number
  fatura_adet: number
  brut: number | string
  kdv: number | string
  matrah: number | string
}

export interface KdvToplam { adet: number; brut: number; kdv: number; matrah: number }
export interface KdvAy {
  ay: string
  oranlar: (KdvToplam & { kdv_orani: number })[]
  toplam: KdvToplam
}

/** v_kdv_aylik satırları → ay grupları (yeni ay önce, oran büyükten küçüğe), kuruş. */
export function aylikKdvOzeti(rows: KdvSatir[]): KdvAy[] {
  const aylar = new Map<string, KdvAy>()
  for (const r of rows) {
    const s = {
      kdv_orani: r.kdv_orani,
      adet: r.fatura_adet,
      brut: numericStringToKurus(r.brut),
      kdv: numericStringToKurus(r.kdv),
      matrah: numericStringToKurus(r.matrah),
    }
    let ay = aylar.get(r.ay)
    if (!ay) {
      ay = { ay: r.ay, oranlar: [], toplam: { adet: 0, brut: 0, kdv: 0, matrah: 0 } }
      aylar.set(r.ay, ay)
    }
    ay.oranlar.push(s)
    ay.toplam.adet += s.adet
    ay.toplam.brut += s.brut
    ay.toplam.kdv += s.kdv
    ay.toplam.matrah += s.matrah
  }
  const out = [...aylar.values()].sort((a, b) => b.ay.localeCompare(a.ay))
  for (const a of out) a.oranlar.sort((x, y) => y.kdv_orani - x.kdv_orani)
  return out
}

/** '2026-01-01' → 'Ocak 2026' */
export function ayEtiketi(ay: string): string {
  const [y, m] = ay.split('-')
  return `${AYLAR[Number(m) - 1]} ${y}`
}
