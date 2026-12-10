-- 072: cari iş başı ücreti (owner 2026-12-10, geliştirme planı).
-- Düzenli carilerin sabit fiyatı (Borusan 2.100, Has / Galeri Fatih 4.000 TL)
-- cari kartında durur; Yeni Kayıt'ta cari seçilince tutar alanına gelir.
-- Yalnızca öneri: kaydın tutarı yine kayıtta saklanır, strip trigger'ları
-- (034/068) aynen geçerli. Yazma mevcut cari_isletme_update RLS'i ile (finans).
alter table public.cari_isletmeler
  add column if not exists birim_tutar numeric(12,2) check (birim_tutar is null or birim_tutar > 0);

comment on column public.cari_isletmeler.birim_tutar is
  'İş başı ücret (072): Yeni Kayıt''ta cari seçilince tutara önerilir. NULL = yok.';
