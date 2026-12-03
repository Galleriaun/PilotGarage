-- ============================================================
-- PilotGarage — 071: Web sitesinden online randevu (web randevusu)
-- ============================================================
-- Owner 2026-12-03: PilotGarage Bornova Otogar'ın yeni sitesindeki
-- randevu formu uygulamaya düşsün; uygulamada "Web randevuları" olarak
-- görünsün ve tek dokunuşla ekspertiz kaydına dönüştürülebilsin.
--
-- 1) web_randevular: ad, telefon (5XXXXXXXXX — kayitlar.musteri_tel ile aynı
--    biçim), plaka, araç, paket ADI (site metni), tercih tarihi/saati, not,
--    KVKK onay zamanı, kaynak (gclid/utm — yalnızca izinli anahtarlar), IP'nin
--    SHA-256 özeti (ham IP saklanmaz), durum YENI/ARANDI/GELDI/IPTAL,
--    kayit_id (dönüşünce). İşletme sabit: SERVIS.
--    Okuma: işletmeye erişimi olan aktif kullanıcı (kayitlar ile aynı kapsam).
--    İstemci tabloya YAZAMAZ (yalnızca SELECT grant'i); her yazma RPC'den.
--
-- 2) web_randevu_olustur(...) — anon'a açık TEK fonksiyon. Anon key
--    uygulamanın paketinde herkese açık olduğundan tek başına yetmez: çağrı
--    site sunucusunun gizli anahtarını taşımalı (web_randevu_anahtar'da
--    yalnızca SHA-256 özeti durur; tablo hiçbir istemci rolüne açık değil).
--    Böylece IP'yi de sunucu verir ve güvenilir olur.
--    Spam/hız: bal tuzağı (p_tuzak dolu → sahte "ok", kayıt yok), aynı telefon
--    24 saatte ≤ 2, aynı IP saatte ≤ 5, işletme geneli saatte ≤ 30. Sayımlar
--    pg_advisory_xact_lock altında (oku→karar→yaz yarışı, 043/059 dersi).
--    Dönüş yalnızca {ok:true}: anonim çağırana kimlik/veri dönmez.
--    Bildirim: SERVIS üyeleri + aktif Yöneticiler, type 'KAYIT' (mevcut
--    "kayıt" bildirim tercihi; send-push değişmez), link /randevular.
--
-- 3) web_randevu_durum(id, durum) — YENI/ARANDI/IPTAL; GELDI yalnızca
--    dönüşümle. Dönüşmüş randevunun durumu değişmez.
--
-- 4) web_randevu_kayda_donustur(id, plaka, paket_id) — çağıranın adına
--    (created_by = auth.uid()) AKTIF kayıt açar; finans alanları strip
--    trigger'larıyla (034/066/068) her zamanki gibi korunur. Randevu GELDI +
--    kayit_id. Satır kilitli; ikinci dönüşüm reddedilir.
--
-- PARA YOK: randevu ve dönüşüm hiçbir işlem / cari hareket yazmaz; Onay ve
-- kasa akışlarına dokunulmadı. Kayıt bundan sonra normal yaşam döngüsünde.
-- Smoke test PASS 49.
-- ============================================================

create table public.web_randevular (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  ad_soyad text not null check (length(ad_soyad) between 2 and 80),
  telefon text not null check (telefon ~ '^5[0-9]{9}$'),
  plaka text not null default '' check (length(plaka) <= 15),
  arac text not null default '' check (length(arac) <= 80),
  paket text not null default '' check (length(paket) <= 80),
  tercih_tarih date,
  tercih_saat text check (tercih_saat is null or tercih_saat ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  notu text not null default '' check (length(notu) <= 500),
  kvkk_onay_at timestamptz not null,
  kaynak jsonb not null default '{}'::jsonb,
  ip_hash text,
  durum text not null default 'YENI' check (durum in ('YENI', 'ARANDI', 'GELDI', 'IPTAL')),
  kayit_id uuid references public.kayitlar (id) on delete set null,
  islem_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index web_randevular_business_idx on public.web_randevular (business_id, created_at desc);
create index web_randevular_telefon_idx on public.web_randevular (telefon, created_at desc);
create index web_randevular_ip_idx on public.web_randevular (ip_hash, created_at desc);

alter table public.web_randevular enable row level security;

create policy web_randevular_select on public.web_randevular
  for select using (public.can_access_business(business_id));

revoke all on public.web_randevular from public, anon, authenticated;
grant select on public.web_randevular to authenticated;

-- Site sunucusunun anahtarı (yalnızca özeti). Değer migration'da DEĞİL:
-- SQL editöründe ayrıca `insert into web_randevu_anahtar (anahtar_hash)
-- values (encode(sha256(convert_to('<anahtar>','UTF8')),'hex'))` ile girilir.
create table public.web_randevu_anahtar (
  anahtar_hash text primary key check (anahtar_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
alter table public.web_randevu_anahtar enable row level security;
revoke all on public.web_randevu_anahtar from public, anon, authenticated;

-- ── 2) anonim oluşturma ──

create or replace function public.web_randevu_olustur(
  p_anahtar text,
  p_ip text,
  p_ad text,
  p_telefon text,
  p_plaka text default '',
  p_arac text default '',
  p_paket text default '',
  p_tarih date default null,
  p_saat text default null,
  p_not text default '',
  p_kvkk boolean default false,
  p_tuzak text default '',
  p_kaynak jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_business uuid;
  v_tel text;
  v_ad text;
  v_ip_hash text;
  v_kaynak jsonb := '{}'::jsonb;
  v_key text;
  n int;
begin
  if p_anahtar is null or not exists (
    select 1 from web_randevu_anahtar
    where anahtar_hash = encode(sha256(convert_to(p_anahtar, 'UTF8')), 'hex')
  ) then
    raise exception 'web_randevu: yetkisiz';
  end if;

  -- bal tuzağı: botlar gizli alanı doldurur; başarı gibi görünür, iz bırakmaz
  if coalesce(p_tuzak, '') <> '' then
    return jsonb_build_object('ok', true);
  end if;

  if p_kvkk is not true then
    raise exception 'web_randevu: kvkk_onayi_gerekli';
  end if;

  v_ad := regexp_replace(trim(coalesce(p_ad, '')), '\s+', ' ', 'g');
  if length(v_ad) < 2 or length(v_ad) > 80 then
    raise exception 'web_randevu: gecersiz_ad';
  end if;

  v_tel := regexp_replace(coalesce(p_telefon, ''), '[^0-9]', '', 'g');
  if v_tel ~ '^905[0-9]{9}$' then v_tel := substr(v_tel, 3);
  elsif v_tel ~ '^05[0-9]{9}$' then v_tel := substr(v_tel, 2);
  end if;
  if v_tel !~ '^5[0-9]{9}$' then
    raise exception 'web_randevu: gecersiz_telefon';
  end if;

  if p_tarih is not null and (p_tarih < istanbul_today() or p_tarih > istanbul_today() + 60) then
    raise exception 'web_randevu: gecersiz_tarih';
  end if;
  if p_saat is not null and p_saat !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'web_randevu: gecersiz_saat';
  end if;
  if length(coalesce(p_plaka, '')) > 15 or length(coalesce(p_arac, '')) > 80
     or length(coalesce(p_paket, '')) > 80 or length(coalesce(p_not, '')) > 500 then
    raise exception 'web_randevu: alan_cok_uzun';
  end if;

  -- yalnızca izinli kaynak anahtarları, her biri en fazla 200 karakter
  if jsonb_typeof(p_kaynak) = 'object' then
    foreach v_key in array array['gclid', 'gbraid', 'wbraid', 'utm_source', 'utm_medium',
                                 'utm_campaign', 'utm_term', 'utm_content', 'sayfa'] loop
      if jsonb_typeof(p_kaynak -> v_key) = 'string' then
        v_kaynak := v_kaynak || jsonb_build_object(v_key, left(p_kaynak ->> v_key, 200));
      end if;
    end loop;
  end if;

  select id into v_business from businesses where code = 'SERVIS';
  if v_business is null then
    raise exception 'web_randevu: isletme_yok';
  end if;

  v_ip_hash := case when coalesce(p_ip, '') = '' then null
                    else encode(sha256(convert_to('pg-web-randevu:' || p_ip, 'UTF8')), 'hex') end;

  -- hız sınırları — sayım ve yazma tek kilit altında
  perform pg_advisory_xact_lock(hashtext('web_randevu:' || v_business));

  select count(*) into n from web_randevular
  where telefon = v_tel and created_at > now() - interval '24 hours';
  if n >= 2 then raise exception 'web_randevu: cok_fazla'; end if;

  if v_ip_hash is not null then
    select count(*) into n from web_randevular
    where ip_hash = v_ip_hash and created_at > now() - interval '1 hour';
    if n >= 5 then raise exception 'web_randevu: cok_fazla'; end if;
  end if;

  select count(*) into n from web_randevular
  where business_id = v_business and created_at > now() - interval '1 hour';
  if n >= 30 then raise exception 'web_randevu: cok_fazla'; end if;

  insert into web_randevular (business_id, ad_soyad, telefon, plaka, arac, paket,
                              tercih_tarih, tercih_saat, notu, kvkk_onay_at, kaynak, ip_hash)
  values (v_business, v_ad, v_tel, upper(trim(coalesce(p_plaka, ''))), trim(coalesce(p_arac, '')),
          trim(coalesce(p_paket, '')), p_tarih, p_saat, trim(coalesce(p_not, '')), now(), v_kaynak, v_ip_hash);

  insert into notifications (profile_id, business_id, type, baslik, body, link)
  select distinct p.id, v_business, 'KAYIT', 'Yeni web randevusu',
         v_ad || ' • ' || v_tel
           || case when p_tarih is not null then ' • ' || to_char(p_tarih, 'DD.MM.YYYY') else '' end
           || case when p_saat is not null then ' ' || p_saat else '' end,
         '/randevular'
  from profiles p
  where p.status = 'ACTIVE'
    and (p.role = 'YONETICI'
         or exists (select 1 from business_members bm
                    where bm.profile_id = p.id and bm.business_id = v_business));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.web_randevu_olustur(text, text, text, text, text, text, text, date, text, text, boolean, text, jsonb) from public;
grant execute on function public.web_randevu_olustur(text, text, text, text, text, text, text, date, text, text, boolean, text, jsonb) to anon, authenticated;

-- ── 3) durum ──

create or replace function public.web_randevu_durum(p_id uuid, p_durum text)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  r web_randevular%rowtype;
begin
  select * into r from web_randevular where id = p_id for update;
  if not found or not public.can_access_business(r.business_id) then
    raise exception 'Randevu bulunamadı';
  end if;
  if p_durum not in ('YENI', 'ARANDI', 'IPTAL') then
    raise exception 'Geçersiz durum';
  end if;
  if r.kayit_id is not null or r.durum = 'GELDI' then
    raise exception 'Kayda dönüşmüş randevunun durumu değişmez';
  end if;
  update web_randevular
  set durum = p_durum, islem_by = auth.uid(), updated_at = now()
  where id = p_id;
end;
$$;

revoke all on function public.web_randevu_durum(uuid, text) from public, anon;
grant execute on function public.web_randevu_durum(uuid, text) to authenticated;

-- ── 4) kayda dönüştür ──

create or replace function public.web_randevu_kayda_donustur(p_id uuid, p_plaka text, p_paket_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  r web_randevular%rowtype;
  v_kayit uuid;
  v_plaka text := upper(trim(coalesce(p_plaka, '')));
begin
  if auth.uid() is null then
    raise exception 'Giriş gerekli';
  end if;
  select * into r from web_randevular where id = p_id for update;
  if not found or not public.can_access_business(r.business_id) then
    raise exception 'Randevu bulunamadı';
  end if;
  if r.kayit_id is not null or r.durum = 'GELDI' then
    raise exception 'Bu randevu zaten kayda dönüştürüldü';
  end if;
  if v_plaka = '' then
    raise exception 'Plaka gerekli';
  end if;
  if p_paket_id is not null and not exists (
    select 1 from paketler where id = p_paket_id and business_id = r.business_id
  ) then
    raise exception 'Paket bu işletmeye ait değil';
  end if;

  insert into kayitlar (business_id, plaka, musteri_adi, musteri_tel, paket_id, notlar, created_by)
  values (r.business_id, v_plaka, r.ad_soyad, r.telefon, p_paket_id,
          trim(both e'\n' from
            'Web randevusu'
            || case when r.paket <> '' then e'\nPaket (site): ' || r.paket else '' end
            || case when r.arac <> '' then e'\nAraç: ' || r.arac else '' end
            || case when r.notu <> '' then e'\nNot: ' || r.notu else '' end),
          auth.uid())
  returning id into v_kayit;

  update web_randevular
  set durum = 'GELDI', kayit_id = v_kayit, islem_by = auth.uid(), updated_at = now()
  where id = p_id;

  return v_kayit;
end;
$$;

revoke all on function public.web_randevu_kayda_donustur(uuid, text, uuid) from public, anon;
grant execute on function public.web_randevu_kayda_donustur(uuid, text, uuid) to authenticated;

-- ── doğrulama (058 dersi: revoke tuttu mu) ──
do $$
begin
  if has_function_privilege('anon', 'public.web_randevu_durum(uuid,text)', 'execute')
     or has_function_privilege('anon', 'public.web_randevu_kayda_donustur(uuid,text,uuid)', 'execute')
     or has_table_privilege('anon', 'public.web_randevular', 'select')
     or has_table_privilege('anon', 'public.web_randevu_anahtar', 'select')
     or has_table_privilege('authenticated', 'public.web_randevu_anahtar', 'select') then
    raise exception '071: anon/authenticated yetkileri kapanmadı';
  end if;
end;
$$;
