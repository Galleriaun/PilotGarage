/**
 * Şirket evrakları (073) — saf mantık: tür listesi, dosya kontrolü,
 * depolama yolu, geçerlilik ve ekrandaki gruplama.
 * Tür kodları DB'deki check listesiyle birebir aynı olmalı.
 */

export const EVRAK_TURLERI = [
  { kod: 'VEKALETNAME', etiket: 'Vekâletname' },
  { kod: 'IMZA_SIRKULERI', etiket: 'İmza Sirküleri' },
  { kod: 'VERGI_LEVHASI', etiket: 'Vergi Levhası' },
  { kod: 'TICARET_SICIL_GAZETESI', etiket: 'Ticaret Sicil Gazetesi' },
  { kod: 'FAALIYET_BELGESI', etiket: 'Faaliyet Belgesi' },
  { kod: 'KIMLIK', etiket: 'Kimlik' },
  { kod: 'DIGER', etiket: 'Diğer' },
] as const

export type EvrakTur = (typeof EVRAK_TURLERI)[number]['kod']

export function turEtiketi(kod: string): string {
  return EVRAK_TURLERI.find((t) => t.kod === kod)?.etiket ?? 'Diğer'
}

/** Bucket sınırıyla aynı (073: file_size_limit). */
export const EVRAK_MAX_BAYT = 20 * 1024 * 1024

const UZANTI_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
}

export type DosyaSonuc = { ok: true; uzanti: 'pdf' | 'jpg' | 'png' } | { ok: false; hata: string }

export function dosyaKontrol(f: { name: string; type: string; size: number }): DosyaSonuc {
  const ext = (f.name.split('.').pop() ?? '').toLowerCase()
  const beklenen = UZANTI_MIME[ext]
  if (!beklenen || (f.type !== '' && f.type !== beklenen)) {
    return { ok: false, hata: 'Yalnızca PDF, JPG veya PNG yüklenebilir.' }
  }
  if (f.size <= 0) return { ok: false, hata: 'Dosya boş.' }
  if (f.size > EVRAK_MAX_BAYT) return { ok: false, hata: 'Dosya 20 MB’tan büyük olamaz.' }
  return { ok: true, uzanti: ext === 'jpeg' ? 'jpg' : (ext as 'pdf' | 'jpg' | 'png') }
}

export function mimeOf(uzanti: 'pdf' | 'jpg' | 'png'): string {
  return UZANTI_MIME[uzanti]
}

/** {sirket_id}/{uuid}.{uzantı} — kullanıcının dosya adı yola hiç girmez. */
export function evrakYolu(sirketId: string, id: string, uzanti: string): string {
  return `${sirketId}/${id}.${uzanti}`
}

export type Gecerlilik = 'GECERLI' | 'YAKINDA' | 'DOLDU'

/** Bitiş tarihi (vekâlet vb.) — 30 gün ve daha az kala "YAKINDA". Tarihler YYYY-MM-DD. */
export function gecerlilik(bitis: string | null, bugun: string): Gecerlilik | null {
  if (!bitis) return null
  if (bitis < bugun) return 'DOLDU'
  const gun = (Date.parse(`${bitis}T00:00:00Z`) - Date.parse(`${bugun}T00:00:00Z`)) / 86_400_000
  return gun <= 30 ? 'YAKINDA' : 'GECERLI'
}

interface Siralanabilir {
  tur: string
  belge_tarihi: string | null
  created_at: string
}

export interface EvrakGrubu<T> {
  tur: EvrakTur
  etiket: string
  evraklar: T[]
}

/** Tür sırasına göre gruplar; grup içinde en yeni belge (belge tarihi, yoksa yükleme) üstte. */
export function turaGoreGrupla<T extends Siralanabilir>(evraklar: T[]): EvrakGrubu<T>[] {
  const anahtar = (e: T) => e.belge_tarihi ?? e.created_at.slice(0, 10)
  return EVRAK_TURLERI.map(({ kod, etiket }) => ({
    tur: kod,
    etiket,
    evraklar: evraklar
      .filter((e) => (EVRAK_TURLERI.some((t) => t.kod === e.tur) ? e.tur === kod : kod === 'DIGER'))
      .sort((a, b) => anahtar(b).localeCompare(anahtar(a)) || b.created_at.localeCompare(a.created_at)),
  })).filter((g) => g.evraklar.length > 0)
}
