import { useNavigate } from 'react-router'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { istanbulTodayISO } from '../../lib/dates'
import { useSikayetler } from './api'
import { acikSayisi, kalanGun } from './sikayet'

/** Ana ekrandaki "Şikayet / itiraz" girişi (073): açık ve süresi geçen sayısı. */
export function SikayetKarti() {
  const navigate = useNavigate()
  const { activeBusiness } = useBusiness()
  const { data = [], isError } = useSikayetler(activeBusiness?.id ?? '')
  const acik = acikSayisi(data)
  const bugun = istanbulTodayISO()
  const geciken = data.filter((s) => s.durum === 'ACIK' && kalanGun(s.son_tarih, bugun) < 0).length
  return (
    <div className="px-6 pt-[14px]">
      <button
        type="button"
        onClick={() => void navigate('/sikayetler')}
        className="pressable flex w-full cursor-pointer items-center gap-3 rounded-[16px] bg-card px-4 py-[14px] text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink">Şikayet / itiraz</span>
          <span className="block text-[12px] text-muted">
            {isError
              ? 'Yüklenemedi'
              : acik === 0
                ? 'Açık şikayet yok'
                : `${acik} açık${geciken > 0 ? ` · ${geciken} süresi geçti` : ''}`}
          </span>
        </span>
        {acik > 0 && (
          <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-danger px-2 text-[12px] font-bold text-white">
            {acik}
          </span>
        )}
        <svg width="9" height="16" viewBox="0 0 9 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-faint">
          <polyline points="1 1 8 8 1 15" />
        </svg>
      </button>
    </div>
  )
}
