// Fatura & KDV → Muhasebe Excel'i: seçilen ayın muhasebeciye gidecek dökümü.
// Saf kurallar (React/Supabase yok) — test: scripts/test-muhasebe-excel.mts.
//
// Kaynaklar ve kurallar, ekrandaki sekmelerle BİREBİR aynı:
//   • Satış  = v_kdv_aylik (066): fatura_kesildi, fatura_tarihi'nin ayı,
//              brüt = tutar ?? paket fiyatı (yoksa satır yok), KDV satır bazında.
//   • Alış   = v_kdv_ozet_aylik (067) indirilecek: ONAYLI gider, TRANSFER ve
//              CEPTEN hariç; KDV yalnızca FATURA + oran varsa. Fiş de listelenir
//              (muhasebeci görsün) ama KDV'si 0.
//   • Kesilmemiş = faturaKesilmemisler (FATURA_BASLANGIC dâhil), kayıt tarihi o ay.
// Para tam sayı kuruş; float yok.
import { numericStringToKurus } from '../../lib/money.ts'
import { faturaKesilmemisler, kdvKurus, musteriTipiLabel } from '../kayit/fatura.ts'

// ── ay yardımcıları ('YYYY-MM') ────────────────────────────────

/** 'YYYY-MM' → ayın ilk ve son günü (dâhil). Geçersizse null. */
export function ayAraligi(ay: string): { baslangic: string; bitis: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(ay)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  if (mo < 1 || mo > 12) return null
  const sonGun = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  return { baslangic: `${ay}-01`, bitis: `${ay}-${String(sonGun).padStart(2, '0')}` }
}

/** 'YYYY-MM' ± n ay */
export function ayKaydir(ay: string, n: number): string {
  const [y, m] = ay.split('-').map(Number)
  const d = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** Açılış ayı: bir önceki ay (KDV beyannamesi geçen ayı ister). bugun = Istanbul YYYY-MM-DD. */
export function oncekiAy(bugunISO: string): string {
  return ayKaydir(bugunISO.slice(0, 7), -1)
}

function aydaMi(tarih: string | null | undefined, ay: string): boolean {
  return typeof tarih === 'string' && tarih.slice(0, 7) === ay
}

function kurusYa(v: number | string | null | undefined): number | null {
  return v == null ? null : numericStringToKurus(String(v))
}

// ── satış (kayıt faturaları) ───────────────────────────────────

export interface MuhasebeKayit {
  id: string
  plaka: string
  musteri_adi: string
  tarih: string
  created_at: string
  durum: string
  tutar: number | string | null
  paket?: { name: string; price: number | string | null } | null
  fatura_no?: string | null
  fatura_tarihi?: string | null
  fatura_kesildi?: boolean
  kdv_orani?: number
  musteri_tipi?: string | null
  cari?: { name: string } | null
  toplu_fatura_id?: string | null
}

export interface SatisSatiri {
  kayitId: string
  faturaTarihi: string
  faturaNo: string
  plaka: string
  musteri: string
  musteriTipi: string
  cari: string
  isTarihi: string
  paket: string
  kdvOrani: number
  /** KDV dâhil, kuruş */
  brut: number
  kdv: number
  matrah: number
  /** Haftalık toplu faturaya (069) bağlı iş */
  toplu: boolean
}

function brutKurus(k: MuhasebeKayit): number | null {
  return kurusYa(k.tutar) ?? kurusYa(k.paket?.price)
}

function kesilmisFaturaAyda(k: MuhasebeKayit, ay: string): boolean {
  // `=== true` bilerek: 066 öncesi alan undefined → hiçbir kayıt sayılmaz
  return k.fatura_kesildi === true && aydaMi(k.fatura_tarihi, ay)
}

/** Seçilen ayda (fatura tarihine göre) kesilmiş faturalar: tarih, no, plaka sırasıyla. */
export function satisSatirlari(kayitlar: MuhasebeKayit[], ay: string): SatisSatiri[] {
  const out: SatisSatiri[] = []
  for (const k of kayitlar) {
    if (!kesilmisFaturaAyda(k, ay)) continue
    const brut = brutKurus(k)
    if (brut === null) continue // v_kdv_aylik de saymaz; özette ayrıca söylenir
    const oran = k.kdv_orani ?? 20
    const kdv = kdvKurus(brut, oran)
    out.push({
      kayitId: k.id,
      faturaTarihi: k.fatura_tarihi ?? '',
      faturaNo: k.fatura_no ?? '',
      plaka: k.plaka,
      musteri: k.musteri_adi,
      musteriTipi: musteriTipiLabel(k.musteri_tipi) ?? '',
      cari: k.cari?.name ?? '',
      isTarihi: k.tarih,
      paket: k.paket?.name ?? '',
      kdvOrani: oran,
      brut,
      kdv,
      matrah: brut - kdv,
      toplu: k.toplu_fatura_id != null,
    })
  }
  return out.sort(
    (a, b) =>
      a.faturaTarihi.localeCompare(b.faturaTarihi) ||
      a.faturaNo.localeCompare(b.faturaNo) ||
      a.plaka.localeCompare(b.plaka) ||
      a.kayitId.localeCompare(b.kayitId),
  )
}

// ── alış (gider belgeleri) ─────────────────────────────────────

export interface MuhasebeIslem {
  id: string
  tur: string
  durum: string
  kaynak: string
  kurus: number
  islem_tarihi: string
  created_at: string
  baslik: string
  kategori?: { label: string } | null
  odeme_yontemi?: string | null
  /** 067 — ISLEM_SELECT `*` ile gelir; kolon yoksa undefined */
  belge_turu?: string | null
  belge_no?: string | null
  kdv_orani?: number | null
  komisyon_of?: string | null
}

export interface AlisSatiri {
  islemId: string
  tarih: string
  belgeTuru: 'Fatura' | 'Fiş'
  belgeNo: string
  aciklama: string
  kategori: string
  yontem: string
  /** null = fiş (KDV indirilemez) */
  kdvOrani: number | null
  brut: number
  kdv: number
  matrah: number
}

const YONTEM: Record<string, string> = { NAKIT: 'Nakit', KREDI_KARTI: 'Kredi Kartı', HAVALE: 'Havale' }

/** Ayın onaylı gideri mi (v_kdv_ozet_aylik ile aynı kapsam: TRANSFER ve CEPTEN hariç) */
function aydakiGider(i: MuhasebeIslem, ay: string): boolean {
  return (
    i.durum === 'ONAYLANDI' &&
    i.tur === 'GIDER' &&
    i.kaynak !== 'TRANSFER' &&
    i.kaynak !== 'CEPTEN' &&
    aydaMi(i.islem_tarihi, ay)
  )
}

/** Ayın fatura ve fişleri, tarih sırasıyla. KDV yalnızca oranı girilmiş faturada. */
export function alisSatirlari(islemler: MuhasebeIslem[], ay: string): AlisSatiri[] {
  return islemler
    .filter((i) => aydakiGider(i, ay) && (i.belge_turu === 'FATURA' || i.belge_turu === 'FIS'))
    .sort(
      (a, b) =>
        a.islem_tarihi.localeCompare(b.islem_tarihi) ||
        a.created_at.localeCompare(b.created_at) ||
        a.id.localeCompare(b.id),
    )
    .map((i) => {
      const fatura = i.belge_turu === 'FATURA'
      const oran = fatura && i.kdv_orani != null ? i.kdv_orani : null
      const kdv = oran === null ? 0 : kdvKurus(i.kurus, oran)
      return {
        islemId: i.id,
        tarih: i.islem_tarihi,
        belgeTuru: fatura ? 'Fatura' : 'Fiş',
        belgeNo: i.belge_no ?? '',
        aciklama: i.baslik,
        kategori: i.kategori?.label ?? '',
        yontem: i.odeme_yontemi ? (YONTEM[i.odeme_yontemi] ?? '') : '',
        kdvOrani: oran,
        brut: i.kurus,
        kdv,
        matrah: i.kurus - kdv,
      }
    })
}

// ── faturası kesilmemiş işler ──────────────────────────────────

export interface KesilmemisSatiri {
  kayitId: string
  isTarihi: string
  plaka: string
  musteri: string
  cari: string
  paket: string
  /** null = tutar ve paket fiyatı yok */
  brut: number | null
}

/** O ayda yapılmış (kayıt tarihi), tamamlanmış ve faturası kesilmemiş işler. */
export function kesilmemisSatirlari(kayitlar: MuhasebeKayit[], ay: string): KesilmemisSatiri[] {
  return faturaKesilmemisler(kayitlar)
    .filter((k) => aydaMi(k.tarih, ay))
    .map((k) => ({
      kayitId: k.id,
      isTarihi: k.tarih,
      plaka: k.plaka,
      musteri: k.musteri_adi,
      cari: k.cari?.name ?? '',
      paket: k.paket?.name ?? '',
      brut: brutKurus(k),
    }))
}

// ── özet ───────────────────────────────────────────────────────

export interface MuhasebeOzeti {
  satis: { adet: number; brut: number; kdv: number; matrah: number }
  /** oran büyükten küçüğe */
  satisOranlar: { oran: number; adet: number; brut: number; kdv: number; matrah: number }[]
  alis: { faturaAdet: number; fisAdet: number; brut: number; indirilecekKdv: number }
  /** eksi = devreden KDV */
  odenecekKdv: number
  kesilmemis: { adet: number; brut: number; tutarsiz: number }
  /** Belgesi girilmemiş ya da belgesiz gider (maaş/avans/prim ve KK komisyonu hariç) */
  belgesizGiderAdet: number
  /** Kesilmiş ama tutarı/paketi olmayan fatura — KDV'ye girmez, düzeltilmeli */
  tutarsizFaturaAdet: number
}

export interface MuhasebeVerisi {
  ay: string
  satis: SatisSatiri[]
  alis: AlisSatiri[]
  kesilmemis: KesilmemisSatiri[]
  ozet: MuhasebeOzeti
}

export function muhasebeVerisi(kayitlar: MuhasebeKayit[], islemler: MuhasebeIslem[], ay: string): MuhasebeVerisi {
  const satis = satisSatirlari(kayitlar, ay)
  const alis = alisSatirlari(islemler, ay)
  const kesilmemis = kesilmemisSatirlari(kayitlar, ay)

  const oranlar = new Map<number, { oran: number; adet: number; brut: number; kdv: number; matrah: number }>()
  const s = { adet: 0, brut: 0, kdv: 0, matrah: 0 }
  for (const r of satis) {
    s.adet++
    s.brut += r.brut
    s.kdv += r.kdv
    s.matrah += r.matrah
    const o = oranlar.get(r.kdvOrani) ?? { oran: r.kdvOrani, adet: 0, brut: 0, kdv: 0, matrah: 0 }
    o.adet++
    o.brut += r.brut
    o.kdv += r.kdv
    o.matrah += r.matrah
    oranlar.set(r.kdvOrani, o)
  }

  const a = { faturaAdet: 0, fisAdet: 0, brut: 0, indirilecekKdv: 0 }
  for (const r of alis) {
    if (r.belgeTuru === 'Fatura') a.faturaAdet++
    else a.fisAdet++
    a.brut += r.brut
    a.indirilecekKdv += r.kdv
  }

  const belgesizGiderAdet = islemler.filter(
    (i) =>
      aydakiGider(i, ay) &&
      i.kaynak !== 'PERSONEL' &&
      i.komisyon_of == null &&
      i.belge_turu !== 'FATURA' &&
      i.belge_turu !== 'FIS',
  ).length

  return {
    ay,
    satis,
    alis,
    kesilmemis,
    ozet: {
      satis: s,
      satisOranlar: [...oranlar.values()].sort((x, y) => y.oran - x.oran),
      alis: a,
      odenecekKdv: s.kdv - a.indirilecekKdv,
      kesilmemis: {
        adet: kesilmemis.length,
        brut: kesilmemis.reduce((t, k) => t + (k.brut ?? 0), 0),
        tutarsiz: kesilmemis.filter((k) => k.brut === null).length,
      },
      belgesizGiderAdet,
      tutarsizFaturaAdet: kayitlar.filter((k) => kesilmisFaturaAyda(k, ay) && brutKurus(k) === null).length,
    },
  }
}

// ── dosya adı ──────────────────────────────────────────────────

const TR_ASCII: Record<string, string> = {
  ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U',
}

/** Muhasebe_<isletme>_<YYYY-MM>.xlsx — yalnızca ASCII (her cihazda güvenli). */
export function muhasebeDosyaAdi(isletmeAdi: string, ay: string): string {
  const ad =
    isletmeAdi
      .replace(/[çÇğĞıİöÖşŞüÜ]/g, (c) => TR_ASCII[c] ?? c)
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'Isletme'
  return `Muhasebe_${ad}_${ay}.xlsx`
}
