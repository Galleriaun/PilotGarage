-- ============================================================
-- PilotGarage — 075: Belge takibi
-- Ekspertiz yönetmeliği taslağı yetki belgesi, TSE Hizmet Yeterlilik
-- Belgesi ve mesleki sorumluluk sigortası istiyor. Bunlar şirket
-- evraklarına (074) yeni tür olarak eklenir; bitiş tarihi zaten var.
-- Yönetici ana ekranı süresi 30 gün içinde dolacak / dolmuş evrakı
-- gösterir (istemci; en yeni belge sayılır). Bitiş, belge tarihinden
-- önce olamaz. Erişim kuralları 074 ile aynı. Test: PASS 53.
-- ============================================================

alter table public.sirket_evraklari drop constraint sirket_evraklari_tur_check;
alter table public.sirket_evraklari add constraint sirket_evraklari_tur_check check (tur in (
  'VEKALETNAME', 'IMZA_SIRKULERI', 'VERGI_LEVHASI', 'TICARET_SICIL_GAZETESI',
  'FAALIYET_BELGESI', 'TSE_HYB', 'SIGORTA', 'YETKI_BELGESI', 'KIMLIK', 'DIGER'));

alter table public.sirket_evraklari add constraint sirket_evraklari_bitis_sirasi check (
  gecerlilik_bitis is null or belge_tarihi is null or gecerlilik_bitis >= belge_tarihi);
