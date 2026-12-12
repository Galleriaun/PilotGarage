import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useAuth } from '../../app/providers/AuthProvider'
import { useBusiness } from '../../app/providers/BusinessProvider'
import { formatCreatedStamp, formatDayMonth, istanbulTodayISO } from '../../lib/dates'
import { canSeeFinance } from '../../lib/rbac'
import { formatTL, numericStringToKurus } from '../../lib/money'
import { useCariIsletmeler } from '../yonetim/api'
import { aylikAlacak, faturaDonemleri, type AlacakDurum } from '../yonetim/cariTakvim'
import { cariBakiyeKurus } from '../yonetim/Isletmeler'
import type { CariIsletme } from '../yonetim/types'
import { aktarimDurumu } from './aktarim'
import { useKayitlar } from './api'
import { EmptyState, SearchAddBar, StatusPill } from './components'
import { vadeliTahsilEdildi } from './fatura'
import { ayEtiketi, ayKaydir, ayOzeti, gunGruplari, siradakiOdeme } from './galeriAy'
import { HomeHeader } from './HomeHeader'
import type { Kayit } from './types'

// Arabam.com (GALERI) ana ekranı: işler eksper.mobi'den cariye akar, şirket
// haftalık faturalanır ve AYLIK öder → ekran ay ay çalışır (açılışta içinde
// bulunulan ay), cari alacak en üstte. PilotGarage (SERVIS) ekranı ayrı.

type Row = Kayit & { kurus: number | null }
type Filter = 'ALL' | 'CARI' | 'PESIN' | 'ONAY'

const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'Tümü' },
  { key: 'CARI', label: 'Cari' },
  { key: 'PESIN', label: 'Peşin' },
  { key: 'ONAY', label: 'Onay Bekleyen' },
]

const ALACAK_META: Record<AlacakDurum, { label: string; color: string }> = {
  ODENDI: { label: 'Ödendi', color: '#4ADE80' },
  ONAYDA: { label: 'Tahsilat onayda', color: '#FBBF24' },
  GECIKTI: { label: 'Gecikti', color: '#FF8A80' },
  ACIK: { label: 'Bekleniyor', color: 'rgba(255,255,255,0.6)' },
}

const GUNLER = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi']

export function gunBasligi(iso: string): string {
  const gun = GUNLER[new Date(`${iso}T00:00:00Z`).getUTCDay()]
  return `${formatDayMonth(iso)} ${gun}`
}

export function kayitKurus(k: Kayit): number | null {
  if (k.tutar != null) return numericStringToKurus(k.tutar)
  if (k.paket?.price != null) return numericStringToKurus(k.paket.price)
  return null
}

/** Peşin (cari dışı) iş: geliri henüz onaylanmadı mı */
function pesinOnayBekliyor(k: Kayit): boolean {
  return !k.cari_isletme_id && !k.gelirler.some((g) => g.durum === 'ONAYLANDI')
}

function duzenliMi(c: CariIsletme): boolean {
  return c.fatura_periyodu != null || c.vade_gunu != null
}

// ── Cari kartı ───────────────────────────────────────────────

function CariKarti({ cari, rows, ay }: { cari: CariIsletme; rows: Row[]; ay: string }) {
  const navigate = useNavigate()
  const bugun = istanbulTodayISO()
  const bakiye = cariBakiyeKurus(cari)
  const alacak = aylikAlacak(
    cari.hareketler.map((h) => ({
      tarih: h.tarih,
      tur: h.tur,
      kurus: numericStringToKurus(h.tutar),
      kasa_durumu: h.kasa_durumu,
    })),
    cari.vade_gunu ?? null,
    bugun,
  )
  const sirada = siradakiOdeme(alacak)
  const secili = alacak.find((r) => r.ay === `${ay}-01`)
  const bekleyenHaftalar = faturaDonemleri(
    rows
      .filter((k) => k.cari_isletme_id === cari.id)
      .map((k) => ({ tarih: k.tarih, durum: k.durum, fatura_kesildi: k.fatura_kesildi, kurus: k.kurus })),
    bugun,
  ).filter((d) => d.tamamlandi)
  const faturalanacak = bekleyenHaftalar.reduce((s, d) => s + d.tutar, 0)

  const satir = 'flex items-center justify-between gap-3 py-[9px] text-[13px]'
  return (
    <button
      type="button"
      data-fixed-dark
      onClick={() => void navigate(`/yonetim/isletmeler/${cari.id}`)}
      className="pressable mx-6 mt-[14px] block w-[calc(100%-3rem)] cursor-pointer rounded-[18px] px-[18px] pb-[10px] pt-[16px] text-left"
      style={{ background: '#161616', color: '#fff' }}
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold tracking-[0.6px] text-white/55">
          {cari.name.toLocaleUpperCase('tr-TR')} ALACAĞI
        </span>
        <span className="text-[12px] font-semibold text-white/55">Cari ›</span>
      </div>
      <div className="mt-[6px] text-[30px] font-bold tracking-[-0.8px]">{formatTL(bakiye)}</div>
      <div className="mt-[8px] divide-y divide-white/10 border-t border-white/10">
        {sirada && (
          <div className={satir}>
            <span className="min-w-0 truncate text-white/75">
              {ayEtiketi(sirada.ay.slice(0, 7)).split(' ')[0]} işi
              {sirada.vade && <> · vade {formatDayMonth(sirada.vade)}</>}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="font-semibold">{formatTL(sirada.kalan + sirada.onayda)}</span>
              <span
                className="rounded-[6px] px-[6px] py-[2px] text-[11px] font-semibold"
                style={{ color: ALACAK_META[sirada.durum].color, background: 'rgba(255,255,255,0.08)' }}
              >
                {ALACAK_META[sirada.durum].label}
              </span>
            </span>
          </div>
        )}
        {secili && secili.ay !== sirada?.ay && (
          <div className={satir}>
            <span className="min-w-0 truncate text-white/75">
              {ayEtiketi(ay).split(' ')[0]} işi · {secili.adet} iş
              {secili.vade && <> · vade {formatDayMonth(secili.vade)}</>}
            </span>
            <span className="shrink-0 font-semibold">{formatTL(secili.tutar)}</span>
          </div>
        )}
        {bekleyenHaftalar.length > 0 && (
          <div className={satir}>
            <span className="min-w-0 truncate" style={{ color: '#FBBF24' }}>
              Faturası kesilmemiş {bekleyenHaftalar.length} hafta
            </span>
            <span className="shrink-0 font-semibold">{formatTL(faturalanacak)}</span>
          </div>
        )}
      </div>
    </button>
  )
}

// ── eksper.mobi aktarım durumu ───────────────────────────────

function AktarimKarti({ rows }: { rows: Kayit[] }) {
  const d = useMemo(() => aktarimDurumu(rows, new Date()), [rows])
  return (
    <div
      className={`mx-6 mt-[10px] rounded-[14px] px-4 py-[11px] text-[12.5px] ${d.gecikti ? 'bg-danger-soft' : 'bg-card'}`}
      role={d.gecikti ? 'alert' : undefined}
    >
      <div className={`font-semibold ${d.gecikti ? 'text-danger' : 'text-ink'}`}>
        {d.gecikti
          ? `${formatDayMonth(d.beklenenGun)} akşamı eksper.mobi aktarımı gelmedi`
          : 'eksper.mobi aktarımı çalışıyor'}
      </div>
      <div className="mt-[2px] truncate text-muted">
        {d.son ? `Son aktarım: ${formatCreatedStamp(d.son)} · ${d.sonAdet} iş` : 'Henüz aktarım yok'}
        {d.gecikti && ' · 20:30 görevini kontrol edin'}
      </div>
    </div>
  )
}

// ── Ay seçici ────────────────────────────────────────────────

export function AySecici({ ay, buAy, onChange }: { ay: string; buAy: string; onChange: (ay: string) => void }) {
  const ileriYok = ay >= buAy
  const ok = 'pressable flex h-9 w-9 cursor-pointer items-center justify-center rounded-[10px] bg-field text-[18px] font-semibold text-ink disabled:cursor-default disabled:opacity-30'
  return (
    <div className="flex items-center gap-2 px-6 pt-[18px]">
      <button type="button" aria-label="Önceki ay" className={ok} onClick={() => onChange(ayKaydir(ay, -1))}>
        ‹
      </button>
      <div className="flex-1 text-center">
        <div className="text-[17px] font-bold tracking-[-0.3px] text-ink">{ayEtiketi(ay)}</div>
        {ay !== buAy && (
          <button
            type="button"
            onClick={() => onChange(buAy)}
            className="cursor-pointer text-[12px] font-semibold text-muted underline"
          >
            Bu aya dön
          </button>
        )}
      </div>
      <button
        type="button"
        aria-label="Sonraki ay"
        className={ok}
        disabled={ileriYok}
        onClick={() => onChange(ayKaydir(ay, 1))}
      >
        ›
      </button>
    </div>
  )
}

// ── İş kartı ─────────────────────────────────────────────────

function IsKarti({ k }: { k: Row }) {
  const navigate = useNavigate()
  const arac = `${k.marka} ${k.model}`.trim()
  const alt = [k.musteri_adi, k.harici_id ? `#${k.harici_id}` : ''].filter(Boolean).join(' · ')
  let rozet: { label: string; cls: string }
  if (k.cari_isletme_id) {
    rozet = vadeliTahsilEdildi(k)
      ? { label: 'Tahsil edildi', cls: 'bg-success-soft text-success' }
      : { label: 'Cari', cls: 'bg-field text-muted' }
  } else {
    rozet = pesinOnayBekliyor(k)
      ? { label: 'Onaylanmadı', cls: 'bg-[#FEF9C3] text-[#A16207]' }
      : { label: 'Peşin', cls: 'bg-success-soft text-success' }
  }
  return (
    <button
      type="button"
      onClick={() => void navigate(`/kayit/${k.id}`)}
      className="pressable flex w-full cursor-pointer items-center gap-3 rounded-[14px] bg-card px-4 py-[13px] text-left"
    >
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-[6px]">
          <span className="shrink-0 text-[14px] font-bold text-ink">{k.plaka}</span>
          {arac && <span className="truncate text-[12px] text-muted">{arac}</span>}
        </div>
        {alt && <div className="mt-[3px] truncate text-[11.5px] text-faint">{alt}</div>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-[4px]">
        <span className="text-[14px] font-bold text-ink">{k.kurus != null ? formatTL(k.kurus) : '—'}</span>
        {k.durum === 'TAMAMLANDI' ? (
          <span className={`rounded-[6px] px-[7px] py-[2px] text-[10.5px] font-semibold ${rozet.cls}`}>
            {rozet.label}
          </span>
        ) : (
          <StatusPill durum={k.durum} />
        )}
      </div>
    </button>
  )
}

// ── Ekran ────────────────────────────────────────────────────

export default function GaleriHome() {
  const navigate = useNavigate()
  const { activeBusiness } = useBusiness()
  const { profile } = useAuth()
  const isFinance = canSeeFinance(profile?.role ?? null)
  const businessId = activeBusiness?.id ?? ''
  const { data: kayitlar = [], isPending, isError } = useKayitlar(businessId)
  const { data: cariler = [] } = useCariIsletmeler(businessId)
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('ALL')

  const buAy = istanbulTodayISO().slice(0, 7)
  const ayParam = params.get('ay')
  const ay = ayParam && /^\d{4}-\d{2}$/.test(ayParam) && ayParam <= buAy ? ayParam : buAy
  // URL'de tutulur: bir işe girip Geri'ye basınca seçili ay korunur
  const setAy = (yeni: string) => setParams(yeni === buAy ? {} : { ay: yeni }, { replace: true })

  const rows = useMemo<Row[]>(() => kayitlar.map((k) => ({ ...k, kurus: kayitKurus(k) })), [kayitlar])
  const ozet = useMemo(() => ayOzeti(rows, ay), [rows, ay])
  const duzenliCariler = cariler.filter(duzenliMi)

  const q = search.trim().toLocaleLowerCase('tr-TR')
  const liste = useMemo(() => {
    // arama tüm aylarda; aramasız yalnızca seçili ay
    let l = q
      ? rows.filter((k) =>
          [k.plaka, k.musteri_adi, k.marka, k.model, k.harici_id ?? '', k.notlar].some((v) =>
            v.toLocaleLowerCase('tr-TR').includes(q),
          ),
        )
      : rows.filter((k) => k.tarih.startsWith(`${ay}-`))
    if (filter === 'CARI') l = l.filter((k) => Boolean(k.cari_isletme_id))
    if (filter === 'PESIN') l = l.filter((k) => !k.cari_isletme_id)
    if (filter === 'ONAY') l = l.filter((k) => k.durum === 'TAMAMLANDI' && pesinOnayBekliyor(k))
    return l
  }, [rows, ay, q, filter])

  // devam eden işler ay seçiminden bağımsız en üstte (unutulmasın)
  const devamEden = useMemo(
    () =>
      (q ? liste : rows).filter(
        (k) =>
          (k.durum === 'AKTIF' || k.durum === 'BEKLENEN') &&
          (filter === 'ALL' || (filter === 'CARI') === Boolean(k.cari_isletme_id)) &&
          filter !== 'ONAY',
      ),
    [rows, liste, q, filter],
  )
  const gunler = useMemo(() => gunGruplari(liste), [liste])
  const enBuyuk = ozet.musteriler[0]?.kurus ?? 0

  return (
    <div className="screen-forward">
      <HomeHeader />

      {duzenliCariler.map((c) => (
        <CariKarti key={c.id} cari={c} rows={rows} ay={ay} />
      ))}

      {isFinance && !isPending && !isError && <AktarimKarti rows={kayitlar} />}

      <AySecici ay={ay} buAy={buAy} onChange={setAy} />

      {/* Ay özeti */}
      <div className="grid grid-cols-2 gap-[10px] px-6 pt-[12px]">
        <div className="rounded-[16px] bg-card px-[14px] py-[14px]">
          <div className="text-[24px] font-bold tracking-[-0.5px] text-ink">{ozet.adet}</div>
          <div className="mt-[2px] text-[12.5px] text-muted">
            İş{ozet.acikAdet > 0 && <> · {ozet.acikAdet} devam ediyor</>}
          </div>
        </div>
        <div className="rounded-[16px] bg-card px-[14px] py-[14px]">
          <div className="truncate text-[24px] font-bold tracking-[-0.5px] text-ink">{formatTL(ozet.kurus)}</div>
          <div className="mt-[2px] text-[12.5px] text-muted">Ciro</div>
        </div>
      </div>
      {(ozet.cariAdet > 0 || ozet.pesinAdet > 0) && (
        <div className="mx-6 mt-[10px] rounded-[16px] bg-card px-4 py-[6px]">
          {ozet.musteriler.map((m) => (
            <div key={m.ad} className="py-[8px]">
              <div className="flex items-center justify-between gap-3 text-[13px]">
                <span className="min-w-0 truncate font-semibold text-ink">{m.ad}</span>
                <span className="shrink-0 text-muted">
                  {m.adet} iş · <span className="font-semibold text-ink">{formatTL(m.kurus)}</span>
                </span>
              </div>
              <div className="mt-[5px] h-[4px] overflow-hidden rounded-full" style={{ background: 'var(--seg)' }}>
                <div
                  className="h-full rounded-full"
                  style={{ width: `${enBuyuk > 0 ? Math.max(2, (m.kurus / enBuyuk) * 100) : 0}%`, background: 'var(--seg-on)' }}
                />
              </div>
            </div>
          ))}
          {ozet.pesinAdet > 0 && (
            <div className="flex items-center justify-between gap-3 border-t border-divider py-[9px] text-[13px]">
              <span className="font-semibold text-ink">Peşin (cari dışı)</span>
              <span className="shrink-0 text-muted">
                {ozet.pesinAdet} iş · <span className="font-semibold text-ink">{formatTL(ozet.pesinKurus)}</span>
              </span>
            </div>
          )}
        </div>
      )}

      {/* Arama + Ekle */}
      <div className="px-6 pt-[18px]">
        <SearchAddBar value={search} onChange={setSearch} onAdd={() => void navigate('/kayit/yeni')} variant="white" />
        {q && <div className="pt-[6px] text-[12px] text-muted">Tüm aylarda aranıyor</div>}
      </div>

      <div className="flex gap-2 overflow-x-auto px-6 pt-[12px]">
        {FILTERS.map((f) => {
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
        <EmptyState
          title="Kayıt bulunamadı"
          subtitle={q ? 'Aramayla eşleşen iş yok.' : `${ayEtiketi(ay)} için bu filtrede iş yok.`}
        />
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
                  <IsKarti key={k.id} k={k} />
                ))}
              </div>
            </div>
          )}
          {gunler.map((g) => (
            <div key={g.tarih}>
              <div className="flex items-baseline justify-between px-6 pt-[16px]">
                <span className="text-[14px] font-bold tracking-[-0.2px] text-ink">{gunBasligi(g.tarih)}</span>
                <span className="text-[12px] font-semibold text-faint">
                  {g.adet} iş · {formatTL(g.kurus)}
                </span>
              </div>
              <div className="flex flex-col gap-2 px-6 pt-[8px]">
                {g.items.map((k) => (
                  <IsKarti key={k.id} k={k} />
                ))}
              </div>
            </div>
          ))}
        </>
      )}
      <div className="h-6" />
    </div>
  )
}
