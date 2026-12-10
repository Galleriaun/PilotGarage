-- ============================================================
-- PilotGarage — 074: Şirket evrakları
-- Baran'ın üç şirketinin (PGA, İLME, PLT) resmî evrakları: vekâletname,
-- imza sirküleri, vergi levhası, ticaret sicil gazetesi… PDF/JPG/PNG.
--
-- Bu evraklar kimlik ve imza içerir: bucket ÖZEL, dosyaya yalnızca
-- süreli imzalı URL ile erişilir. İşletmeden (SERVIS/GALERI) bağımsızdır;
-- görme/ekleme finans (Yönetici + aktif Muhasebe), silme ve şirket
-- unvanını değiştirme yalnızca Yönetici. Personel ve bekleyen kullanıcı
-- hiçbir satır görmez. Test: rls_smoke_test.sql PASS 52.
-- ============================================================

create or replace function public.evrak_erisimi()
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_yonetici()
      or (public.auth_is_active() and public.auth_role() = 'MUHASEBE')
$$;

-- anon da çağırabilmeli: depolama politikası anon isteğinde de değerlendirilir
-- ve izin hatası yerine false dönmeli (diğer RLS yardımcıları gibi).

-- ── Şirketler ────────────────────────────────────────────────

create table public.sirketler (
  id uuid primary key default gen_random_uuid(),
  kod text not null unique check (kod ~ '^[A-Z]{2,10}$'),
  kisa_ad text not null check (length(btrim(kisa_ad)) between 1 and 20),
  unvan text not null check (length(btrim(unvan)) between 1 and 200),
  sira int not null default 0,
  created_at timestamptz not null default now()
);

-- Unvanlar muhasebe gruplarındaki ticaret sicil belgelerinden; Yönetici düzeltebilir.
insert into public.sirketler (kod, kisa_ad, unvan, sira) values
  ('PGA', 'PGA', 'PGA Oto Ekspertiz Otomotiv Sanayi ve Ticaret Limited Şirketi', 1),
  ('ILME', 'İLME', 'İLME Oto Ekspertiz ve Otomotiv Limited Şirketi', 2),
  ('PLT', 'PLT', 'PLT Oto Ekspertiz Otomotiv Otelcilik Sanayi ve Ticaret Limited Şirketi', 3)
on conflict (kod) do nothing;

alter table public.sirketler enable row level security;

create policy sirketler_select on public.sirketler
  for select using (public.evrak_erisimi());

create policy sirketler_update on public.sirketler
  for update using (public.is_yonetici()) with check (public.is_yonetici());

revoke all on public.sirketler from anon, authenticated;
grant select on public.sirketler to authenticated;
grant update (unvan) on public.sirketler to authenticated;

-- ── Evraklar ─────────────────────────────────────────────────

create table public.sirket_evraklari (
  id uuid primary key default gen_random_uuid(),
  sirket_id uuid not null references public.sirketler(id) on delete restrict,
  tur text not null check (tur in (
    'VEKALETNAME', 'IMZA_SIRKULERI', 'VERGI_LEVHASI', 'TICARET_SICIL_GAZETESI',
    'FAALIYET_BELGESI', 'KIMLIK', 'DIGER')),
  baslik text not null check (length(btrim(baslik)) between 1 and 200),
  belge_tarihi date,
  gecerlilik_bitis date,
  aciklama text check (aciklama is null or length(aciklama) <= 1000),
  kaynak text check (kaynak is null or length(kaynak) <= 200),
  storage_path text not null unique,
  dosya_adi text not null check (length(dosya_adi) between 1 and 255),
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  boyut int not null check (boyut > 0 and boyut <= 20971520),
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  constraint sirket_evraklari_yol check (
    storage_path ~ ('^' || sirket_id::text || '/[A-Za-z0-9._-]+\.(pdf|jpg|png)$'))
);

create index sirket_evraklari_sirket_idx on public.sirket_evraklari (sirket_id, tur);

-- created_by istemciden gelmez: her zaman oturum sahibi (SQL editöründe null)
create or replace function public.sirket_evraklari_sahip()
returns trigger
language plpgsql set search_path = public
as $$
begin
  new.created_by := auth.uid();
  new.created_at := now();
  return new;
end;
$$;

create trigger sirket_evraklari_sahip
  before insert on public.sirket_evraklari
  for each row execute function public.sirket_evraklari_sahip();

create or replace function public.sirket_evraklari_audit()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform log_audit('EVRAK_EKLE', 'sirket_evraklari', new.id::text,
      jsonb_build_object('sirket_id', new.sirket_id, 'tur', new.tur, 'baslik', new.baslik));
    return new;
  end if;
  perform log_audit('EVRAK_SIL', 'sirket_evraklari', old.id::text,
    jsonb_build_object('sirket_id', old.sirket_id, 'tur', old.tur, 'baslik', old.baslik,
                       'storage_path', old.storage_path));
  return old;
end;
$$;

revoke execute on function public.sirket_evraklari_audit() from public, anon, authenticated;
revoke execute on function public.sirket_evraklari_sahip() from public, anon, authenticated;

create trigger sirket_evraklari_audit
  after insert or delete on public.sirket_evraklari
  for each row execute function public.sirket_evraklari_audit();

alter table public.sirket_evraklari enable row level security;

create policy sirket_evraklari_select on public.sirket_evraklari
  for select using (public.evrak_erisimi());

create policy sirket_evraklari_insert on public.sirket_evraklari
  for insert with check (public.evrak_erisimi());

-- Başlık/tür/tarih düzeltmesi finans; dosya ve şirket değişmez (sütun izni)
create policy sirket_evraklari_update on public.sirket_evraklari
  for update using (public.evrak_erisimi()) with check (public.evrak_erisimi());

create policy sirket_evraklari_delete on public.sirket_evraklari
  for delete using (public.is_yonetici());

revoke all on public.sirket_evraklari from anon, authenticated;
grant select, insert, delete on public.sirket_evraklari to authenticated;
grant update (tur, baslik, belge_tarihi, gecerlilik_bitis, aciklama, kaynak)
  on public.sirket_evraklari to authenticated;

-- ── Depolama: özel bucket, yol = {sirket_id}/{uuid}.{pdf|jpg|png} ──

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sirket-evraklari', 'sirket-evraklari', false, 20971520,
        array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy sirket_evrak_dosya_read on storage.objects
  for select using (
    bucket_id = 'sirket-evraklari'
    and public.evrak_erisimi()
  );

create policy sirket_evrak_dosya_write on storage.objects
  for insert with check (
    bucket_id = 'sirket-evraklari'
    and public.evrak_erisimi()
    and exists (select 1 from public.sirketler s
                where s.id::text = (storage.foldername(name))[1])
  );

-- Üzerine yazma yok (update politikası yok); silme yalnızca Yönetici
create policy sirket_evrak_dosya_delete on storage.objects
  for delete using (
    bucket_id = 'sirket-evraklari'
    and public.is_yonetici()
  );
