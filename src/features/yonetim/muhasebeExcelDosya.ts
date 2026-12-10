import type { Row, SheetData } from 'write-excel-file/universal'
import { formatDateDots } from '../../lib/dates'
import { excelSeriTarih, excelSeriZaman } from '../finans/excel'
import { XLSX_MIME } from '../finans/excelDosya'
import { ayEtiketi } from '../kayit/fatura'
import { ayAraligi, type MuhasebeVerisi } from './muhasebeExcel'

const TL_FORMAT = '#,##0.00 "₺";[Red]-#,##0.00 "₺"'
const TARIH_FORMAT = 'dd.mm.yyyy'
const ZAMAN_FORMAT = 'dd.mm.yyyy hh:mm'

type Hucre = Row[number]

function baslik(basliklar: readonly string[]): Row {
  return basliklar.map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#E8F5EC' }))
}

/** kuruş → Excel sayısı. Hesaplar tam sayı kuruşta yapıldı; bölme yalnızca gösterim için. */
function tl(kurus: number): Hucre {
  return { value: kurus / 100, type: Number, format: TL_FORMAT }
}

function tarih(iso: string): Hucre {
  // seri numarası + biçim: kütüphanenin Date → saat dilimi dönüşümüne hiç girilmez
  return iso ? { value: excelSeriTarih(iso), type: Number, format: TARIH_FORMAT } : null
}

function metin(s: string): Hucre {
  // sharedStrings'e yazılır — "=..." ile başlayan metin formül OLMAZ
  return s ? { value: s, type: String } : null
}

function etiket(value: string): Hucre {
  return { value, fontWeight: 'bold' }
}

function oran(o: number | null): Hucre {
  return o === null ? null : { value: `%${o}`, type: String }
}

const SATIS_BASLIK = [
  'Fatura Tarihi', 'Fatura No', 'Plaka', 'Müşteri', 'Müşteri Tipi', 'Cari', 'İş Tarihi', 'Paket',
  'KDV Oranı', 'Tutar (KDV dâhil)', 'KDV', 'Matrah', 'Toplu Fatura',
] as const
const SATIS_GENISLIK = [12, 18, 13, 24, 14, 20, 12, 18, 9, 16, 13, 14, 11]

const ALIS_BASLIK = [
  'Tarih', 'Belge', 'Belge No', 'Açıklama', 'Kategori', 'Ödeme Yöntemi', 'KDV Oranı', 'Tutar (KDV dâhil)', 'KDV', 'Matrah',
] as const
const ALIS_GENISLIK = [12, 9, 18, 34, 18, 15, 9, 16, 13, 14]

const KESILMEMIS_BASLIK = ['İş Tarihi', 'Plaka', 'Müşteri', 'Cari', 'Paket', 'Tutar (KDV dâhil)'] as const
const KESILMEMIS_GENISLIK = [12, 13, 24, 20, 18, 16]

function ozetVerisi(v: MuhasebeVerisi, isletmeAdi: string, olusturan: string): SheetData {
  const o = v.ozet
  const aralik = ayAraligi(v.ay)
  const satirlar: SheetData = [
    [etiket('İşletme'), isletmeAdi],
    [etiket('Dönem'), ayEtiketi(`${v.ay}-01`)],
    [etiket('Tarih aralığı'), aralik ? `${formatDateDots(aralik.baslangic)} – ${formatDateDots(aralik.bitis)}` : null],
    [null],
    [etiket('SATIŞ FATURALARI')],
    [etiket('Fatura adedi'), { value: o.satis.adet, type: Number }],
    [etiket('Toplam (KDV dâhil)'), tl(o.satis.brut)],
    [etiket('Matrah'), tl(o.satis.matrah)],
    [etiket('Hesaplanan KDV'), tl(o.satis.kdv)],
  ]
  if (o.satisOranlar.length > 1) {
    for (const r of o.satisOranlar) {
      satirlar.push([`  %${r.oran} · ${r.adet} fatura`, tl(r.matrah), tl(r.kdv)])
    }
  }
  satirlar.push(
    [null],
    [etiket('ALIŞ BELGELERİ')],
    [etiket('Gider faturası'), { value: o.alis.faturaAdet, type: Number }],
    [etiket('Fiş'), { value: o.alis.fisAdet, type: Number }],
    [etiket('Toplam (KDV dâhil)'), tl(o.alis.brut)],
    [etiket('İndirilecek KDV'), tl(o.alis.indirilecekKdv)],
    [null],
    [etiket(o.odenecekKdv < 0 ? 'Devreden KDV (tahmini)' : 'Ödenecek KDV (tahmini)'), tl(Math.abs(o.odenecekKdv))],
    [null],
    [etiket('Faturası kesilmemiş iş'), { value: o.kesilmemis.adet, type: Number }],
    [etiket('Kesilmemiş toplam'), tl(o.kesilmemis.brut)],
  )
  const notlar: string[] = []
  if (o.kesilmemis.tutarsiz > 0) {
    notlar.push(`${o.kesilmemis.tutarsiz} kesilmemiş işin tutarı ve paket fiyatı yok; toplama girmedi.`)
  }
  if (o.tutarsizFaturaAdet > 0) {
    notlar.push(`${o.tutarsizFaturaAdet} kesilmiş faturanın tutarı yok; satışa ve KDV'ye girmedi, kayıtta düzeltilmeli.`)
  }
  if (o.belgesizGiderAdet > 0) {
    notlar.push(`${o.belgesizGiderAdet} onaylı giderde belge yok ya da belgesiz; Alış sayfasında yer almaz.`)
  }
  notlar.push('KDV tahminidir, beyannamenin yerini tutmaz.')
  for (const n of notlar) satirlar.push([etiket('Not'), n])
  satirlar.push(
    [null],
    [etiket('Oluşturan'), olusturan || null],
    [etiket('Oluşturulma'), { value: excelSeriZaman(new Date().toISOString()), type: Number, format: ZAMAN_FORMAT }],
  )
  return satirlar
}

export interface MuhasebeDosyaGirdisi {
  veri: MuhasebeVerisi
  isletmeAdi: string
  olusturan: string
  dosyaAdi: string
}

/**
 * Muhasebe Excel'i: Özet, Satış, Alış, Kesilmemiş sayfaları. Kütüphane yalnızca
 * burada, oluşturma anında yüklenir (ayrı chunk).
 */
export async function muhasebeDosyasiOlustur(a: MuhasebeDosyaGirdisi): Promise<File> {
  const { veri } = a
  const { default: writeExcelFile } = await import('write-excel-file/universal')
  const satisToplam: Row = [
    etiket('Toplam'), null, null, null, null, null, null, null, null,
    tl(veri.ozet.satis.brut), tl(veri.ozet.satis.kdv), tl(veri.ozet.satis.matrah), null,
  ]
  const alisToplam: Row = [
    etiket('Toplam'), null, null, null, null, null, null,
    tl(veri.ozet.alis.brut), tl(veri.ozet.alis.indirilecekKdv), tl(veri.ozet.alis.brut - veri.ozet.alis.indirilecekKdv),
  ]
  const blob = await writeExcelFile(
    [
      {
        data: ozetVerisi(veri, a.isletmeAdi, a.olusturan),
        sheet: 'Özet',
        columns: [{ width: 28 }, { width: 52 }, { width: 16 }],
      },
      {
        data: [
          baslik(SATIS_BASLIK),
          ...veri.satis.map((s): Row => [
            tarih(s.faturaTarihi), metin(s.faturaNo), metin(s.plaka), metin(s.musteri), metin(s.musteriTipi),
            metin(s.cari), tarih(s.isTarihi), metin(s.paket), oran(s.kdvOrani), tl(s.brut), tl(s.kdv), tl(s.matrah),
            s.toplu ? 'Evet' : null,
          ]),
          ...(veri.satis.length > 0 ? [satisToplam] : []),
        ],
        sheet: 'Satış Faturaları',
        columns: SATIS_GENISLIK.map((width) => ({ width })),
        stickyRowsCount: 1,
      },
      {
        data: [
          baslik(ALIS_BASLIK),
          ...veri.alis.map((s): Row => [
            tarih(s.tarih), s.belgeTuru, metin(s.belgeNo), metin(s.aciklama), metin(s.kategori), metin(s.yontem),
            oran(s.kdvOrani), tl(s.brut), tl(s.kdv), tl(s.matrah),
          ]),
          ...(veri.alis.length > 0 ? [alisToplam] : []),
        ],
        sheet: 'Alış Belgeleri',
        columns: ALIS_GENISLIK.map((width) => ({ width })),
        stickyRowsCount: 1,
      },
      {
        data: [
          baslik(KESILMEMIS_BASLIK),
          ...veri.kesilmemis.map((s): Row => [
            tarih(s.isTarihi), metin(s.plaka), metin(s.musteri), metin(s.cari), metin(s.paket),
            s.brut === null ? null : tl(s.brut),
          ]),
        ],
        sheet: 'Kesilmemiş',
        columns: KESILMEMIS_GENISLIK.map((width) => ({ width })),
        stickyRowsCount: 1,
      },
    ],
    { fontFamily: 'Calibri', fontSize: 11 },
  ).toBlob()
  return new File([blob], a.dosyaAdi, { type: XLSX_MIME })
}
