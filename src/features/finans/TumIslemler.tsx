import { useMemo, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useNavigate, useSearchParams } from 'react-router'
import { useAuth } from '../../app/providers/AuthProvider'
import { useBusiness } from '../../app/providers/BusinessProvider'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import { aramaMetni } from '../../lib/arama'
import { rpcErrorText } from '../../lib/errors'
import { formatTL } from '../../lib/money'
import type { OdemeYontemi } from '../../lib/types'
import { BackChevron } from '../auth/EyeIcon'
import { CalendarIcon, SearchIcon } from '../kayit/icons'
import { FilterMenu, FilterPill, MenuItem } from './FilterMenu'
import TxCard from './TxCard'
import {
  useApprovedIslemler,
  useDeleteIslem,
  useKategoriler,
  useOnayaGeriGonder,
  useTransferGeriAl,
} from './api'
import {
  inRange,
  islemMusteri,
  islemOrigin,
  isTransfer,
  listelenecekIslemler,
  maasTutariGizli,
  onayaGeriGonderilebilir,
  periodRange,
  yontemEslesir,
  type DateRange,
  type YontemFiltre,
} from './selectors'
import { ODEME_YONTEMI_LABELS, type Islem } from './types'

type TurFilter = 'TUMU' | 'GELIR' | 'GIDER'
type CalendarFilter =
  | { kind: 'TUMU' | 'BUGUN' | 'HAFTA' | 'AY' }
  | { kind: 'CUSTOM'; start: string; end: string }
type MenuKey = 'tur' | 'kategori' | 'yontem' | 'takvim'

const TUR_LABELS: Record<TurFilter, string> = { TUMU: 'Tümü', GELIR: 'Gelir', GIDER: 'Gider' }
const YONTEMLER: OdemeYontemi[] = ['NAKIT', 'KREDI_KARTI', 'HAVALE']
const CAL_LABELS = { TUMU: 'Tarih', BUGUN: 'Bugün', HAFTA: 'Bu Hafta', AY: 'Bu Ay' } as const
const CAL_OPTIONS = [
  { kind: 'TUMU', label: 'Tüm Zamanlar' },
  { kind: 'BUGUN', label: 'Bugün' },
  { kind: 'HAFTA', label: 'Bu Hafta' },
  { kind: 'AY', label: 'Bu Ay' },
] as const

function yontemLabel(f: YontemFiltre): string {
  if (f === 'TUMU') return 'Yöntem'
  if (f === 'YONTEMSIZ') return 'Yöntemsiz'
  return ODEME_YONTEMI_LABELS[f]
}

function initialCalendar(params: URLSearchParams): CalendarFilter {
  const takvim = params.get('takvim')
  const start = params.get('start')
  const end = params.get('end')
  if (takvim === 'custom' && start && end) return { kind: 'CUSTOM', start, end }
  if (takvim === 'bugun') return { kind: 'BUGUN' }
  if (takvim === 'hafta') return { kind: 'HAFTA' }
  if (takvim === 'ay') return { kind: 'AY' }
  return { kind: 'TUMU' }
}

function calendarRange(cal: CalendarFilter): DateRange | null {
  if (cal.kind === 'CUSTOM') return { start: cal.start, end: cal.end }
  if (cal.kind === 'TUMU') return null
  return periodRange(cal.kind)
}

function calendarLabel(cal: CalendarFilter): string {
  if (cal.kind === 'CUSTOM') {
    const fmt = (iso: string) => {
      const [, m, d] = iso.split('-')
      return `${d}.${m}`
    }
    return `${fmt(cal.start)} – ${fmt(cal.end)}`
  }
  return CAL_LABELS[cal.kind]
}

export default function TumIslemler() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { activeBusiness } = useBusiness()
  const businessId = activeBusiness?.id ?? ''
  const { data: islemler = [], isPending, isError } = useApprovedIslemler(businessId)
  const { data: kategoriler = [] } = useKategoriler(businessId)

  const [turFilter, setTurFilter] = useState<TurFilter>(() => {
    const t = searchParams.get('tur')
    return t === 'GELIR' || t === 'GIDER' ? t : 'TUMU'
  })
  const [kategoriFilter, setKategoriFilter] = useState<string>('TUMU')
  const [yontemFilter, setYontemFilter] = useState<YontemFiltre>('TUMU')
  const [calendar, setCalendar] = useState<CalendarFilter>(() => initialCalendar(searchParams))
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null)
  const [search, setSearch] = useState('')
  const [dateModal, setDateModal] = useState<{ open: boolean; start: string; end: string }>({
    open: false,
    start: '',
    end: '',
  })
  const [deleting, setDeleting] = useState<Islem | null>(null)
  const deleteIslem = useDeleteIslem()
  // Yönetici-only (040): onaylı işlemi tekrar Onay kuyruğuna döndür
  const { profile } = useAuth()
  const isYonetici = profile?.role === 'YONETICI'
  const [onayaGonderilecek, setOnayaGonderilecek] = useState<Islem | null>(null)
  const onayaGeriGonder = useOnayaGeriGonder()
  // 042: aynı geri-ok butonu TRANSFER satırlarında "Transferi Geri Al" olur
  const [geriAlinacak, setGeriAlinacak] = useState<Islem | null>(null)
  const transferGeriAl = useTransferGeriAl()
  // zaten geri alınmış aktarımlar (iade satırının işaret ettiği id'ler) —
  // dönem filtresinden BAĞIMSIZ tam listeden hesaplanır, yoksa filtre dışındaki
  // bir iade görünmez ve buton yanlışlıkla tekrar çıkardı
  const iadeEdilmis = useMemo(
    // `!= null`: kolon okunamazsa (migration 042 yoksa) undefined gelir ve
    // katı `!== null` onu kümeye sokardı
    () => new Set(islemler.map((i) => i.iade_of).filter((id): id is string => id != null)),
    [islemler],
  )

  // RPC reddi diyaloğu kapatmaz: sunucunun Türkçe mesajı (ör. "Geri alınmış
  // aktarım silinemez") diyalogda görünür — eskiden sessizce yutulurdu.
  const [dialogError, setDialogError] = useState('')

  async function onConfirmDelete() {
    if (!deleting) return
    setDialogError('')
    try {
      await deleteIslem.mutateAsync({ islemId: deleting.id })
      setDeleting(null)
    } catch (err) {
      setDialogError(rpcErrorText(err, 'İşlem silinemedi. Tekrar deneyin.'))
    }
  }

  async function onConfirmOnayaGonder() {
    if (!onayaGonderilecek) return
    setDialogError('')
    try {
      await onayaGeriGonder.mutateAsync({ islemId: onayaGonderilecek.id })
      setOnayaGonderilecek(null)
    } catch (err) {
      setDialogError(rpcErrorText(err, 'Onaya gönderilemedi. Tekrar deneyin.'))
    }
  }

  async function onConfirmGeriAl() {
    if (!geriAlinacak) return
    setDialogError('')
    try {
      await transferGeriAl.mutateAsync({ islemId: geriAlinacak.id })
      setGeriAlinacak(null)
    } catch (err) {
      setDialogError(rpcErrorText(err, 'Transfer geri alınamadı. Tekrar deneyin.'))
    }
  }

  // Arama alanları işlem başına BİR KEZ normalleştirilir — her tuş vuruşunda tüm
  // liste (dönemden bağımsız, tüm zamanlar) yeniden işlenmesin (düşük uçlu telefon).
  // Başlığın yanında müşteri adı (kayıt) ve cari işletmenin GÜNCEL adı aranır.
  const aramaAlanlari = useMemo(() => {
    const alanlar = new Map<string, string[]>()
    for (const i of islemler) {
      const musteri = islemMusteri(i)
      alanlar.set(i.id, musteri ? [aramaMetni(i.baslik), aramaMetni(musteri)] : [aramaMetni(i.baslik)])
    }
    return alanlar
  }, [islemler])

  const filtered = useMemo(() => {
    const range = calendarRange(calendar)
    const q = aramaMetni(search)
    return islemler.filter(
      (i) =>
        (turFilter === 'TUMU' || i.tur === turFilter) &&
        yontemEslesir(i, yontemFilter) &&
        (kategoriFilter === 'TUMU' || i.kategori_id === kategoriFilter) &&
        inRange(i.islem_tarihi, range) &&
        (!q || (aramaAlanlari.get(i.id) ?? []).some((a) => a.includes(q))),
    )
  }, [islemler, aramaAlanlari, turFilter, yontemFilter, kategoriFilter, calendar, search])

  let gelir = 0
  let gider = 0
  let nakitNet = 0
  let kkNet = 0
  let havaleNet = 0
  for (const i of filtered) {
    // Transfer iç aktarım: Gelir/Gider toplamlarına GİRMEZ (ciro şişmesin),
    // ama kovalar arasında para gerçekten taşındığı için split'e GİRER (041)
    if (!isTransfer(i)) {
      if (i.tur === 'GELIR') gelir += i.kurus
      else gider += i.kurus
    }
    const signed = i.tur === 'GELIR' ? i.kurus : -i.kurus
    if (i.odeme_yontemi === 'NAKIT') nakitNet += signed
    else if (i.odeme_yontemi === 'KREDI_KARTI') kkNet += signed
    else if (i.odeme_yontemi === 'HAVALE') havaleNet += signed
  }

  // Listede transfer TEK satır: eş bacak (KK girişi) gizlenir. Gelir/Gider
  // süzgeçlerinde transfer hiç görünmez — toplamlarına da girmiyor. Yöntem
  // süzgeci bacakları ayırabilir; kural listelenecekIslemler'de.
  const visible = useMemo(
    () => listelenecekIslemler(islemler, filtered, turFilter !== 'TUMU'),
    [islemler, filtered, turFilter],
  )

  // kategori menu follows the tur filter (Gider -> only gider categories)
  const shownKategoriler =
    turFilter === 'TUMU' ? kategoriler : kategoriler.filter((k) => k.tur === turFilter)

  const kategoriLabel =
    kategoriFilter === 'TUMU'
      ? 'Tüm Kategoriler'
      : (kategoriler.find((k) => k.id === kategoriFilter)?.label ?? 'Kategori')

  function toggleMenu(key: MenuKey) {
    setOpenMenu((cur) => (cur === key ? null : key))
  }

  function openDatePicker() {
    setOpenMenu(null)
    const range = calendarRange(calendar) ?? periodRange('AY')
    setDateModal({ open: true, start: range?.start ?? '', end: range?.end ?? '' })
  }

  return (
    <div className="screen-forward">
      <div className="px-6 pt-4">
        <button
          type="button"
          onClick={() => void navigate('/yonetim')}
          className="inline-flex cursor-pointer items-center gap-1 py-[6px]"
        >
          <BackChevron />
          <span className="text-[15px] font-medium text-ink">Geri</span>
        </button>
      </div>

      <div className="px-6 pt-4">
        <h1 className="mb-4 text-[26px] font-bold tracking-[-0.4px] text-ink">Tüm İşlemler</h1>

        {/* Filters */}
        {/* `relative`: FilterMenu menüyü bu satırın genişliğinde tutar */}
        <div className="relative mb-5 flex flex-wrap gap-2">
          <div className="relative">
            <FilterPill
              label={TUR_LABELS[turFilter]}
              open={openMenu === 'tur'}
              onClick={() => toggleMenu('tur')}
            />
            {openMenu === 'tur' && (
              <FilterMenu className="left-0 min-w-[120px]">
                {(Object.keys(TUR_LABELS) as TurFilter[]).map((t) => (
                  <MenuItem
                    key={t}
                    label={TUR_LABELS[t]}
                    selected={turFilter === t}
                    onSelect={() => {
                      setTurFilter(t)
                      // a kategori of the other tur can't match anymore
                      const kept = kategoriler.find((k) => k.id === kategoriFilter)
                      if (kept && t !== 'TUMU' && kept.tur !== t) setKategoriFilter('TUMU')
                      setOpenMenu(null)
                    }}
                  />
                ))}
              </FilterMenu>
            )}
          </div>

          <div className="relative">
            <FilterPill
              label={kategoriLabel}
              open={openMenu === 'kategori'}
              onClick={() => toggleMenu('kategori')}
            />
            {openMenu === 'kategori' && (
              <FilterMenu className="left-0 min-w-[150px]">
                <MenuItem
                  label="Tüm Kategoriler"
                  selected={kategoriFilter === 'TUMU'}
                  onSelect={() => {
                    setKategoriFilter('TUMU')
                    setOpenMenu(null)
                  }}
                />
                {shownKategoriler.map((k) => (
                  <MenuItem
                    key={k.id}
                    label={k.label}
                    selected={kategoriFilter === k.id}
                    onSelect={() => {
                      setKategoriFilter(k.id)
                      setOpenMenu(null)
                    }}
                  />
                ))}
              </FilterMenu>
            )}
          </div>

          <div className="relative">
            <FilterPill
              label={yontemLabel(yontemFilter)}
              open={openMenu === 'yontem'}
              onClick={() => toggleMenu('yontem')}
            />
            {openMenu === 'yontem' && (
              <FilterMenu className="left-0 min-w-[150px]">
                <MenuItem
                  label="Tüm Yöntemler"
                  selected={yontemFilter === 'TUMU'}
                  onSelect={() => {
                    setYontemFilter('TUMU')
                    setOpenMenu(null)
                  }}
                />
                {YONTEMLER.map((y) => (
                  <MenuItem
                    key={y}
                    label={ODEME_YONTEMI_LABELS[y]}
                    selected={yontemFilter === y}
                    onSelect={() => {
                      setYontemFilter(y)
                      setOpenMenu(null)
                    }}
                  />
                ))}
                {/* hiçbir kovaya girmeyen satırlar: Toplam ile Nakit + KK + Havale
                    arasındaki farkı oluşturanlar */}
                <div className="mt-[6px] border-t border-[#E4E4E4] pt-[6px]">
                  <MenuItem
                    label="Yöntemsiz"
                    selected={yontemFilter === 'YONTEMSIZ'}
                    onSelect={() => {
                      setYontemFilter('YONTEMSIZ')
                      setOpenMenu(null)
                    }}
                  />
                </div>
              </FilterMenu>
            )}
          </div>

          <div className="relative">
            <FilterPill
              label={calendarLabel(calendar)}
              icon={<CalendarIcon />}
              open={openMenu === 'takvim'}
              onClick={() => toggleMenu('takvim')}
            />
            {openMenu === 'takvim' && (
              <FilterMenu className="right-0 min-w-[130px]">
                {CAL_OPTIONS.map((o) => (
                  <MenuItem
                    key={o.kind}
                    label={o.label}
                    selected={calendar.kind === o.kind}
                    onSelect={() => {
                      setCalendar({ kind: o.kind })
                      setOpenMenu(null)
                    }}
                  />
                ))}
                <div className="mt-[6px] border-t border-[#E4E4E4] pt-[6px]">
                  <MenuItem
                    label="Tarih Seç"
                    selected={calendar.kind === 'CUSTOM'}
                    onSelect={openDatePicker}
                  />
                </div>
              </FilterMenu>
            )}
          </div>
        </div>

        {/* Search */}
        <div className="mb-4 flex items-center gap-2 rounded-[14px] border-[1.5px] border-[#E4E4E4] bg-white px-4 py-[11.5px] shadow-[0_1px_3px_rgba(0,0,0,0.04)]">
          <SearchIcon />
          <input
            type="text"
            placeholder="İşlem veya müşteri ara..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            // mobil klavye: iOS otomatik düzeltme / büyük harf adı ve plakayı
            // bozmasın; "Ara" tuşu klavyeyi kapatır (filtre zaten canlı —
            // sonuçlar klavyenin altında kalmasın)
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
            }}
            className="min-w-0 flex-1 border-none bg-transparent text-sm text-ink outline-none placeholder:text-faint"
          />
        </div>

        {/* Summary — mobilde satırlar sarmalar (tam sayılar görünsün diye);
            masaüstünde tek satır. Kredi Kartı mobilde "Kredi K." */}
        <div className="mb-4 rounded-[14px] bg-[linear-gradient(150deg,#1C1C1E,#0A0A0A)] px-4 py-3">
          <div className="flex flex-wrap items-baseline gap-x-[18px] gap-y-[6px]">
            {/* Owner 2026-12-01: Muhasebe toplam bakiyeyi görmez — "Toplam" ve
                kova satırı yalnızca Yönetici (yalnızca görünüm) */}
            {isYonetici && (
            <div className="flex shrink-0 items-baseline gap-1">
              <span className="text-xs font-semibold text-white/55">Toplam:</span>
              <span className="whitespace-nowrap text-[13px] font-bold text-white">
                {formatTL(gelir - gider)}
              </span>
            </div>
            )}
            <div className="flex shrink-0 items-baseline gap-1">
              <span className="text-xs font-semibold text-white/55">Gelir:</span>
              <span className="whitespace-nowrap text-[13px] font-bold text-[#4ADE80]">
                {formatTL(gelir)}
              </span>
            </div>
            <div className="flex shrink-0 items-baseline gap-1">
              <span className="text-xs font-semibold text-white/55">Gider:</span>
              <span className="whitespace-nowrap text-[13px] font-bold text-[#F87171]">
                {formatTL(gider)}
              </span>
            </div>
          </div>
          {isYonetici && (
          <div className="mt-2 flex flex-wrap items-baseline gap-x-[18px] gap-y-[6px] border-t border-white/10 pt-2">
            <div className="flex shrink-0 items-baseline gap-1">
              <span className="text-xs font-semibold text-white/55">Nakit:</span>
              <span className="whitespace-nowrap text-[13px] font-bold text-[#4ADE80]">
                {formatTL(nakitNet)}
              </span>
            </div>
            <div className="flex shrink-0 items-baseline gap-1">
              <span className="text-xs font-semibold text-white/55">
                <span className="md:hidden">Kredi K.:</span>
                <span className="hidden md:inline">Kredi Kartı:</span>
              </span>
              <span className="whitespace-nowrap text-[13px] font-bold text-[#60A5FA]">
                {formatTL(kkNet)}
              </span>
            </div>
            <div className="flex shrink-0 items-baseline gap-1">
              <span className="text-xs font-semibold text-white/55">Havale:</span>
              <span className="whitespace-nowrap text-[13px] font-bold text-[#C4B5FD]">
                {formatTL(havaleNet)}
              </span>
            </div>
          </div>
          )}
        </div>

        {/* List */}
        {isPending ? (
          <div className="flex justify-center py-14">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-divider border-t-ink" />
          </div>
        ) : isError ? (
          <p className="py-10 text-center text-sm text-danger">İşlemler yüklenemedi.</p>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-12 text-center">
            <div className="mb-[14px] flex h-[52px] w-[52px] items-center justify-center rounded-[16px] bg-field">
              <SearchIcon />
            </div>
            <div className="mb-1 text-[15px] font-bold text-ink">Sonuç bulunamadı</div>
            <div className="text-[13px] text-muted">Bu filtrelerle eşleşen işlem yok.</div>
          </div>
        ) : (
          <div className="flex flex-col gap-[10px]">
            {visible.map((i) => {
              const origin = islemOrigin(i)
              return (
              <TxCard
                key={i.id}
                islem={i}
                variant="gray"
                // işleme tıkla → oluşturulduğu yere git (kayıt/işletme/personel/
                // sabit gider); kökeni olmayan (manuel/transfer) satırda kapalı
                onOpen={origin ? () => void navigate(origin) : undefined}
                // 063: maaş satırını yalnızca Yönetici siler (delete_islem de reddeder)
                onDelete={
                  maasTutariGizli(i, profile?.role)
                    ? undefined
                    : () => {
                        setDialogError('')
                        setDeleting(i)
                      }
                }
                // Aynı geri-ok butonu iki iş yapar (yalnızca Yönetici):
                //  • TRANSFER  → Transferi Geri Al (ters yönde aktarım, 042);
                //    zaten geri alınmışsa ve geri alma satırının kendisinde yok
                //  • diğerleri → Onaya Geri Gönder (040); YALNIZCA gerçekten
                //    Onay'dan geçmiş satırlarda (onayaGeriGonderilebilir):
                //    komisyon / PERSONEL / sabit gider / tekrar hariç
                onOnayaGonder={
                  !isYonetici
                    ? undefined
                    : isTransfer(i)
                      ? i.iade_of == null && !iadeEdilmis.has(i.id)
                        ? () => {
                            setDialogError('')
                            setGeriAlinacak(i)
                          }
                        : undefined
                      : onayaGeriGonderilebilir(i)
                        ? () => {
                            setDialogError('')
                            setOnayaGonderilecek(i)
                          }
                        : undefined
                }
              />
              )
            })}
          </div>
        )}
      </div>
      <div className="h-10" />

      <ConfirmDialog
        open={deleting !== null}
        title={deleting && isTransfer(deleting) ? 'Aktarımı sil' : 'İşlemi sil'}
        message={
          deleting && isTransfer(deleting)
            ? 'Bu aktarım kayıtlardan tamamen silinecek ve çöp kutusuna düşmez. Geçmişi korumak için silmek yerine geri-ok ile "Transferi Geri Al" yapabilirsiniz.'
            : 'Bu işlemi silmek istiyor musunuz?'
        }
        confirmLabel="Sil"
        danger
        busy={deleteIslem.isPending}
        error={dialogError}
        onConfirm={() => void onConfirmDelete()}
        onCancel={() => setDeleting(null)}
      />

      <ConfirmDialog
        open={onayaGonderilecek !== null}
        title="Onaya Geri Gönder"
        message="Bu işlemi tekrar onaya göndermek ister misiniz?"
        confirmLabel="Gönder"
        busy={onayaGeriGonder.isPending}
        error={dialogError}
        onConfirm={() => void onConfirmOnayaGonder()}
        onCancel={() => setOnayaGonderilecek(null)}
      />

      <ConfirmDialog
        open={geriAlinacak !== null}
        title="Transferi Geri Al"
        message={
          geriAlinacak
            ? `${formatTL(geriAlinacak.kurus)} ${
                ODEME_YONTEMI_LABELS[geriAlinacak.odeme_yontemi ?? 'NAKIT']
              } hesabına geri dönecek. Onaylıyor musunuz?`
            : ''
        }
        confirmLabel="Geri Al"
        busy={transferGeriAl.isPending}
        error={dialogError}
        onConfirm={() => void onConfirmGeriAl()}
        onCancel={() => setGeriAlinacak(null)}
      />

      {/* Tarih aralığı modal */}
      <Dialog.Root
        open={dateModal.open}
        onOpenChange={(next) => {
          if (!next) setDateModal((m) => ({ ...m, open: false }))
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="modal-backdrop fixed inset-0 z-50 bg-black/45" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-64px)] max-w-[300px] -translate-x-1/2 -translate-y-1/2 outline-none">
            <div className="modal-pop rounded-[20px] bg-white px-[22px] py-6 shadow-[0_20px_50px_rgba(0,0,0,0.25)]">
              <Dialog.Title className="mb-4 text-[17px] font-bold text-ink">
                Tarih Aralığı Seç
              </Dialog.Title>
              <Dialog.Description className="sr-only">
                İşlemleri tarih aralığına göre filtreler.
              </Dialog.Description>
              <div className="mb-5 flex flex-col gap-3">
                <div>
                  <div className="mb-[6px] text-[11px] font-bold uppercase tracking-[0.6px] text-faint">
                    BAŞLANGIÇ
                  </div>
                  <input
                    type="date"
                    value={dateModal.start}
                    onChange={(e) => setDateModal((m) => ({ ...m, start: e.target.value }))}
                    className="w-full rounded-[12px] border-none bg-field px-[14px] py-[13px] text-[15px] text-ink outline-none"
                  />
                </div>
                <div>
                  <div className="mb-[6px] text-[11px] font-bold uppercase tracking-[0.6px] text-faint">
                    BİTİŞ
                  </div>
                  <input
                    type="date"
                    value={dateModal.end}
                    onChange={(e) => setDateModal((m) => ({ ...m, end: e.target.value }))}
                    className="w-full rounded-[12px] border-none bg-field px-[14px] py-[13px] text-[15px] text-ink outline-none"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setDateModal((m) => ({ ...m, open: false }))}
                  className="flex-1 cursor-pointer rounded-[12px] bg-field py-3 text-sm font-semibold text-ink"
                >
                  İptal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (dateModal.start && dateModal.end && dateModal.start <= dateModal.end) {
                      setCalendar({ kind: 'CUSTOM', start: dateModal.start, end: dateModal.end })
                      setDateModal((m) => ({ ...m, open: false }))
                    }
                  }}
                  className="flex-1 cursor-pointer rounded-[12px] bg-ink py-3 text-sm font-semibold text-white"
                >
                  Onayla
                </button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  )
}
