-- ============================================================
-- PilotGarage — 069: Harici iş emri aktarımı + haftalık toplu fatura + vade günü
-- ============================================================
-- Owner 2026-12-01/02: Arabam.com TEK BÜTÜN bir müşteridir — yaptığımız her iş
-- (ekspertiz, mobil ekspertiz, boyama/uygulama; referans/yer adı önemli değil
-- ama kayda işlenir) HAFTALIK tek faturada kesilir, aynı şirket AYLIK öder
-- (iş ayının bir sonraki ayının ~17'si). İşlerin asıl kaydı eksper.mobi'de;
-- uygulamaya her gün otomatik aktarılır.
--
-- 1) cari_isletmeler.vade_gunu (1–28, NULL = yok) + fatura_periyodu
--    (HAFTALIK/AYLIK, NULL = yok): carinin ödeme/fatura düzeni. Vade = iş
--    ayının BİR SONRAKİ ayının vade_gunu'dür; istemci hesaplar (saklanmaz).
--
-- 2) kayitlar.harici_kaynak / harici_id: kaydın geldiği panel ve oradaki iş
--    emri no. (işletme, kaynak, id) tekil → aynı iş iki kez aktarılamaz,
--    aktarım tekrar tekrar çalıştırılabilir. İstemci yazamaz (INSERT grant'i
--    yok; UPDATE'i trigger reddeder).
--
-- 3) harici_is_emri_aktar(business, cari, kaynak, items jsonb): her iş için
--    TAMAMLANDI + vadeli (068) kayıt açar → cariye borç yazılır, kasa geliri
--    DOĞMAZ; gelir kasaya cari tahsilatında girer (owner kararı 2026-12-01).
--    Yetki: finans, ya da veritabanı sahibi oturumu (SQL editörü / otomasyon:
--    role GUC 'none'). PostgREST her istekte role'ü authenticated/anon yapar,
--    yani istemciden yalnızca finans çağırabilir.
--    Toplu aktarım "yeni kayıt" bildirimi ÜRETMEZ (günde onlarca iş).
--    Strip trigger'ları (034/066/068) app.harici_aktar bayrağında atlanır —
--    bayrak yalnızca bu RPC'lerin içinde, işlem-yerel kurulur (026 app.geri_al
--    deseni). Doğrulamalar (aynı işletmenin carisi, CHECK'ler) aynen çalışır.
--
-- 4) toplu_faturalar + kayitlar.toplu_fatura_id: tek fatura birçok kayda
--    işlenir. toplu_fatura_kes(cari, bas, bit, no, tarih, kdv) dönemin
--    TAMAMLANDI + faturasız kayıtlarını o faturaya bağlar (fatura_no/tarihi/
--    kesildi/kdv kayıtlara yazılır → 066'nın KDV özeti aynen çalışır);
--    toplu_fatura_iptal geri alır. 066'nın kayıt başına tekil fatura no
--    index'i yalnızca TEKİL faturalı kayıtlara daraltılır; toplu fatura
--    numarası kendi tablosunda tekil ve tekil faturalarla çakışamaz.
--
-- Kasa/Onay davranışı değişmez. Frontend sırası: istemci yeni kolonları
-- okur (kayıtlar `*`, cari select'i) → bu migration frontend'den ÖNCE.
-- Smoke test PASS 48.
-- ============================================================

-- ── 1) cari ödeme düzeni ──

alter table public.cari_isletmeler
  add column vade_gunu smallint check (vade_gunu is null or vade_gunu between 1 and 28),
  add column fatura_periyodu text check (fatura_periyodu is null or fatura_periyodu in ('HAFTALIK', 'AYLIK'));

comment on column public.cari_isletmeler.vade_gunu is
  'Ödeme günü (069): iş ayının BİR SONRAKİ ayının bu günü beklenir. NULL = belirsiz.';
comment on column public.cari_isletmeler.fatura_periyodu is
  'Fatura düzeni (069): HAFTALIK / AYLIK toplu fatura. NULL = iş başına.';

-- ── 2) harici kimlik ──

alter table public.kayitlar
  add column harici_kaynak text check (harici_kaynak is null or harici_kaynak in ('EKSPER', 'PILOTGARAGE')),
  add column harici_id text check (harici_id is null or length(harici_id) between 1 and 64),
  add constraint kayitlar_harici_ikili_chk check ((harici_kaynak is null) = (harici_id is null));

create unique index kayitlar_harici_ux
  on public.kayitlar (business_id, harici_kaynak, harici_id) where harici_id is not null;

comment on column public.kayitlar.harici_id is
  'Kaydın geldiği paneldeki iş emri no (069). Yalnızca aktarım RPC''si yazar.';

-- ── 4a) toplu faturalar ──

create table public.toplu_faturalar (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  cari_isletme_id uuid references public.cari_isletmeler (id) on delete set null,
  donem_bas date not null,
  donem_bit date not null,
  fatura_no text not null check (length(fatura_no) between 1 and 40),
  fatura_tarihi date not null,
  kdv_orani smallint not null check (kdv_orani in (0, 1, 10, 20)),
  adet int not null check (adet > 0),
  tutar numeric(12,2) not null check (tutar > 0),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  check (donem_bit >= donem_bas)
);

create unique index toplu_faturalar_no_ux on public.toplu_faturalar (business_id, lower(fatura_no));
create index toplu_faturalar_cari_idx on public.toplu_faturalar (cari_isletme_id, donem_bas);

alter table public.toplu_faturalar enable row level security;
create policy toplu_faturalar_select on public.toplu_faturalar
  for select using (public.is_finance(business_id));
revoke all on public.toplu_faturalar from anon;
revoke insert, update, delete on public.toplu_faturalar from authenticated;
grant select on public.toplu_faturalar to authenticated;

alter table public.kayitlar
  add column toplu_fatura_id uuid references public.toplu_faturalar (id) on delete set null;
create index kayitlar_toplu_fatura_idx on public.kayitlar (toplu_fatura_id) where toplu_fatura_id is not null;

-- 066: kayıt başına tekil fatura no artık yalnızca TEKİL (toplu olmayan) faturalarda
drop index if exists public.kayitlar_fatura_no_ux;
create unique index kayitlar_fatura_no_ux
  on public.kayitlar (business_id, lower(fatura_no))
  where fatura_no is not null and toplu_fatura_id is null;

-- ── harici kimlik + toplu fatura bağı istemciden değiştirilemez ──

create or replace function public.kayit_harici_koru()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if current_setting('app.harici_aktar', true) = '1'
     or current_setting('app.geri_al', true) = '1' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.harici_id is not null or new.toplu_fatura_id is not null then
      raise exception 'Harici kayıt ve toplu fatura bağı yalnızca otomasyonla yazılır.';
    end if;
  elsif new.harici_kaynak is distinct from old.harici_kaynak
        or new.harici_id is distinct from old.harici_id
        or (new.toplu_fatura_id is distinct from old.toplu_fatura_id
            and not (new.toplu_fatura_id is null
                     and not exists (select 1 from toplu_faturalar where id = old.toplu_fatura_id))) then
    raise exception 'Harici kayıt kimliği ve toplu fatura bağı değiştirilemez.';
  end if;
  -- toplu faturaya bağlı kaydın fatura alanları yalnızca toplu fatura üzerinden değişir
  if tg_op = 'UPDATE' and old.toplu_fatura_id is not null and new.toplu_fatura_id is not null
     and (new.fatura_no is distinct from old.fatura_no
          or new.fatura_tarihi is distinct from old.fatura_tarihi
          or new.fatura_kesildi is distinct from old.fatura_kesildi
          or new.kdv_orani is distinct from old.kdv_orani) then
    raise exception 'Bu kayıt haftalık toplu faturaya bağlı — faturayı İşletme Detay''dan iptal edip yeniden kesin.';
  end if;
  return new;
end;
$$;

drop trigger if exists kayit_harici_koru_bi on public.kayitlar;
create trigger kayit_harici_koru_bi
before insert or update on public.kayitlar
for each row execute function public.kayit_harici_koru();

-- ── strip trigger'ları: aktarım bayrağında finans alanlarını silme (gövdeler 034/066/068 birebir) ──

create or replace function public.kayit_finans_alanlari()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_finance(new.business_id)
     and current_setting('app.harici_aktar', true) is distinct from '1' then
    if tg_op = 'UPDATE' then
      new.tutar := old.tutar;
      new.odeme_yontemi := old.odeme_yontemi;
      new.komisyon := old.komisyon;
    else
      new.tutar := null;
      new.odeme_yontemi := null;
      new.komisyon := null;
    end if;
  end if;
  -- komisyon yalnızca kredi kartında anlamlı
  if new.odeme_yontemi is distinct from 'KREDI_KARTI' then
    new.komisyon := null;
  end if;
  return new;
end;
$$;

create or replace function public.kayit_fatura_alanlari()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_finance(new.business_id)
     and current_setting('app.harici_aktar', true) is distinct from '1' then
    if tg_op = 'UPDATE' then
      new.fatura_no := old.fatura_no;
      new.fatura_tarihi := old.fatura_tarihi;
      new.fatura_kesildi := old.fatura_kesildi;
      new.kdv_orani := old.kdv_orani;
    else
      new.fatura_no := null;
      new.fatura_tarihi := null;
      new.fatura_kesildi := false;
      new.kdv_orani := 20;
    end if;
  end if;
  new.fatura_no := nullif(btrim(new.fatura_no), '');
  return new;
end;
$$;

create or replace function public.kayit_cari_alani()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_cari_business uuid;
begin
  if not public.is_finance(new.business_id)
     and current_setting('app.harici_aktar', true) is distinct from '1' then
    if tg_op = 'UPDATE' then
      if not (old.cari_isletme_id is not null and new.cari_isletme_id is null
              and not exists (select 1 from cari_isletmeler where id = old.cari_isletme_id)) then
        new.cari_isletme_id := old.cari_isletme_id;
      end if;
    else
      new.cari_isletme_id := null;
    end if;
  end if;

  if new.cari_isletme_id is not null then
    select business_id into v_cari_business from cari_isletmeler where id = new.cari_isletme_id;
    if v_cari_business is distinct from new.business_id then
      raise exception 'Seçilen cari hesap bu işletmeye ait değil.';
    end if;
  end if;

  if tg_op = 'UPDATE' and old.durum = 'TAMAMLANDI'
     and new.cari_isletme_id is distinct from old.cari_isletme_id
     and not (new.cari_isletme_id is null and old.cari_isletme_id is not null
              and not exists (select 1 from cari_isletmeler where id = old.cari_isletme_id)) then
    raise exception 'Tamamlanmış kaydın cari (vadeli) bilgisi değiştirilemez — önce durumu değiştirin.';
  end if;
  return new;
end;
$$;

-- ── notif_yeni_kayit: 026 gövdesi birebir + toplu aktarımda bildirim yok ──

create or replace function public.notif_yeni_kayit()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_creator text;
begin
  if current_setting('app.geri_al', true) = '1'
     or current_setting('app.harici_aktar', true) = '1' then
    return new;
  end if;
  select full_name into v_creator from profiles where id = new.created_by;
  insert into notifications (profile_id, business_id, type, baslik, body, link)
  select bm.profile_id, new.business_id, 'KAYIT', 'Yeni kayıt oluşturuldu',
         new.plaka
           || case when new.musteri_adi <> '' then ' — ' || new.musteri_adi else '' end
           || ' • ' || coalesce(nullif(v_creator, ''), 'Bilinmiyor'),
         '/kayit/' || new.id
  from business_members bm
  join profiles p on p.id = bm.profile_id
  where bm.business_id = new.business_id
    and p.status = 'ACTIVE'
    and (new.created_by is null or bm.profile_id <> new.created_by);
  return new;
end;
$$;

-- ── yetki yardımcısı: finans ya da veritabanı sahibi oturumu (SQL editörü / otomasyon) ──

create or replace function public.otomasyon_ya_da_finans(p_business uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_finance(p_business)
      -- SQL editörü / otomasyon: SET ROLE yok ('none') ya da sahip rolleri;
      -- PostgREST her istekte role'ü anon/authenticated yapar
      or coalesce(current_setting('role', true), 'none') in ('none', 'postgres', 'supabase_admin')
$$;
revoke all on function public.otomasyon_ya_da_finans(uuid) from public;
revoke all on function public.otomasyon_ya_da_finans(uuid) from anon, authenticated;

-- ── 3) aktarım ──

create or replace function public.harici_is_emri_aktar(
  p_business uuid, p_cari uuid, p_kaynak text, p_items jsonb
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  it jsonb;
  v_id uuid;
  v_eklenen int := 0;
  v_atlanan int := 0;
  v_cari_business uuid;
  v_tutar numeric;
  v_tarih date;
begin
  if not otomasyon_ya_da_finans(p_business) then
    raise exception 'Harici aktarım yetkisi yok.';
  end if;
  if p_kaynak not in ('EKSPER', 'PILOTGARAGE') then
    raise exception 'Bilinmeyen kaynak: %', p_kaynak;
  end if;
  select business_id into v_cari_business from cari_isletmeler where id = p_cari;
  if v_cari_business is distinct from p_business then
    raise exception 'Cari hesap bu işletmeye ait değil.';
  end if;
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'Aktarım listesi dizi olmalı.';
  end if;

  perform pg_advisory_xact_lock(hashtext('harici:' || p_business::text || ':' || p_kaynak));
  perform set_config('app.harici_aktar', '1', true);

  for it in select * from jsonb_array_elements(p_items) loop
    v_tutar := nullif(it->>'tutar', '')::numeric;
    v_tarih := (it->>'tarih')::date;
    if coalesce(btrim(it->>'id'), '') = '' or coalesce(btrim(it->>'plaka'), '') = ''
       or v_tarih is null or v_tutar is null or v_tutar <= 0 or v_tutar <> round(v_tutar, 2) then
      raise exception 'Geçersiz iş emri satırı: %', it;
    end if;

    insert into kayitlar
      (business_id, plaka, marka, musteri_adi, tarih, durum, tutar, cari_isletme_id,
       notlar, musteri_tipi, harici_kaynak, harici_id, created_by)
    values
      (p_business, upper(btrim(it->>'plaka')), left(coalesce(btrim(it->>'arac'), ''), 40),
       left(coalesce(btrim(it->>'musteri'), ''), 64), v_tarih, 'TAMAMLANDI', v_tutar, p_cari,
       left(coalesce(btrim(it->>'not'), ''), 500),
       case when p_kaynak = 'EKSPER' then 'ARABAM' else null end,
       p_kaynak, btrim(it->>'id'), null)
    on conflict (business_id, harici_kaynak, harici_id) where harici_id is not null do nothing
    returning id into v_id;

    if v_id is null then
      v_atlanan := v_atlanan + 1;
    else
      v_eklenen := v_eklenen + 1;
    end if;
    v_id := null;
  end loop;

  perform set_config('app.harici_aktar', '', true);
  perform log_audit('HARICI_AKTAR', 'kayitlar', p_kaynak,
    jsonb_build_object('business_id', p_business, 'cari', p_cari,
                       'eklenen', v_eklenen, 'atlanan', v_atlanan));
  return jsonb_build_object('eklenen', v_eklenen, 'atlanan', v_atlanan);
end;
$$;
revoke all on function public.harici_is_emri_aktar(uuid, uuid, text, jsonb) from public;
revoke all on function public.harici_is_emri_aktar(uuid, uuid, text, jsonb) from anon;
grant execute on function public.harici_is_emri_aktar(uuid, uuid, text, jsonb) to authenticated;

-- ── 4b) toplu fatura kes / iptal ──

create or replace function public.toplu_fatura_kes(
  p_cari uuid, p_bas date, p_bit date, p_no text, p_tarih date, p_kdv smallint
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_business uuid;
  v_no text := nullif(btrim(p_no), '');
  v_adet int;
  v_tutar numeric;
  v_id uuid;
begin
  select business_id into v_business from cari_isletmeler where id = p_cari;
  if v_business is null then raise exception 'Cari hesap bulunamadı.'; end if;
  if not otomasyon_ya_da_finans(v_business) then
    raise exception 'Toplu fatura kesme yetkisi yok.';
  end if;
  if v_no is null or length(v_no) > 40 then raise exception 'Fatura numarası girin (en fazla 40 karakter).'; end if;
  if p_bas is null or p_bit is null or p_bit < p_bas then raise exception 'Geçersiz fatura dönemi.'; end if;
  if p_tarih is null or p_tarih > istanbul_today() then raise exception 'Fatura tarihi bugünden ileri olamaz.'; end if;
  if p_kdv not in (0, 1, 10, 20) then raise exception 'Geçersiz KDV oranı.'; end if;

  perform pg_advisory_xact_lock(hashtext('toplu_fatura:' || v_business::text));

  if exists (select 1 from toplu_faturalar where business_id = v_business and lower(fatura_no) = lower(v_no))
     or exists (select 1 from kayitlar where business_id = v_business and lower(fatura_no) = lower(v_no)) then
    raise exception 'Bu fatura numarası bu işletmede zaten kullanılmış.';
  end if;

  select count(*), sum(coalesce(k.tutar, p.price))
  into v_adet, v_tutar
  from kayitlar k left join paketler p on p.id = k.paket_id
  where k.cari_isletme_id = p_cari and k.durum = 'TAMAMLANDI'
    and not k.fatura_kesildi and k.tarih between p_bas and p_bit
    and coalesce(k.tutar, p.price) is not null;
  if v_adet = 0 then
    raise exception 'Bu dönemde faturalanacak tamamlanmış iş yok.';
  end if;

  insert into toplu_faturalar
    (business_id, cari_isletme_id, donem_bas, donem_bit, fatura_no, fatura_tarihi, kdv_orani, adet, tutar, created_by)
  values (v_business, p_cari, p_bas, p_bit, v_no, p_tarih, p_kdv, v_adet, v_tutar, auth.uid())
  returning id into v_id;

  perform set_config('app.harici_aktar', '1', true);
  update kayitlar k
  set fatura_no = v_no, fatura_tarihi = p_tarih, fatura_kesildi = true, kdv_orani = p_kdv,
      toplu_fatura_id = v_id
  from (select k2.id from kayitlar k2 left join paketler p on p.id = k2.paket_id
        where k2.cari_isletme_id = p_cari and k2.durum = 'TAMAMLANDI'
          and not k2.fatura_kesildi and k2.tarih between p_bas and p_bit
          and coalesce(k2.tutar, p.price) is not null) s
  where k.id = s.id;
  perform set_config('app.harici_aktar', '', true);

  perform log_audit('TOPLU_FATURA_KES', 'toplu_faturalar', v_id::text,
    jsonb_build_object('cari', p_cari, 'no', v_no, 'adet', v_adet, 'tutar', v_tutar,
                       'donem', jsonb_build_array(p_bas, p_bit)));
  return v_id;
end;
$$;
revoke all on function public.toplu_fatura_kes(uuid, date, date, text, date, smallint) from public;
revoke all on function public.toplu_fatura_kes(uuid, date, date, text, date, smallint) from anon;
grant execute on function public.toplu_fatura_kes(uuid, date, date, text, date, smallint) to authenticated;

create or replace function public.toplu_fatura_iptal(p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  f record;
begin
  select * into f from toplu_faturalar where id = p_id for update;
  if not found then raise exception 'Toplu fatura bulunamadı.'; end if;
  if not otomasyon_ya_da_finans(f.business_id) then
    raise exception 'Toplu fatura iptal yetkisi yok.';
  end if;
  perform set_config('app.harici_aktar', '1', true);
  update kayitlar
  set fatura_no = null, fatura_tarihi = null, fatura_kesildi = false, toplu_fatura_id = null
  where toplu_fatura_id = p_id;
  delete from toplu_faturalar where id = p_id;
  perform set_config('app.harici_aktar', '', true);
  perform log_audit('TOPLU_FATURA_IPTAL', 'toplu_faturalar', p_id::text,
    jsonb_build_object('no', f.fatura_no, 'adet', f.adet, 'tutar', f.tutar));
end;
$$;
revoke all on function public.toplu_fatura_iptal(uuid) from public;
revoke all on function public.toplu_fatura_iptal(uuid) from anon;
grant execute on function public.toplu_fatura_iptal(uuid) to authenticated;

-- ── kayit_vadeli_borc: 068 gövdesi + borç tarihi = İŞİN tarihi ──
-- 068 borcu tamamlandığı GÜNÜN tarihiyle yazıyordu; geçmiş günlerin işleri
-- aktarılınca hepsi bugüne yığılır, aylık alacak/vade takvimi bozulurdu.
-- Borç artık kaydın kendi tarihini taşır (iş hangi aya aitse o ayın alacağı).

create or replace function public.kayit_vadeli_borc()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_was_tamamlandi boolean;
  v_paket_name text;
  v_paket_price numeric;
  v_tutar numeric;
begin
  if current_setting('app.geri_al', true) = '1' then
    return new;
  end if;
  v_was_tamamlandi := tg_op = 'UPDATE' and old.durum = 'TAMAMLANDI';

  if new.cari_isletme_id is not null and new.durum = 'TAMAMLANDI' and not v_was_tamamlandi then
    if new.paket_id is not null then
      select name, price into v_paket_name, v_paket_price from paketler where id = new.paket_id;
    end if;
    v_tutar := coalesce(new.tutar, v_paket_price);
    if v_tutar is not null and v_tutar > 0 then
      insert into cari_hareketler
        (cari_isletme_id, tur, tutar, note, tarih, created_by, kayit_id)
      values
        (new.cari_isletme_id, 'GELIR', v_tutar,
         new.plaka || ' — ' || coalesce(v_paket_name, nullif(new.marka, ''), 'Servis'),
         new.tarih, auth.uid(), new.id)
      on conflict (kayit_id) where kayit_id is not null do nothing;
    end if;
  elsif v_was_tamamlandi and new.durum <> 'TAMAMLANDI' then
    delete from cari_hareketler where kayit_id = new.id and kasa_durumu = 'YOK';
  end if;
  return new;
end;
$$;
