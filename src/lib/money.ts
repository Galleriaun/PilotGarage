// Money convention (ARCHITECTURE.md §6): NUMERIC(12,2) on the server,
// integer kuruş on the client. All arithmetic stays in integer kuruş —
// floats are only ever produced for display formatting.

const wholeTL = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 })
const centTL = new Intl.NumberFormat('tr-TR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** 4825000 kuruş -> "48.250 ₺" · 4200055 kuruş -> "42.000,55 ₺" · -4825000 -> "-48.250 ₺"
 *  (owner request 2026-07-12: the ₺ symbol trails the amount). */
export function formatTL(kurus: number, opts: { decimals?: 0 | 2 } = {}): string {
  const sign = kurus < 0 ? '-' : ''
  const abs = Math.abs(kurus)
  const decimals = opts.decimals ?? (abs % 100 === 0 ? 0 : 2)
  const formatter = decimals === 0 ? wholeTL : centTL
  return `${sign}${formatter.format(abs / 100)} ₺`
}

/**
 * Parses user input to integer kuruş. Accepted:
 *  - plain: "850", "1250,50", "1250.50" (dot or comma decimal, ≤ 2 digits)
 *  - tr-TR grouped: "10.000", "10.000,50", "1.234.567,89" — dots are thousands
 *    separators ONLY in 3-digit groups, decimals then need a comma.
 * "10.00" stays a decimal (2 digits after the dot); "10,000" (English
 * grouping) is ambiguous and rejected. Returns null on anything else.
 */
export function parseTLToKurus(input: string): number | null {
  const cleaned = input.replace(/[₺\s]/g, '')
  if (!cleaned) return null
  let wholeDigits: string
  let fracDigits: string | undefined
  const plain = /^(\d{1,10})(?:[.,](\d{1,2}))?$/.exec(cleaned)
  const grouped = plain ? null : /^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(cleaned)
  if (plain) {
    wholeDigits = plain[1]
    fracDigits = plain[2]
  } else if (grouped) {
    wholeDigits = grouped[1].replace(/\./g, '')
    fracDigits = grouped[2]
    if (wholeDigits.length > 10) return null
  } else {
    return null
  }
  const whole = Number(wholeDigits)
  const frac = fracDigits ? Number(fracDigits.padEnd(2, '0')) : 0
  return whole * 100 + frac
}

/** Integer kuruş -> "1234.56" string for NUMERIC RPC/insert params. No float math. */
export function kurusToNumericString(kurus: number): string {
  const sign = kurus < 0 ? '-' : ''
  const abs = Math.abs(kurus)
  const whole = Math.floor(abs / 100)
  const frac = abs % 100
  return `${sign}${whole}.${frac.toString().padStart(2, '0')}`
}

/** Integer kuruş -> editable input string ("850" / "1250,50"). */
export function kurusToInput(kurus: number): string {
  return kurus % 100 === 0
    ? String(Math.floor(kurus / 100))
    : kurusToNumericString(kurus).replace('.', ',')
}

/** "1234.56" NUMERIC string from PostgREST -> integer kuruş. */
export function numericStringToKurus(value: string | number): number {
  const s = String(value)
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s)
  if (!match) {
    throw new Error(`Geçersiz tutar: ${s}`)
  }
  const sign = match[1] === '-' ? -1 : 1
  const whole = Number(match[2])
  const frac = match[3] ? Number(match[3].padEnd(2, '0')) : 0
  return sign * (whole * 100 + frac)
}
