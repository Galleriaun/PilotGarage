import { useNavigate } from 'react-router'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { BellButton, TrashHeaderButton } from '../settings/HeaderButtons'
import { GearIcon, SwapIcon } from './icons'

/** Yönetici/Muhasebe ana ekranlarının mobil başlığı (masaüstünde üst çubuk var). */
export function HomeHeader() {
  const navigate = useNavigate()
  const { activeBusiness, businesses } = useBusiness()
  return (
    <div className="flex items-center gap-[10px] px-6 pt-[14px] md:hidden">
      <span className="text-[19px] font-bold text-ink">{activeBusiness?.name ?? ''}</span>
      {businesses.length > 1 && (
        <button
          type="button"
          onClick={() => void navigate('/isletme-sec')}
          aria-label="İşletme değiştir"
          className="pressable flex h-8 w-8 cursor-pointer items-center justify-center rounded-[10px] bg-field"
        >
          <SwapIcon size={14} />
        </button>
      )}
      <div className="flex-1" />
      <TrashHeaderButton />
      <BellButton />
      <button
        type="button"
        aria-label="Ayarlar"
        onClick={() => void navigate('/ayarlar')}
        className="flex h-8 w-8 cursor-pointer items-center justify-center"
      >
        <GearIcon />
      </button>
    </div>
  )
}
