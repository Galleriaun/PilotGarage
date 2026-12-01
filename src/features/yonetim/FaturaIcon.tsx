/** Fatura & KDV (066) simgesi — ayrı dosyada: FinansMenu ana pakette, ekran tembel yüklenir. */
export function FaturaIcon({ color = '#7C3AED', size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 2h9l5 5v15H6z" />
      <path d="M14 2v6h6" />
      <path d="M9 13h6M9 17h6" />
    </svg>
  )
}
