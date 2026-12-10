-- ============================================================
-- PilotGarage — 076: Potansiyel cari (kurumsal satış takibi)
-- Geliştirme planı: otogar çevresindeki galeriler, filo kiralama,
-- sigorta acenteleri, banka taşıt kredisi birimleri gibi adaylar.
-- Kim, kiminle görüşüldü, sıradaki adım ve tarihi. Para hareketi YOK;
-- kazanılan aday normal cari olarak İşletmeler'den açılır.
-- Görme/yazma yalnızca finans (Yönetici + o işletmenin Muhasebe'si).
-- Test: rls_smoke_test.sql PASS 54.
-- ============================================================

create table if not exists public.potansiyel_cariler (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  ad text not null check (length(btrim(ad)) between 1 and 120),
  tur text not null check (tur in ('GALERI', 'FILO', 'SIGORTA', 'BANKA', 'BAYI', 'DIGER')),
  yetkili text not null default '' check (length(yetkili) <= 80),
  telefon text not null default '' check (length(telefon) <= 20),
  durum text not null default 'YENI' check (durum in ('YENI', 'GORUSULDU', 'TEKLIF', 'KAZANILDI', 'KAYBEDILDI')),
  son_gorusme date,
  sonraki_adim text not null default '' check (length(sonraki_adim) <= 300),
  sonraki_tarih date,
  notu text not null default '' check (length(notu) <= 1000),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists potansiyel_cariler_business_idx on public.potansiyel_cariler (business_id, durum);

create or replace function public.potansiyel_cari_damga()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
    end if;
    new.created_at := now();
  else
    new.business_id := old.business_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function public.potansiyel_cari_damga() from public, anon, authenticated;

drop trigger if exists potansiyel_cari_damga_bi on public.potansiyel_cariler;
create trigger potansiyel_cari_damga_bi
before insert or update on public.potansiyel_cariler
for each row execute function public.potansiyel_cari_damga();

alter table public.potansiyel_cariler enable row level security;

drop policy if exists potansiyel_select on public.potansiyel_cariler;
create policy potansiyel_select on public.potansiyel_cariler
  for select using (public.is_finance(business_id));

drop policy if exists potansiyel_insert on public.potansiyel_cariler;
create policy potansiyel_insert on public.potansiyel_cariler
  for insert with check (public.is_finance(business_id));

drop policy if exists potansiyel_update on public.potansiyel_cariler;
create policy potansiyel_update on public.potansiyel_cariler
  for update using (public.is_finance(business_id))
  with check (public.is_finance(business_id));

drop policy if exists potansiyel_delete on public.potansiyel_cariler;
create policy potansiyel_delete on public.potansiyel_cariler
  for delete using (public.is_finance(business_id));

revoke all on public.potansiyel_cariler from anon, public;
grant select, insert, update, delete on public.potansiyel_cariler to authenticated;
