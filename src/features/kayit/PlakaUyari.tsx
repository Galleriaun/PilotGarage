import { useMemo } from 'react'
import { formatDateDots } from '../../lib/dates'
import { useKayitlar } from './api'
import { benzerPlakalar, plakaGecerli, plakaNormalize } from './plaka'

/**
 * Plaka alanının altında: TR biçimine uymayan plaka ve son 30 gündeki aynı /
 * tek harf farklı plakalar. Kaydı engellemez (yabancı plaka, aynı aracın
 * ikinci işi olabilir), yalnızca dikkat çeker.
 */
export function PlakaUyari({
  businessId,
  plaka,
  tarih,
  haricId,
}: {
  businessId: string
  plaka: string
  tarih: string
  haricId?: string
}) {
  const { data: kayitlar = [] } = useKayitlar(businessId)
  const norm = plakaNormalize(plaka)
  const benzer = useMemo(
    () => benzerPlakalar(norm, tarih, kayitlar, haricId).slice(0, 3),
    [norm, tarih, kayitlar, haricId],
  )
  const bicimHatali = norm.length >= 5 && !plakaGecerli(norm)
  if (!bicimHatali && benzer.length === 0) return null
  return (
    <div className="mt-[6px] flex flex-col gap-[3px] text-[12.5px] leading-snug" style={{ color: '#A16207' }}>
      {bicimHatali && <span>Plaka biçimi alışılmadık (örnek: 35 ABC 123). Doğruysa devam edebilirsiniz.</span>}
      {benzer.map((b) => (
        <span key={b.id}>
          {b.ayni ? 'Bu plaka zaten kayıtlı' : 'Benzer plaka var'}: <b>{b.plaka}</b> · {formatDateDots(b.tarih)}
          {b.musteri_adi ? ` · ${b.musteri_adi}` : ''}
        </span>
      ))}
    </div>
  )
}
