import { useNavigate } from 'react-router'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { useWebRandevular } from './api'
import { bekleyenSayisi } from './randevu'

/** Ana ekrandaki "Web randevuları" girişi (071). Randevular yalnızca
 *  SERVIS'e (PilotGarage) düşer; diğer işletmede kart görünmez. */
export function WebRandevuKarti() {
  const navigate = useNavigate()
  const { activeBusiness } = useBusiness()
  const servis = activeBusiness?.code === 'SERVIS'
  const { data = [], isError } = useWebRandevular(servis ? (activeBusiness?.id ?? '') : '')
  if (!servis) return null
  const yeni = bekleyenSayisi(data)
  return (
    <div className="px-6 pt-[14px]">
      <button
        type="button"
        onClick={() => void navigate('/randevular')}
        className="pressable flex w-full cursor-pointer items-center gap-3 rounded-[16px] bg-card px-4 py-[14px] text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink">Web randevuları</span>
          <span className="block text-[12px] text-muted">
            {isError ? 'Yüklenemedi' : yeni > 0 ? `${yeni} yeni randevu` : 'Yeni randevu yok'}
          </span>
        </span>
        {yeni > 0 && (
          <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-danger px-2 text-[12px] font-bold text-white">
            {yeni}
          </span>
        )}
        <svg width="9" height="16" viewBox="0 0 9 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-faint">
          <polyline points="1 1 8 8 1 15" />
        </svg>
      </button>
    </div>
  )
}
