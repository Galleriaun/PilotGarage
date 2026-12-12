import { useMemo, useState } from 'react'
import { vadeliTahsilEdildi } from './fatura'
import { useNavigate, useSearchParams } from 'react-router'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { formatCreatedStamp, formatRelativeDate, istanbulTodayISO, shiftDaysISO } from '../../lib/dates'
import { formatTL } from '../../lib/money'
import { useKayitlar, usePhotoUrls } from './api'
import { EmptyState, KayitThumb, SearchAddBar, StatusPill, saatLabel } from './components'
import { HomeHeader } from './HomeHeader'
import GaleriHome, { AySecici, gunBasligi, kayitKurus } from './GaleriHome'
import { ayEtiketi, gunGruplari } from './galeriAy'
import { PAKETSIZ, servisAyOzeti, type ServisAyKayit } from './servisAy'
import type { Kayit } from './types'
import { WebRandevuKarti } from '../randevu/WebRandevuKarti'
import { SikayetKarti } from '../sikayet/SikayetKarti'
import { EvrakUyariKarti } from '../evrak/EvrakUyariKarti'

/** Geliri henüz onaylanmamış kayıt — kart rozetiyle AYNI kural (tek kaynak,
 *  böylece "Onaylanmadı" rozetli her kart filtrede de görünür). */
export function isOnaylanmamis(k: Kayit): boolean {
  // 068: vadeli kaydın parası kasaya cari tahsilatıyla girer (kayıt geliri yok)
  if (k.cari_isletme_id) return !vadeliTahsilEdildi(k)
  return !k.gelirler.some((g) => g.durum === 'ONAYLANDI')
}

function aracLabel(k: Kayit): string {
  return `${k.marka} ${k.model}`.trim()
}

const dotCls = 'h-[4px] w-[4px] shrink-0 rounded-full'

/** Mockup's card meta rows: tarih • araç • paket chip / • creator • created. */
export function KayitCardMeta({ k, showPaket = true }: { k: Kayit; showPaket?: boolean }) {
  const arac = aracLabel(k)
  return (
    <>
      <div className="mt-[2px] flex min-w-0 items-center gap-[6px] text-xs text-muted">
        <span className="whitespace-nowrap">{formatRelativeDate(k.tarih)}</span>
        {k.baslangic_saati && k.bitis_saati && (
          <span className="whitespace-nowrap">
            {saatLabel(k.baslangic_saati)}–{saatLabel(k.bitis_saati)}
          </span>
        )}
        {arac && (
          <>
            <span className="shrink-0">-</span>
            <span className="truncate">{arac}</span>
          </>
        )}
        {showPaket && k.paket && (
          <span className="shrink-0 rounded-[6px] bg-[#E4E4E4] px-[7px] py-[2px] text-[10.5px] font-semibold text-[#555]">
            {k.paket.name}
          </span>
        )}
      </div>
      <div className="mt-[4px] flex min-w-0 items-center gap-[10px] text-[11px] text-faint">
        {k.creator && (
          <span className="flex min-w-0 items-center gap-[5px]">
            <span className={dotCls} style={{ background: '#C4C4C4' }} />
            <span className="truncate">{k.creator.full_name}</span>
          </span>
        )}
        <span className="flex shrink-0 items-center gap-[5px]">
          <span className={dotCls} style={{ background: '#C4C4C4' }} />
          {formatCreatedStamp(k.created_at)}
        </span>
      </div>
    </>
  )
}

/** Arabam.com (GALERI) aylık cari düzeniyle çalışır → kendi ana ekranı. */
export default function YoneticiHome() {
  const { activeBusiness } = useBusiness()
  return activeBusiness?.code === 'GALERI' ? <GaleriHome /> : <ServisHome />
}

// ── PilotGarage (SERVIS) ana ekranı ──────────────────────────
// Arabam ekranıyla aynı düzen: ay seçici, ay özeti, o ay satılan paketler,
// devam eden işler en üstte, tamamlananlar günlere göre.

type Row = Kayit & ServisAyKayit
type ServisFilter = 'ALL' | 'DEVAM' | 'ONAY'

const SERVIS_FILTERS: { key: ServisFilter; label: string }[] = [
  { key: 'ALL', label: 'Tümü' },
  { key: 'DEVAM', label: 'Devam Eden' },
  { key: 'ONAY', label: 'Onay Bekleyen' },
]

function acikMi(k: Kayit): boolean {
  return k.durum === 'AKTIF' || k.durum === 'BEKLENEN'
}

function gunEtiketi(iso: string, bugun: string): string | null {
  if (iso === bugun) return 'Bugün'
  if (iso === shiftDaysISO(bugun, -1)) return 'Dün'
  return null
}

function ServisOzetKarti({
  ay,
  ozet,
  onOnay,
}: {
  ay: string
  ozet: ReturnType<typeof servisAyOzeti>
  onOnay: () => void
}) {
  const kutu = 'flex-1 rounded-[12px] px-[10px] py-[9px]'
  return (
    <div
      data-fixed-dark
      className="mx-6 mt-[12px] rounded-[18px] px-[18px] pb-[14px] pt-[16px]"
      style={{ background: '#161616', color: '#fff' }}
    >
      <div className="text-[11px] font-bold tracking-[0.6px] text-white/55">
        {ayEtiketi(ay).toLocaleUpperCase('tr-TR')} CİROSU
      </div>
      <div className="mt-[6px] truncate text-[30px] font-bold tracking-[-0.8px]">{formatTL(ozet.kurus)}</div>
      <div className="mt-[12px] flex gap-[8px]">
        <div className={kutu} style={{ background: 'rgba(255,255,255,0.07)' }}>
          <div className="text-[18px] font-bold">{ozet.tamamAdet}</div>
          <div className="text-[11.5px] text-white/60">Tamamlanan</div>
        </div>
        <div className={kutu} style={{ background: 'rgba(255,255,255,0.07)' }}>
          <div className="text-[18px] font-bold">{ozet.acikAdet}</div>
          <div className="text-[11.5px] text-white/60">Devam eden</div>
        </div>
        <button
          type="button"
          onClick={onOnay}
          disabled={ozet.onayBekleyenAdet === 0}
          className={`${kutu} pressable cursor-pointer text-left disabled:cursor-default`}
          style={{ background: ozet.onayBekleyenAdet > 0 ? 'rgba(251,191,36,0.16)' : 'rgba(255,255,255,0.07)' }}
        >
          <div className="text-[18px] font-bold" style={{ color: ozet.onayBekleyenAdet > 0 ? '#FBBF24' : '#fff' }}>
            {ozet.onayBekleyenAdet}
          </div>
          <div className="text-[11.5px] text-white/60">Onay bekleyen</div>
        </button>
      </div>
    </div>
  )
}

function PaketlerKarti({
  paketler,
  secili,
  onSec,
}: {
  paketler: ReturnType<typeof servisAyOzeti>['paketler']
  secili: string | null
  onSec: (ad: string | null) => void
}) {
  const toplamAdet = paketler.reduce((s, p) => s + p.adet, 0)
  const enCok = paketler.reduce((m, p) => Math.max(m, p.adet), 0)
  return (
    <div className="mx-6 mt-[10px] rounded-[16px] bg-card px-4 pb-[8px] pt-[12px]">
      <div className="flex items-baseline justify-between">
        <span className="text-[14px] font-bold tracking-[-0.2px] text-ink">Satılan Paketler</span>
        <span className="text-[12px] font-semibold text-faint">{toplamAdet} adet</span>
      </div>
      <div className="mt-[4px]">
        {paketler.map((p) => {
          const aktif = secili === p.ad
          return (
            <button
              key={p.ad}
              type="button"
              onClick={() => onSec(aktif ? null : p.ad)}
              className={`pressable -mx-2 block w-[calc(100%+1rem)] cursor-pointer rounded-[10px] px-2 py-[8px] text-left ${p.paketsiz ? 'mt-[2px] border-t border-divider' : ''}`}
              style={{ background: aktif ? 'var(--seg)' : 'transparent' }}
            >
              <div className="flex items-center justify-between gap-3 text-[13px]">
                <span className={`min-w-0 truncate font-semibold ${p.paketsiz ? 'text-muted' : 'text-ink'}`}>{p.ad}</span>
                <span className="shrink-0 text-muted">
                  {p.adet} adet · <span className="font-semibold text-ink">{formatTL(p.kurus)}</span>
                </span>
              </div>
              {!p.paketsiz && (
                <div className="mt-[5px] h-[4px] overflow-hidden rounded-full" style={{ background: 'var(--seg)' }}>
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${enCok > 0 ? Math.max(3, (p.adet / enCok) * 100) : 0}%`, background: 'var(--seg-on)' }}
                  />
                </div>
              )}
            </button>
          )
        })}
      </div>
      <div className="pb-[2px] pt-[4px] text-[11.5px] text-faint">Bir pakete dokunarak listeyi süzebilirsiniz</div>
    </div>
  )
}

function ServisKarti({ k, url }: { k: Row; url: string | null }) {
  const navigate = useNavigate()
  const arac = aracLabel(k)
  const alt = [k.musteri_adi, k.baslangic_saati ? saatLabel(k.baslangic_saati) : ''].filter(Boolean).join(' · ')
  let rozet: { label: string; cls: string }
  if (k.cari_isletme_id) {
    rozet = vadeliTahsilEdildi(k)
      ? { label: 'Tahsil edildi', cls: 'bg-success-soft text-success' }
      : { label: 'Cari', cls: 'bg-field text-muted' }
  } else {
    rozet = k.onayBekliyor
      ? { label: 'Onaylanmadı', cls: 'bg-[#FEF9C3] text-[#A16207]' }
      : { label: 'Onaylandı', cls: 'bg-success-soft text-success' }
  }
  return (
    <button
      type="button"
      onClick={() => void navigate(`/kayit/${k.id}`)}
      className="pressable flex w-full cursor-pointer items-center gap-3 rounded-[14px] bg-card px-3 py-[11px] text-left"
    >
      <KayitThumb url={url} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-[6px]">
          <span className="shrink-0 text-[14px] font-bold text-ink">{k.plaka}</span>
          {arac && <span className="truncate text-[12px] text-muted">{arac}</span>}
        </div>
        {alt && <div className="mt-[2px] truncate text-[11.5px] text-faint">{alt}</div>}
        {k.paket && (
          <span className="mt-[5px] inline-block max-w-full truncate rounded-[6px] bg-field px-[7px] py-[2px] align-top text-[10.5px] font-semibold text-muted">
            {k.paket.name}
          </span>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-[4px]">
        <span className="text-[14px] font-bold text-ink">{k.kurus != null ? formatTL(k.kurus) : '—'}</span>
        {k.durum === 'TAMAMLANDI' ? (
          <span className={`rounded-[6px] px-[7px] py-[2px] text-[10.5px] font-semibold ${rozet.cls}`}>{rozet.label}</span>
        ) : (
          <StatusPill durum={k.durum} />
        )}
      </div>
    </button>
  )
}

function ServisHome() {
  const navigate = useNavigate()
  const { activeBusiness } = useBusiness()
  const businessId = activeBusiness?.id ?? ''
  const { data: kayitlar = [], isPending, isError } = useKayitlar(businessId)
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<ServisFilter>('ALL')
  const [paket, setPaket] = useState<string | null>(null)

  const bugun = istanbulTodayISO()
  const buAy = bugun.slice(0, 7)
  const ayParam = params.get('ay')
  const ay = ayParam && /^\d{4}-\d{2}$/.test(ayParam) && ayParam <= buAy ? ayParam : buAy
  // URL'de tutulur: bir kayda girip Geri'ye basınca seçili ay korunur
  const setAy = (yeni: string) => {
    setPaket(null)
    setParams(yeni === buAy ? {} : { ay: yeni }, { replace: true })
  }

  const rows = useMemo<Row[]>(
    () =>
      kayitlar.map((k) => ({
        ...k,
        kurus: kayitKurus(k),
        paket_adi: k.paket?.name ?? null,
        onayBekliyor: isOnaylanmamis(k),
      })),
    [kayitlar],
  )
  const ozet = useMemo(() => servisAyOzeti(rows, ay), [rows, ay])

  const q = search.trim().toLocaleLowerCase('tr-TR')
  const paketUyar = (k: Row) =>
    paket === null || (paket === PAKETSIZ ? !k.paket_adi?.trim() : k.paket_adi?.trim() === paket)

  // arama tüm aylarda; aramasız yalnızca seçili ay
  const liste = useMemo(() => {
    let l = q
      ? rows.filter((k) =>
          [k.plaka, k.musteri_adi, k.marka, k.model, k.notlar, k.paket_adi ?? ''].some((v) =>
            v.toLocaleLowerCase('tr-TR').includes(q),
          ),
        )
      : rows.filter((k) => k.tarih.startsWith(`${ay}-`))
    l = l.filter(paketUyar)
    if (filter === 'ONAY') l = l.filter((k) => k.durum === 'TAMAMLANDI' && k.onayBekliyor)
    return l
  }, [rows, ay, q, filter, paket])

  // devam eden işler ay seçiminden bağımsız en üstte (unutulmasın); Aktif önce
  const devamEden = useMemo(
    () =>
      filter === 'ONAY'
        ? []
        : (q ? liste : rows.filter(paketUyar))
            .filter(acikMi)
            .sort((a, b) => (a.durum === b.durum ? 0 : a.durum === 'AKTIF' ? -1 : 1)),
    [rows, liste, q, filter, paket],
  )
  const gunler = useMemo(() => (filter === 'DEVAM' ? [] : gunGruplari(liste)), [liste, filter])

  const gorunen = useMemo(() => [...devamEden, ...gunler.flatMap((g) => g.items)], [devamEden, gunler])
  const thumbPaths = useMemo(
    () => gorunen.map((k) => k.fotograflar[0]?.storage_path).filter((p): p is string => Boolean(p)),
    [gorunen],
  )
  const { data: photoUrls = {} } = usePhotoUrls(thumbPaths)
  const thumb = (k: Row) => {
    const p = k.fotograflar[0]?.storage_path
    return p ? (photoUrls[p] ?? null) : null
  }

  return (
    <div className="screen-forward">
      <HomeHeader />

      <WebRandevuKarti />
      <SikayetKarti />
      <EvrakUyariKarti />

      <AySecici ay={ay} buAy={buAy} onChange={setAy} />

      <ServisOzetKarti ay={ay} ozet={ozet} onOnay={() => setFilter('ONAY')} />
      {ozet.paketler.length > 0 && <PaketlerKarti paketler={ozet.paketler} secili={paket} onSec={setPaket} />}

      <div className="px-6 pt-[10px]">
        <button
          type="button"
          onClick={() => void navigate('/gunsonu')}
          className="pressable flex w-full cursor-pointer items-center gap-3 rounded-[16px] bg-card px-4 py-[14px] text-left"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-ink">Günsonu</span>
            <span className="block text-[12px] text-muted">Bugünün araç ve tahsilat özeti, WhatsApp'a gönder</span>
          </span>
          <svg width="9" height="16" viewBox="0 0 9 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-faint">
            <polyline points="1 1 8 8 1 15" />
          </svg>
        </button>
      </div>

      {/* Arama + Ekle */}
      <div className="px-6 pt-[18px]">
        <SearchAddBar value={search} onChange={setSearch} onAdd={() => void navigate('/kayit/yeni')} variant="white" />
        {q && <div className="pt-[6px] text-[12px] text-muted">Tüm aylarda aranıyor</div>}
      </div>

      <div className="flex gap-2 overflow-x-auto px-6 pt-[12px]">
        {SERVIS_FILTERS.map((f) => {
          const selected = filter === f.key
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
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
        {paket && (
          <button
            type="button"
            onClick={() => setPaket(null)}
            className="flex shrink-0 cursor-pointer items-center gap-[6px] whitespace-nowrap rounded-[20px] border-[1.5px] border-ink px-[12px] py-[6.5px] text-[13px] font-semibold text-ink"
          >
            {paket}
            <span aria-label="Paket süzgecini kaldır" className="text-[15px] leading-none">×</span>
          </button>
        )}
      </div>

      {isPending ? (
        <div className="flex justify-center py-14">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-divider border-t-ink" />
        </div>
      ) : isError ? (
        <p className="px-6 py-10 text-center text-sm text-danger">
          Kayıtlar yüklenemedi. İnternet bağlantınızı kontrol edin.
        </p>
      ) : devamEden.length === 0 && gunler.length === 0 ? (
        kayitlar.length === 0 ? (
          <EmptyState title="Henüz kayıt yok" subtitle="İlk aracı eklemek için Ekle'ye dokunun." />
        ) : (
          <EmptyState
            title="Kayıt bulunamadı"
            subtitle={q ? 'Aramayla eşleşen kayıt yok.' : `${ayEtiketi(ay)} için bu filtrede kayıt yok.`}
          />
        )
      ) : (
        <>
          {devamEden.length > 0 && (
            <div>
              <div className="px-6 pt-[16px]">
                <span className="text-[15px] font-bold tracking-[-0.3px] text-ink">Devam Eden</span>
                <span className="ml-1 text-[13px] font-semibold text-faint">{devamEden.length}</span>
              </div>
              <div className="flex flex-col gap-2 px-6 pt-[8px]">
                {devamEden.map((k) => (
                  <ServisKarti key={k.id} k={k} url={thumb(k)} />
                ))}
              </div>
            </div>
          )}
          {gunler.map((g) => {
            const etiket = gunEtiketi(g.tarih, bugun)
            return (
              <div key={g.tarih}>
                <div className="flex items-baseline justify-between gap-3 px-6 pt-[16px]">
                  <span className="min-w-0 truncate text-[14px] font-bold tracking-[-0.2px] text-ink">
                    {etiket && <span className="mr-[6px] text-danger">{etiket}</span>}
                    {gunBasligi(g.tarih)}
                  </span>
                  <span className="shrink-0 text-[12px] font-semibold text-faint">
                    {g.adet} iş · {formatTL(g.kurus)}
                  </span>
                </div>
                <div className="flex flex-col gap-2 px-6 pt-[8px]">
                  {g.items.map((k) => (
                    <ServisKarti key={k.id} k={k} url={thumb(k)} />
                  ))}
                </div>
              </div>
            )
          })}
        </>
      )}
      <div className="h-6" />
    </div>
  )
}
