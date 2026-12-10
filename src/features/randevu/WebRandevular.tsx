import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../../app/providers/AuthProvider'
import { useBusiness } from '../../app/providers/BusinessProvider'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import { rpcErrorText } from '../../lib/errors'
import { formatCreatedStamp, istanbulTodayISO } from '../../lib/dates'
import { formatTL, numericStringToKurus } from '../../lib/money'
import { canSeeFinance } from '../../lib/rbac'
import { useKayitlar, usePaketler } from '../kayit/api'
import { ayEtiketi } from '../kayit/galeriAy'
import { EmptyState } from '../kayit/components'
import { CalendarBoxIcon, FormModal, ScreenHeader, modalFieldLabel, modalInputCls } from '../yonetim/shared'
import { useRandevuDurum, useRandevuKaydaDonustur, useWebRandevular } from './api'
import { kaynakOzeti } from './kaynakOzeti'
import {
  kaynakEtiketi,
  randevuFiltrele,
  telefonGoster,
  tercihMetni,
  type RandevuFiltre,
  type WebRandevu,
  type WebRandevuDurum,
} from './randevu'

const FILTRELER: { key: RandevuFiltre; label: string }[] = [
  { key: 'ACIK', label: 'Açık' },
  { key: 'GELDI', label: 'Kayda dönüşen' },
  { key: 'IPTAL', label: 'İptal' },
  { key: 'TUMU', label: 'Tümü' },
]

const DURUM_ETIKET: Record<WebRandevuDurum, { label: string; bg: string; fg: string }> = {
  YENI: { label: 'Yeni', bg: '#C62828', fg: '#fff' },
  ARANDI: { label: 'Arandı', bg: '#2A5BD7', fg: '#fff' },
  GELDI: { label: 'Kayıt açıldı', bg: '#15803D', fg: '#fff' },
  IPTAL: { label: 'İptal', bg: '#9A9A9A', fg: '#fff' },
}

/** Bu ayın web randevuları kaynağa göre: randevu → kayıt → ciro (finans rolleri). */
function KaynakKarti({ randevular, businessId }: { randevular: WebRandevu[]; businessId: string }) {
  const { data: kayitlar = [] } = useKayitlar(businessId)
  const ay = istanbulTodayISO().slice(0, 7)
  const satirlar = useMemo(() => {
    const kurus = new Map<string, number>()
    for (const k of kayitlar) {
      const v = k.tutar ?? k.paket?.price
      if (v != null) kurus.set(k.id, numericStringToKurus(v))
    }
    return kaynakOzeti(randevular, kurus, ay)
  }, [randevular, kayitlar, ay])
  if (satirlar.length === 0) return null
  return (
    <div className="mx-6 mb-3 rounded-[16px] bg-card px-4 py-[8px]">
      <div className="pb-[4px] pt-[4px] text-[11px] font-bold tracking-[0.5px] text-faint">
        {ayEtiketi(ay).toLocaleUpperCase('tr-TR')} · KAYNAKLAR
      </div>
      {satirlar.map((s) => (
        <div key={s.kaynak} className="flex items-center justify-between gap-3 py-[7px] text-[13px]">
          <span className="min-w-0 truncate font-semibold text-ink">{s.kaynak}</span>
          <span className="shrink-0 text-muted">
            {s.randevu} randevu · {s.kayit} kayıt · <span className="font-semibold text-ink">{formatTL(s.kurus)}</span>
          </span>
        </div>
      ))}
      <p className="pb-[4px] text-[11.5px] leading-snug text-faint">
        Reklamdan telefonla gelenler burada yok; Google Ads'te ölçülüyor.
      </p>
    </div>
  )
}

/** 071: web sitesinden gelen online randevular — her rol görür (kayıt kapsamı). */
export default function WebRandevular() {
  const navigate = useNavigate()
  const { activeBusiness } = useBusiness()
  const { profile } = useAuth()
  const isFinance = canSeeFinance(profile?.role ?? null)
  const businessId = activeBusiness?.id ?? ''
  const { data: randevular = [], isPending, error } = useWebRandevular(businessId)
  const { data: paketler = [] } = usePaketler(businessId)
  const durum = useRandevuDurum()
  const donustur = useRandevuKaydaDonustur()

  const [filtre, setFiltre] = useState<RandevuFiltre>('ACIK')
  const [iptal, setIptal] = useState<WebRandevu | null>(null)
  const [iptalHata, setIptalHata] = useState('')
  const [donusen, setDonusen] = useState<WebRandevu | null>(null)
  const [plaka, setPlaka] = useState('')
  const [paketId, setPaketId] = useState('')
  const [donusHata, setDonusHata] = useState('')

  const liste = useMemo(() => randevuFiltrele(randevular, filtre), [randevular, filtre])

  function donusturAc(r: WebRandevu) {
    setDonusen(r)
    setPlaka(r.plaka)
    // sitedeki paket adı uygulamadaki bir paketle aynıysa önceden seç
    const eslesen = paketler.find(
      (p) => p.name.toLocaleLowerCase('tr-TR') === r.paket.toLocaleLowerCase('tr-TR'),
    )
    setPaketId(eslesen?.id ?? '')
    setDonusHata('')
  }

  async function donusturOnayla() {
    if (!donusen) return
    if (!plaka.trim()) {
      setDonusHata('Plaka girin.')
      return
    }
    try {
      const kayitId = await donustur.mutateAsync({
        id: donusen.id,
        plaka: plaka.trim(),
        paketId: paketId || null,
      })
      setDonusen(null)
      void navigate(`/kayit/${kayitId}`)
    } catch (e) {
      setDonusHata(rpcErrorText(e, 'Kayıt açılamadı. Tekrar deneyin.'))
    }
  }

  async function iptalOnayla() {
    if (!iptal) return
    try {
      await durum.mutateAsync({ id: iptal.id, durum: 'IPTAL' })
      setIptal(null)
    } catch (e) {
      setIptalHata(rpcErrorText(e, 'Güncellenemedi. Tekrar deneyin.'))
    }
  }

  return (
    <div className="screen-forward">
      <ScreenHeader title="Web randevuları" icon={<CalendarBoxIcon />} iconBg="#FFF4E5" />

      {isFinance && !isPending && !error && <KaynakKarti randevular={randevular} businessId={businessId} />}

      <div className="flex gap-2 overflow-x-auto px-6">
        {FILTRELER.map((f) => {
          const selected = filtre === f.key
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFiltre(f.key)}
              className="shrink-0 cursor-pointer whitespace-nowrap rounded-[20px] px-[14px] py-2 text-[13px] font-semibold"
              style={{
                background: selected ? 'var(--seg-on)' : 'var(--seg)',
                color: selected ? 'var(--seg-fg-on)' : 'var(--seg-fg)',
              }}
            >
              {f.label}
            </button>
          )
        })}
      </div>

      {isPending ? (
        <div className="flex justify-center py-14">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-divider border-t-ink" />
        </div>
      ) : error ? (
        <p className="px-6 py-10 text-center text-sm text-danger">
          Randevular yüklenemedi. İnternet bağlantınızı kontrol edin.
        </p>
      ) : liste.length === 0 ? (
        <EmptyState
          title={filtre === 'ACIK' ? 'Açık randevu yok' : 'Randevu yok'}
          subtitle="Web sitesinden gelen randevular burada görünür."
        />
      ) : (
        <div className="flex flex-col gap-3 px-6 pt-[14px]">
          {liste.map((r) => {
            const etiket = DURUM_ETIKET[r.durum]
            const kaynak = kaynakEtiketi(r.kaynak)
            const acik = r.durum === 'YENI' || r.durum === 'ARANDI'
            return (
              <div key={r.id} className="rounded-[16px] bg-card px-4 py-4">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-ink">{r.ad_soyad}</div>
                    <div className="mt-[2px] text-[13px] font-semibold text-ink">
                      {tercihMetni(r.tercih_tarih, r.tercih_saat)}
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded-[8px] px-2 py-[3px] text-[11px] font-bold"
                    style={{ background: etiket.bg, color: etiket.fg }}
                  >
                    {etiket.label}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
                  {r.plaka && <span>{r.plaka}</span>}
                  {r.arac && <span>{r.arac}</span>}
                  {r.paket && (
                    <span className="rounded-[6px] bg-field px-[7px] py-[1px] text-[10.5px] font-semibold text-soft">
                      {r.paket}
                    </span>
                  )}
                  {kaynak && (
                    <span className="rounded-[6px] bg-field px-[7px] py-[1px] text-[10.5px] font-semibold text-soft">
                      {kaynak}
                    </span>
                  )}
                </div>
                {r.notu && <p className="mt-2 text-[13px] leading-relaxed text-soft">{r.notu}</p>}
                <div className="mt-2 text-[11px] text-faint">Başvuru: {formatCreatedStamp(r.created_at)}</div>

                <div className="mt-3 flex flex-wrap gap-2">
                  <a
                    href={`tel:0${r.telefon}`}
                    className="pressable rounded-[10px] bg-ink px-3 py-2 text-[13px] font-semibold text-white"
                  >
                    {telefonGoster(r.telefon)}
                  </a>
                  <a
                    href={`https://wa.me/90${r.telefon}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="pressable rounded-[10px] bg-[#187a42] px-3 py-2 text-[13px] font-semibold text-white"
                  >
                    WhatsApp
                  </a>
                  {acik && (
                    <>
                      {r.durum === 'YENI' && (
                        <button
                          type="button"
                          disabled={durum.isPending}
                          onClick={() => durum.mutate({ id: r.id, durum: 'ARANDI' })}
                          className="pressable cursor-pointer rounded-[10px] bg-field px-3 py-2 text-[13px] font-semibold text-ink disabled:opacity-60"
                        >
                          Arandı
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => donusturAc(r)}
                        className="pressable cursor-pointer rounded-[10px] bg-danger px-3 py-2 text-[13px] font-semibold text-white"
                      >
                        Kayda dönüştür
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIptal(r)
                          setIptalHata('')
                        }}
                        className="pressable cursor-pointer rounded-[10px] bg-field px-3 py-2 text-[13px] font-semibold text-soft"
                      >
                        İptal
                      </button>
                    </>
                  )}
                  {r.kayit_id && (
                    <button
                      type="button"
                      onClick={() => void navigate(`/kayit/${r.kayit_id}`)}
                      className="pressable cursor-pointer rounded-[10px] bg-field px-3 py-2 text-[13px] font-semibold text-ink"
                    >
                      Kayda git
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
      <div className="h-6" />

      <FormModal
        open={donusen !== null}
        title="Kayda dönüştür"
        error={donusHata}
        busy={donustur.isPending}
        confirmLabel="Kayıt aç"
        onConfirm={() => void donusturOnayla()}
        onClose={() => setDonusen(null)}
      >
        <p className="mb-3 text-[13px] leading-relaxed text-muted">
          {donusen?.ad_soyad} için aktif bir ekspertiz kaydı açılır. Ücret ve ödeme kaydın kendisinde,
          her zamanki gibi girilir.
        </p>
        <div className={modalFieldLabel}>Plaka</div>
        <input
          className={`${modalInputCls} mb-3 uppercase`}
          value={plaka}
          onChange={(e) => setPlaka(e.target.value)}
          placeholder="35 ABC 123"
          maxLength={15}
        />
        <div className={modalFieldLabel}>Paket</div>
        <select className={modalInputCls} value={paketId} onChange={(e) => setPaketId(e.target.value)}>
          <option value="">Seçilmedi</option>
          {paketler.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {donusen?.paket && (
          <p className="mt-2 text-[12px] text-faint">Sitede seçilen: {donusen.paket}</p>
        )}
      </FormModal>

      <ConfirmDialog
        open={iptal !== null}
        title="Randevuyu iptal et"
        message={`${iptal?.ad_soyad ?? ''} randevusu iptal edilsin mi?`}
        confirmLabel="İptal et"
        danger
        busy={durum.isPending}
        error={iptalHata}
        onConfirm={() => void iptalOnayla()}
        onCancel={() => setIptal(null)}
      />
    </div>
  )
}
