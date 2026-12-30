-- 077: "Ortak Payı" gider kategorisi (owner 2026-12-30).
-- Ortaklara dağıtılan para ("Metin ilker" kayıtları) kategorisiz giderdi;
-- "Kategoriye Göre Harcama"da işletme gideriyle karışıp "Diğer"de görünüyordu.
-- İki işletmeye de eklenir. Tekrar çalıştırılabilir; pasife alınmışsa açar.
-- Eski kayıtlara dokunmaz (onaylı işlemler değişmez).
-- Test: rls_smoke_test.sql PASS 55.
update public.kategoriler
set is_active = true
where tur = 'GIDER' and label = 'Ortak Payı' and not is_active;

insert into public.kategoriler (business_id, tur, label)
select b.id, 'GIDER'::public.islem_tur, 'Ortak Payı'
from public.businesses b
where not exists (
  select 1 from public.kategoriler k
  where k.business_id = b.id
    and k.tur = 'GIDER'
    and k.label = 'Ortak Payı'
);
