import { useNavigate } from 'react-router'
import { formatDateDots, istanbulTodayISO } from '../../lib/dates'
import { useBitisliEvraklar } from './api'
import { turEtiketi, uyarilacakEvraklar } from './evrak'

/**
 * Belge takibi (075): süresi dolmuş ya da 30 gün içinde dolacak şirket
 * evrakı varsa Yönetici ana ekranında görünür; yoksa hiç yer kaplamaz.
 */
export function EvrakUyariKarti() {
  const navigate = useNavigate()
  const { data = [] } = useBitisliEvraklar()
  const uyarilar = uyarilacakEvraklar(data, istanbulTodayISO())
  if (uyarilar.length === 0) return null
  const dolan = uyarilar.filter((u) => u.durum === 'DOLDU').length
  return (
    <div className="px-6 pt-[10px]">
      <button
        type="button"
        onClick={() => void navigate('/yonetim/evraklar')}
        className="pressable flex w-full cursor-pointer items-center gap-3 rounded-[16px] bg-card px-4 py-[14px] text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink">Belge süresi</span>
          {uyarilar.slice(0, 3).map(({ evrak, durum, kalanGun }) => (
            <span key={evrak.id} className="block truncate text-[12px] text-muted">
              {evrak.sirket?.kisa_ad ?? ''} {turEtiketi(evrak.tur)}:{' '}
              <span style={{ color: durum === 'DOLDU' ? 'var(--color-danger)' : undefined, fontWeight: durum === 'DOLDU' ? 700 : undefined }}>
                {durum === 'DOLDU'
                  ? `${formatDateDots(evrak.gecerlilik_bitis ?? '')} doldu`
                  : `${kalanGun === 0 ? 'bugün' : `${kalanGun} gün içinde`} doluyor`}
              </span>
            </span>
          ))}
          {uyarilar.length > 3 && <span className="block text-[12px] text-muted">+{uyarilar.length - 3} belge daha</span>}
        </span>
        <span className="flex h-6 min-w-6 items-center justify-center rounded-full px-2 text-[12px] font-bold text-white" style={{ background: dolan > 0 ? 'var(--color-danger)' : 'var(--color-warn)' }}>
          {uyarilar.length}
        </span>
        <svg width="9" height="16" viewBox="0 0 9 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-faint">
          <polyline points="1 1 8 8 1 15" />
        </svg>
      </button>
    </div>
  )
}
