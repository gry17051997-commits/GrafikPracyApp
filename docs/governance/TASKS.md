# Rejestr zadań: Grafik Pracy

Aktualizacja: 2026-12-16. Statusy odnoszą się do aktualnego `main`, nie do historycznych gałęzi.

## Zakończone i zweryfikowane

- [x] [#102 Testy regresyjne i walidacja aktualnego APK](https://github.com/gry17051997-commits/GrafikPracyApp/issues/102)  
  Testy aplikacji i backendu, eksport WWW, build APK, ZIP verification, Full Project Audit, Deploy Web i CodeQL przeszły. Brak nowej publikacji APK, ponieważ zmiana Recovery Ledger nie wymagała nowego numeru wydania.
- [x] [#105 Segmentacja tras i postoje magazynowe](https://github.com/gry17051997-commits/GrafikPracyApp/issues/105)  
  Trasa warehouse-to-warehouse, postój magazynowy jako osobne zdarzenie, próg 10 minut i minimum 500 m.
- [x] [#106 Przekazanie kierowcy w SP3](https://github.com/gry17051997-commits/GrafikPracyApp/issues/106)  
  Potwierdzenie dwoma kolejnymi punktami, okno 3 minuty, tolerancja 12 m, Europe/Warsaw i DST.
- [x] [#109 Idempotentny ingest GPS](https://github.com/gry17051997-commits/GrafikPracyApp/issues/109)  
  Stabilny `pointId`, częściowy indeks unikalny i bezpieczne retry.
- [x] [#113 Ograniczenie endpointu assignments](https://github.com/gry17051997-commits/GrafikPracyApp/issues/113)  
  Endpoint wymaga roli administratora.
- [x] [#114 Dokładnie jeden aktywny administrator](https://github.com/gry17051997-commits/GrafikPracyApp/issues/114)  
  Atomowy bootstrap pierwszego administratora, blokada transakcyjna i ochrona przed utworzeniem drugiego aktywnego admina.

## Otwarte priorytety

- [ ] [#101 Rozdzielenie Firebase Hosting](https://github.com/gry17051997-commits/GrafikPracyApp/issues/101)  
  Potwierdzić i ustawić osobne site ID/targety dla Grafik Pracy i 3GF. Nie wykonywać deployu do niezweryfikowanego targetu.
- [ ] [#103 CORS i bezpieczeństwo API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/103)  
  Ustalić rzeczywiste domeny klientów, wdrożyć allowlistę, przetestować preflight i zachować obsługę aplikacji mobilnej.
- [ ] [#111 Refaktoryzacja AppRuntime](https://github.com/gry17051997-commits/GrafikPracyApp/issues/111) oraz [#117](https://github.com/gry17051997-commits/GrafikPracyApp/issues/117)  
  Dalszy podział monolitu z testami regresyjnymi. Nie zmieniać jednocześnie wielu obszarów logiki.

## Zasady

- Każda zmiana zachowania wymaga testu regresyjnego.
- Nie scalać starych gałęzi, jeśli ich kod jest już zastąpiony w main.
- Nie publikować APK bez wzrostu versionName/versionCode i weryfikacji podpisu oraz aktualizacji in-place.
- Nie dodawać płatnych usług ani kosztownych zależności.
