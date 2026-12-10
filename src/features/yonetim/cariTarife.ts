// Cari iş başı ücreti (072): carinin sabit fiyatı (Borusan 2.100, Has ve
// Galeri Fatih 4.000 TL). Yeni Kayıt'ta cari seçilince tutar alanına gelir;
// yanlış fiyat girilmesini azaltır. Para sunucuda NUMERIC(12,2), burada kuruş.
import { kurusToInput, kurusToNumericString, numericStringToKurus, parseTLToKurus } from '../../lib/money.ts'

export type TarifeSonuc = { ok: true; numeric: string | null } | { ok: false; error: string }

export function tarifeGirdisi(input: string): TarifeSonuc {
  if (!input.trim()) return { ok: true, numeric: null }
  const kurus = parseTLToKurus(input)
  if (kurus == null || kurus <= 0) return { ok: false, error: 'Geçerli bir ücret girin (örn. 2.100).' }
  return { ok: true, numeric: kurusToNumericString(kurus) }
}

export function tarifeTutarInput(birim: string | null | undefined): string | null {
  return birim == null ? null : kurusToInput(numericStringToKurus(birim))
}
