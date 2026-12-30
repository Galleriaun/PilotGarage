// Cari borcundaki aracın marka/modeli (077). Elle girilen borçta hareketin
// kendi alanı; kayıttan doğan borçta (068) kaydın güncel bilgisi geçerlidir.

interface AracBilgi {
  marka?: string | null
  model?: string | null
}

export interface AracHareket extends AracBilgi {
  tur: string
  tekrar_kural_id: string | null
  kayit_id?: string | null
  kayit?: AracBilgi | null
}

export function aracAdi(h: AracHareket): string {
  const k = h.kayit_id ? h.kayit : h
  return [k?.marka, k?.model]
    .map((s) => (s ?? '').trim())
    .filter(Boolean)
    .join(' ')
}

/** Kayıttan doğan borç kayıt ekranında düzenlenir; aylık tekrar borcu araç değildir. */
export function aracDuzenlenebilir(h: AracHareket): boolean {
  return h.tur === 'GELIR' && !h.kayit_id && !h.tekrar_kural_id
}
