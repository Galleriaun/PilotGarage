import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useAuth } from '../../app/providers/AuthProvider'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { rpcErrorText } from '../../lib/errors'
import { formatCreatedStamp, formatDateDots, istanbulTodayISO } from '../../lib/dates'
import { canSeeFinance } from '../../lib/rbac'
import { EmptyState } from '../kayit/components'
import { FormModal, ScreenHeader, modalFieldLabel, modalInputCls } from '../yonetim/shared'
import { useSikayetEkle, useSikayetKapat, useSikayetler, type SikayetSatir } from './api'
import { KANAL_ETIKET, sikayetDurumu, sikayetSirala, type SikayetKanal, type SikayetTon } from './sikayet'

type Filtre = 'ACIK' | 'COZULDU' | 'TUMU'
const FILTRELER: { key: Filtre; label: string }[] = [
  { key: 'ACIK', label: 'Açık' },
  { key: 'COZULDU', label: 'Çözülen' },
  { key: 'TUMU', label: 'Tümü' },
]

const TON_RENK: Record<SikayetTon, { bg: string; fg: string }> = {
  acik: { bg: '#FFF4E5', fg: '#B45309' },
  acil: { bg: '#C62828', fg: '#fff' },
  gecikti: { bg: '#C62828', fg: '#fff' },
  kapali: { bg: '#15803D', fg: '#fff' },
}

function UyariIcon({ color = '#C62828', size = 20 }: { color?: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <line x1="12" y1="7" x2="12" y2="11" />
      <line x1="12" y1="14" x2="12.01" y2="14" />
    </svg>
  )
}

/** 073: müşteri şikayet / itirazları. Herkes açar; finans çözüm notuyla kapatır.
 *  Para hareketi yok: iade gerekiyorsa normal gider akışından (Onay) geçer. */
export default function Sikayetler() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { activeBusiness } = useBusiness()
  const { profile } = useAuth()
  const isFinance = canSeeFinance(profile?.role ?? null)
  const businessId = activeBusiness?.id ?? ''
  const { data = [], isPending, error } = useSikayetler(businessId)
  const ekle = useSikayetEkle()
  const kapat = useSikayetKapat()
  const bugun = istanbulTodayISO()

  const [filtre, setFiltre] = useState<Filtre>('ACIK')
  const kayitParam = params.get('kayit')
  const [formAcik, setFormAcik] = useState(kayitParam !== null)
  const [kanal, setKanal] = useState<SikayetKanal>('TELEFON')
  const [konu, setKonu] = useState('')
  const [formHata, setFormHata] = useState('')
  const [kapatilan, setKapatilan] = useState<SikayetSatir | null>(null)
  const [cozum, setCozum] = useState('')
  const [kapatHata, setKapatHata] = useState('')

  const liste = useMemo(
    () => sikayetSirala(data.filter((s) => filtre === 'TUMU' || s.durum === filtre)) as SikayetSatir[],
    [data, filtre],
  )

  function formKapat() {
    setFormAcik(false)
    if (kayitParam) setParams({}, { replace: true })
  }

  async function kaydet() {
    if (!konu.trim()) {
      setFormHata('Şikayeti kısaca yazın.')
      return
    }
    try {
      await ekle.mutateAsync({ businessId, kayitId: kayitParam, kanal, konu })
      setKonu('')
      setFormHata('')
      setFiltre('ACIK')
      formKapat()
    } catch (e) {
      setFormHata(rpcErrorText(e, 'Kaydedilemedi. Tekrar deneyin.'))
    }
  }

  async function kapatOnayla() {
    if (!kapatilan) return
    if (!cozum.trim()) {
      setKapatHata('Ne yapıldığını yazın (ör. dyno çıktısı gönderildi, 500 TL iade).')
      return
    }
    try {
      await kapat.mutateAsync({ id: kapatilan.id, cozum })
      setKapatilan(null)
    } catch (e) {
      setKapatHata(rpcErrorText(e, 'Kapatılamadı. Tekrar deneyin.'))
    }
  }

  return (
    <div className="screen-forward">
      <ScreenHeader
        title="Şikayet / itiraz"
        icon={<UyariIcon />}
        iconBg="#FDECEC"
        onAdd={() => {
          setFormHata('')
          setFormAcik(true)
        }}
      />

      <p className="px-6 pb-3 text-[12.5px] leading-snug text-muted">
        Her itiraza 3 gün içinde yazılı cevap verilir. Kapatmak için ne yapıldığını yazın.
      </p>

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
          Şikayetler yüklenemedi. İnternet bağlantınızı kontrol edin.
        </p>
      ) : liste.length === 0 ? (
        <EmptyState
          title={filtre === 'ACIK' ? 'Açık şikayet yok' : 'Kayıt yok'}
          subtitle="Müşteri itirazlarını buraya yazın; süresi ve çözümü takip edilir."
        />
      ) : (
        <div className="flex flex-col gap-3 px-6 pt-[14px]">
          {liste.map((s) => {
            const d = sikayetDurumu(s, bugun)
            const renk = TON_RENK[d.ton]
            return (
              <div key={s.id} className="rounded-[16px] bg-card px-4 py-4">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-bold text-ink">
                      {s.kayit ? `${s.kayit.plaka}${s.kayit.musteri_adi ? ` · ${s.kayit.musteri_adi}` : ''}` : 'Kayıtsız'}
                    </div>
                    <div className="mt-[2px] text-[12px] text-muted">
                      {KANAL_ETIKET[s.kanal]} · {formatCreatedStamp(s.created_at)}
                      {s.durum === 'ACIK' && ` · son gün ${formatDateDots(s.son_tarih)}`}
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded-[8px] px-2 py-[3px] text-[11px] font-bold"
                    style={{ background: renk.bg, color: renk.fg }}
                  >
                    {d.etiket}
                  </span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-ink">{s.konu}</p>
                {s.durum === 'COZULDU' && s.cozum && (
                  <p className="mt-2 whitespace-pre-wrap rounded-[10px] bg-field px-3 py-2 text-[12.5px] leading-relaxed text-soft">
                    Çözüm: {s.cozum}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {s.kayit_id && (
                    <button
                      type="button"
                      onClick={() => void navigate(`/kayit/${s.kayit_id}`)}
                      className="pressable cursor-pointer rounded-[10px] bg-field px-3 py-2 text-[13px] font-semibold text-ink"
                    >
                      Kayda git
                    </button>
                  )}
                  {isFinance && s.durum === 'ACIK' && (
                    <button
                      type="button"
                      onClick={() => {
                        setKapatilan(s)
                        setCozum('')
                        setKapatHata('')
                      }}
                      className="pressable cursor-pointer rounded-[10px] bg-success px-3 py-2 text-[13px] font-semibold text-white"
                    >
                      Çözüldü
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
        open={formAcik}
        title="Şikayet / itiraz ekle"
        error={formHata}
        busy={ekle.isPending}
        confirmLabel="Kaydet"
        onConfirm={() => void kaydet()}
        onClose={formKapat}
      >
        {kayitParam && (
          <p className="mb-3 text-[13px] text-muted">Açık olduğunuz araç kaydına bağlanır.</p>
        )}
        <div className={modalFieldLabel}>Nereden geldi</div>
        <select
          className={`${modalInputCls} mb-3`}
          value={kanal}
          onChange={(e) => setKanal(e.target.value as SikayetKanal)}
        >
          {(Object.keys(KANAL_ETIKET) as SikayetKanal[]).map((k) => (
            <option key={k} value={k}>
              {KANAL_ETIKET[k]}
            </option>
          ))}
        </select>
        <div className={modalFieldLabel}>Şikayet</div>
        <textarea
          className={`${modalInputCls} min-h-[96px]`}
          value={konu}
          onChange={(e) => setKonu(e.target.value)}
          maxLength={1000}
          placeholder="Ör. Raporda boya yok yazıyor, bayide boyalı çıktı."
        />
      </FormModal>

      <FormModal
        open={kapatilan !== null}
        title="Şikayeti kapat"
        error={kapatHata}
        busy={kapat.isPending}
        confirmLabel="Kapat"
        onConfirm={() => void kapatOnayla()}
        onClose={() => setKapatilan(null)}
      >
        <div className={modalFieldLabel}>Ne yapıldı</div>
        <textarea
          className={`${modalInputCls} min-h-[96px]`}
          value={cozum}
          onChange={(e) => setCozum(e.target.value)}
          maxLength={1000}
          placeholder="Ör. Müşteri arandı, dyno çıktısı WhatsApp'tan gönderildi."
        />
        <p className="mt-2 text-[12px] text-faint">
          İade yapılacaksa her zamanki gibi gider olarak girin; buradan para hareketi oluşmaz.
        </p>
      </FormModal>
    </div>
  )
}
