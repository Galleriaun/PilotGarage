import { useMemo, useState } from 'react'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { formatDateDots, istanbulTodayISO } from '../../lib/dates'
import { formatTL } from '../../lib/money'
import { CalendarBoxIcon, ScreenHeader } from '../yonetim/shared'
import { useKayitlar } from './api'
import { gunsonuMetni, gunsonuOzeti } from './gunsonu'

function gunKaydir(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const satir = 'flex items-center justify-between gap-3 py-[8px] text-[13.5px]'

/** Günsonu: günün araç/tahsilat/cari özeti ve WhatsApp'a gönderme (finans rolleri). */
export default function Gunsonu() {
  const { activeBusiness } = useBusiness()
  const businessId = activeBusiness?.id ?? ''
  const { data: kayitlar = [], isPending, isError } = useKayitlar(businessId)
  const bugun = istanbulTodayISO()
  const [gun, setGun] = useState(bugun)
  const o = useMemo(() => gunsonuOzeti(kayitlar, gun), [kayitlar, gun])
  const sube = activeBusiness?.code === 'SERVIS' ? 'Bornova Otogar' : (activeBusiness?.name ?? '')
  const metin = gunsonuMetni(o, gun, sube)
  const ok =
    'pressable flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] bg-field text-[18px] font-semibold text-ink disabled:cursor-default disabled:opacity-30'

  return (
    <div className="screen-forward">
      <ScreenHeader title="Günsonu" icon={<CalendarBoxIcon />} iconBg="#FFF4E5" />
      <div className="flex items-center gap-2 px-6">
        <button type="button" aria-label="Önceki gün" className={ok} onClick={() => setGun(gunKaydir(gun, -1))}>
          ‹
        </button>
        <div className="flex-1 text-center text-[16px] font-bold text-ink">
          {gun === bugun ? 'Bugün' : formatDateDots(gun)}
        </div>
        <button
          type="button"
          aria-label="Sonraki gün"
          className={ok}
          disabled={gun >= bugun}
          onClick={() => setGun(gunKaydir(gun, 1))}
        >
          ›
        </button>
      </div>

      {isPending ? (
        <div className="flex justify-center py-14">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-divider border-t-ink" />
        </div>
      ) : isError ? (
        <p className="px-6 py-10 text-center text-sm text-danger">Kayıtlar yüklenemedi.</p>
      ) : (
        <div className="flex flex-col gap-3 px-6 pt-4">
          <div className="grid grid-cols-2 gap-[10px]">
            <div className="rounded-[16px] bg-card px-[14px] py-[14px]">
              <div className="text-[24px] font-bold text-ink">{o.arac}</div>
              <div className="text-[12.5px] text-muted">
                Araç{o.devamEden > 0 && ` · ${o.devamEden} devam ediyor`}
              </div>
            </div>
            <div className="rounded-[16px] bg-card px-[14px] py-[14px]">
              <div className="truncate text-[24px] font-bold text-ink">{formatTL(o.toplam)}</div>
              <div className="text-[12.5px] text-muted">Genel toplam{o.bedelsiz > 0 && ` · ${o.bedelsiz} bedelsiz`}</div>
            </div>
          </div>

          <div className="divide-y divide-divider rounded-[16px] bg-card px-4 py-[4px]">
            {(
              [
                ['Nakit', o.pesin.NAKIT],
                ['Kredi Kartı', o.pesin.KREDI_KARTI],
                ['Havale', o.pesin.HAVALE],
                ['Yöntemi girilmemiş', o.pesin.BELIRSIZ],
              ] as const
            )
              .filter(([, v]) => v > 0)
              .map(([ad, v]) => (
                <div key={ad} className={satir}>
                  <span className="text-muted">{ad}</span>
                  <span className="font-semibold text-ink">{formatTL(v)}</span>
                </div>
              ))}
            <div className={satir}>
              <span className="font-semibold text-ink">Peşin toplam</span>
              <span className="font-bold text-ink">{formatTL(o.pesinToplam)}</span>
            </div>
            {o.cari.map((c) => (
              <div key={c.ad} className={satir}>
                <span className="min-w-0 truncate text-muted">{c.ad} (cari)</span>
                <span className="shrink-0 text-muted">
                  {c.adet} iş · <span className="font-semibold text-ink">{formatTL(c.kurus)}</span>
                </span>
              </div>
            ))}
          </div>

          {o.paketler.length > 0 && (
            <div className="rounded-[16px] bg-card px-4 py-[10px] text-[13px] text-muted">
              {o.paketler.map((p) => `${p.ad} ${p.adet}`).join(' · ')}
            </div>
          )}

          <a
            href={`https://wa.me/?text=${encodeURIComponent(metin)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="pressable mt-1 block rounded-[14px] py-[14px] text-center text-[15px] font-semibold text-white"
            style={{ background: '#25D366' }}
          >
            WhatsApp'a gönder
          </a>
          <p className="text-center text-[12px] leading-snug text-faint">
            Yalnızca tamamlanan işler ciroya girer. Kasa ve onay akışı değişmez.
          </p>
        </div>
      )}
      <div className="h-8" />
    </div>
  )
}
