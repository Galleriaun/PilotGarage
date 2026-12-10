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
 * Fatura başlangıç tarihi (owner 2026-12-10): bu tarih DÂHİL sonrasındaki işlere
 * fatura kesilir; öncesindeki işler faturalanmaz, "kesilmemiş" listelerine girmez.
 */
export const FATURA_BASLANGIC = '2026-10-05'

/**
 * Faturası kesilmemiş tamamlanmış kayıtlar (FATURA_BASLANGIC dâhil sonrası), en uzun bekleyen önce.
 * `fatura_kesildi === false` bilerek: kolon yoksa (066 çalışmadan önce)
 * undefined gelir ve hiçbir kayıt "kesilmemiş" sayılmaz.
 */
export function faturaKesilmemisler<
  T extends { durum: string; fatura_kesildi?: boolean; tarih: string; created_at: string },
>(kayitlar: T[]): T[] {
  return kayitlar
    .filter((k) => k.durum === 'TAMAMLANDI' && k.fatura_kesildi === false && k.tarih >= FATURA_BASLANGIC)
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

// ── 067: müşteri tipi ──────────────────────────────────────────

export type MusteriTipi = 'BIREYSEL' | 'ARABAM' | 'KURUMSAL' | 'GALERI' | 'SIGORTA'
export const MUSTERI_TIPLERI: { value: MusteriTipi; label: string }[] = [
  { value: 'BIREYSEL', label: 'Bireysel' },
  { value: 'ARABAM', label: 'Arabam.com' },
  { value: 'KURUMSAL', label: 'Kurumsal Cari' },
  { value: 'GALERI', label: 'Galeri / Bayi' },
  { value: 'SIGORTA', label: 'Sigorta' },
]
export function musteriTipiLabel(v: string | null | undefined): string | null {
  return MUSTERI_TIPLERI.find((m) => m.value === v)?.label ?? null
}

// ── 067: gider belgesi ─────────────────────────────────────────

export type BelgeTuru = 'FATURA' | 'FIS' | 'BELGESIZ'
export const BELGE_TURLERI: { value: BelgeTuru; label: string }[] = [
  { value: 'FATURA', label: 'Fatura' },
  { value: 'FIS', label: 'Fiş' },
  { value: 'BELGESIZ', label: 'Belgesiz' },
]
export const BELGE_NO_MAX = 40

export interface GiderBelgeAlanlari {
  belge_turu: BelgeTuru | null
  belge_no: string | null
  kdv_orani: KdvOrani | null
}

/**
 * Gider belgesi → DB alanları. Belge seçilmediyse hepsi null; KDV yalnızca
 * faturada anlamlı (indirilecek KDV'ye yalnızca fatura girer); belge no
 * fatura ve fişte tutulur, belgesizde atılır.
 */
export function giderBelgeAlanlari(f: {
  belge: BelgeTuru | null
  no: string
  oran: KdvOrani
}): { ok: true; alanlar: GiderBelgeAlanlari } | { ok: false; hata: string } {
  if (f.belge === null) return { ok: true, alanlar: { belge_turu: null, belge_no: null, kdv_orani: null } }
  const no = f.no.trim()
  if (no.length > BELGE_NO_MAX) {
    return { ok: false, hata: `Belge numarası en fazla ${BELGE_NO_MAX} karakter olabilir.` }
  }
  return {
    ok: true,
    alanlar: {
      belge_turu: f.belge,
      belge_no: f.belge === 'BELGESIZ' || no === '' ? null : no,
      kdv_orani: f.belge === 'FATURA' ? f.oran : null,
    },
  }
}

// ── 067: ödenecek KDV (v_kdv_ozet_aylik) ───────────────────────

export interface OdenecekKdvSatir {
  ay: string
  hesaplanan_kdv: number | string
  indirilecek_kdv: number | string
  odenecek_kdv: number | string
  satis_fatura_adet: number
  alis_fatura_adet: number
}

export interface OdenecekKdv {
  ay: string
  hesaplanan: number
  indirilecek: number
  odenecek: number
  satisAdet: number
  alisAdet: number
}

/** v_kdv_ozet_aylik → kuruş, yeni ay önce. Eksi ödenecek = devreden KDV. */
export function odenecekKdvOzeti(rows: OdenecekKdvSatir[]): OdenecekKdv[] {
  return rows
    .map((r) => ({
      ay: r.ay,
      hesaplanan: numericStringToKurus(r.hesaplanan_kdv),
      indirilecek: numericStringToKurus(r.indirilecek_kdv),
      odenecek: numericStringToKurus(r.odenecek_kdv),
      satisAdet: r.satis_fatura_adet,
      alisAdet: r.alis_fatura_adet,
    }))
    .sort((a, b) => b.ay.localeCompare(a.ay))
}

// ── 068: Cari (Vadeli) kayıt ───────────────────────────────────

interface VadeliKayit {
  durum: string
  cari_isletme_id?: string | null
  vadeli_borc?: { kasa_durumu: 'YOK' | 'BEKLIYOR' | 'YANSIDI' }[]
}

/** Vadeli kaydın borcu kasaya girdi mi (tahsil edilip onaylandı = YANSIDI). */
export function vadeliTahsilEdildi(k: VadeliKayit): boolean {
  return (k.vadeli_borc ?? []).some((b) => b.kasa_durumu === 'YANSIDI')
}

/** Kayıt Detay'daki vadeli durum satırı. */
export function vadeliDurumLabel(k: VadeliKayit): string {
  const borc = k.vadeli_borc?.[0]
  if (borc) {
    if (borc.kasa_durumu === 'YANSIDI') return 'Tahsil edildi'
    if (borc.kasa_durumu === 'BEKLIYOR') return 'Tahsilat onay bekliyor'
    return 'Tahsil edilmedi'
  }
  return k.durum === 'TAMAMLANDI' ? 'Borç yazılmadı (tutar yok)' : 'Tamamlanınca cariye borç yazılır'
}
