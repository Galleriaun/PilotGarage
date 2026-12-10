-- 073: şikayet / itiraz kaydı (owner 2026-12-10, geliştirme planı).
-- Müşteri itirazları (paket kontrolü yapılmadı, raporda hata, iade talebi)
-- kayıt altına alınır. Ekspertiz yönetmeliği taslağı (Ticaret Bak., 05.2026)
-- itiraza 3 günde sonuç istiyor → son_tarih = açılış + 3 gün.
-- Para hareketi YOK: iade gerekiyorsa normal gider akışından (Onay) geçer.
-- Herkes (personel dahil) kendi işletmesinde açar ve görür; kapatma finans.

create table if not exists public.sikayetler (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  kayit_id uuid references public.kayitlar (id) on delete set null,
  kanal text not null check (kanal in ('YERINDE', 'TELEFON', 'WHATSAPP', 'GOOGLE', 'SIKAYETVAR', 'DIGER')),
  konu text not null check (length(trim(konu)) between 1 and 1000),
  durum text not null default 'ACIK' check (durum in ('ACIK', 'COZULDU')),
  cozum text not null default '' check (length(cozum) <= 1000),
  son_tarih date not null default (public.istanbul_today() + 3),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  cozuldu_at timestamptz,
  constraint sikayet_cozum_chk check (durum = 'ACIK' or length(trim(cozum)) > 0)
);
create index if not exists sikayetler_business_durum_idx on public.sikayetler (business_id, durum);
create index if not exists sikayetler_kayit_idx on public.sikayetler (kayit_id);

-- created_by istemciden taklit edilemez; kapanış zamanı sunucuda damgalanır
create or replace function public.sikayet_damga()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
    end if;
    new.durum := 'ACIK';
    new.cozuldu_at := null;
  else
    new.business_id := old.business_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    if new.durum = 'COZULDU' and old.durum <> 'COZULDU' then
      new.cozuldu_at := now();
    elsif new.durum = 'ACIK' then
      new.cozuldu_at := null;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists sikayet_damga_bi on public.sikayetler;
create trigger sikayet_damga_bi
before insert or update on public.sikayetler
for each row execute function public.sikayet_damga();

alter table public.sikayetler enable row level security;

drop policy if exists sikayet_select on public.sikayetler;
create policy sikayet_select on public.sikayetler
  for select using (public.can_access_business(business_id));

drop policy if exists sikayet_insert on public.sikayetler;
create policy sikayet_insert on public.sikayetler
  for insert with check (public.can_access_business(business_id));

drop policy if exists sikayet_update on public.sikayetler;
create policy sikayet_update on public.sikayetler
  for update using (public.is_finance(business_id))
  with check (public.is_finance(business_id));

revoke all on public.sikayetler from anon, public;
grant select, insert, update on public.sikayetler to authenticated;
