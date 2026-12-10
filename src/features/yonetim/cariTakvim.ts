// Düzenli cari takibi (069) — Arabam.com gibi haftalık faturalanıp aylık ödeyen
// cariler için saf kurallar. Para integer kuruş. Test: scripts/test-cari-takvim.mts

import { FATURA_BASLANGIC } from '../kayit/fatura.ts'
/** ISO tarihin haftasının Pazartesi'si (tr: hafta Pazartesi başlar). UTC matematiği. */
export function haftaBaslangici(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  const gun = (d.getUTCDay() + 6) % 7 // Pzt = 0
  d.setUTCDate(d.getUTCDate() - gun)
  return d.toISOString().slice(0, 10)
}

function gunEkle(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export interface FaturaDonemi {
  bas: string // Pazartesi
  bit: string // Pazar
  adet: number
  tutar: number
  /** hafta bitti mi (bugün > Pazar) — bitmemiş hafta da listelenir, fatura kesilebilir */
  tamamlandi: boolean
}

/** Tamamlanmış, faturası kesilmemiş, tutarı olan (FATURA_BASLANGIC dâhil sonrası) işleri Pzt–Paz haftalarına toplar (eskiden yeniye). */
export function faturaDonemleri(
  kayitlar: { tarih: string; durum: string; fatura_kesildi?: boolean; kurus: number | null }[],
  bugunISO: string,
): FaturaDonemi[] {
  const m = new Map<string, FaturaDonemi>()
  for (const k of kayitlar) {
    if (k.durum !== 'TAMAMLANDI' || k.fatura_kesildi !== false || k.kurus === null) continue
    if (k.tarih < FATURA_BASLANGIC) continue // owner 2026-12-10: öncesi faturalanmaz
    const bas = haftaBaslangici(k.tarih)
    let d = m.get(bas)
    if (!d) {
      const bit = gunEkle(bas, 6)
      d = { bas, bit, adet: 0, tutar: 0, tamamlandi: bugunISO > bit }
      m.set(bas, d)
    }
    d.adet++
    d.tutar += k.kurus
  }
  return [...m.values()].sort((a, b) => a.bas.localeCompare(b.bas))
}

export type AlacakDurum = 'ODENDI' | 'ONAYDA' | 'GECIKTI' | 'ACIK'

export interface AylikAlacak {
  ay: string // YYYY-MM-01 (işin ayı)
  adet: number
  tutar: number
  /** tahsil edilip onaylandı (kasada) */
  tahsil: number
  /** tahsilat Onay'da bekliyor */
  onayda: number
  /** henüz tahsil edilmedi */
  kalan: number
  /** sonraki ayın vade günü; vade günü yoksa null */
  vade: string | null
  durum: AlacakDurum
}

/**
 * Borç hareketlerini (tur GELIR) işin ayına göre toplar; vade = bir sonraki
 * ayın vade günü. Genel ödeme hareketleri (tur GIDER) bir aya bağlı olmadığı
 * için dağıtılmaz — düzenli caride tahsilat "Tümünü Topla" ile borç bazında yapılır.
 */
export function aylikAlacak(
  hareketler: { tarih: string; tur: string; kurus: number; kasa_durumu: string }[],
  vadeGunu: number | null,
  bugunISO: string,
): AylikAlacak[] {
  const m = new Map<string, AylikAlacak>()
  for (const h of hareketler) {
    if (h.tur !== 'GELIR') continue
    const ay = `${h.tarih.slice(0, 7)}-01`
    let r = m.get(ay)
    if (!r) {
      let vade: string | null = null
      if (vadeGunu !== null) {
        const [y, mo] = ay.split('-').map(Number)
        const ny = mo === 12 ? y + 1 : y
        const nm = mo === 12 ? 1 : mo + 1
        vade = `${ny}-${String(nm).padStart(2, '0')}-${String(vadeGunu).padStart(2, '0')}`
      }
      r = { ay, adet: 0, tutar: 0, tahsil: 0, onayda: 0, kalan: 0, vade, durum: 'ACIK' }
      m.set(ay, r)
    }
    r.adet++
    r.tutar += h.kurus
    if (h.kasa_durumu === 'YANSIDI') r.tahsil += h.kurus
    else if (h.kasa_durumu === 'BEKLIYOR') r.onayda += h.kurus
    else r.kalan += h.kurus
  }
  for (const r of m.values()) {
    if (r.kalan > 0) r.durum = r.vade !== null && bugunISO > r.vade ? 'GECIKTI' : 'ACIK'
    else r.durum = r.onayda > 0 ? 'ONAYDA' : 'ODENDI'
  }
  return [...m.values()].sort((a, b) => b.ay.localeCompare(a.ay))
}
