// Fatura & KDV → Aylık Özet (owner 2026-12-01, ön muhasebe tablosunun
// "Aylık Özet"i). Aktif işletme (şube) için ay ay: tamamlanan araç sayısı,
// ciro, gider, net kâr, ödenecek KDV (067) ve KDV sonrası net. Integer kuruş.
// Test: scripts/test-aylik-ozet.mts
//
// Ciro / gider = ONAYLI işlemler; hariç:
//   TRANSFER — kovalar arası aktarım, para işletmeden çıkmaz (041)
//   CEPTEN   — yöneticinin cepten ödediği giderin telafisi ve iadesi (052/053);
//              asıl gider zaten sayılır, bunlar gelir/gider değildir
// Bakiye (v_kasa_ozet) CEPTEN'i bilerek DAHİL eder — bu bir kâr raporu, kasa değil.

const HARIC = new Set(['TRANSFER', 'CEPTEN'])

export interface OzetIslem {
  tur: 'GELIR' | 'GIDER' | string
  kurus: number
  kaynak: string
  islem_tarihi: string // YYYY-MM-DD
}

export interface AylikOzetSatir {
  ay: string // YYYY-MM-01
  aracSayisi: number
  ciro: number
  gider: number
  net: number
  /** v_kdv_ozet_aylik; eksi = devreden KDV */
  odenecekKdv: number
  /** net − max(0, ödenecek KDV): devreden KDV neti artırmaz */
  kdvSonrasiNet: number
  /** Araç başı ciro / gider (kuruş, yuvarlanmış); o ay tamamlanan araç yoksa null. */
  aracBasiCiro: number | null
  aracBasiGider: number | null
}

const ayOf = (iso: string) => `${iso.slice(0, 7)}-01`

export function aylikOzet(
  islemler: OzetIslem[],
  kayitlar: { durum: string; tarih: string }[],
  odenecek: { ay: string; odenecek: number }[],
): AylikOzetSatir[] {
  const aylar = new Map<string, AylikOzetSatir>()
  const satir = (ay: string) => {
    let s = aylar.get(ay)
    if (!s) {
      s = { ay, aracSayisi: 0, ciro: 0, gider: 0, net: 0, odenecekKdv: 0, kdvSonrasiNet: 0, aracBasiCiro: null, aracBasiGider: null }
      aylar.set(ay, s)
    }
    return s
  }
  for (const i of islemler) {
    if (HARIC.has(i.kaynak)) continue
    const s = satir(ayOf(i.islem_tarihi))
    if (i.tur === 'GELIR') s.ciro += i.kurus
    else if (i.tur === 'GIDER') s.gider += i.kurus
  }
  for (const k of kayitlar) {
    if (k.durum === 'TAMAMLANDI') satir(ayOf(k.tarih)).aracSayisi++
  }
  for (const o of odenecek) satir(o.ay).odenecekKdv = o.odenecek
  for (const s of aylar.values()) {
    s.net = s.ciro - s.gider
    s.kdvSonrasiNet = s.net - Math.max(0, s.odenecekKdv)
    if (s.aracSayisi > 0) {
      s.aracBasiCiro = Math.round(s.ciro / s.aracSayisi)
      s.aracBasiGider = Math.round(s.gider / s.aracSayisi)
    }
  }
  return [...aylar.values()].sort((a, b) => b.ay.localeCompare(a.ay))
}
