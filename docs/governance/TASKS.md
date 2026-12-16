# Rejestr zadań: ekosystem Grafik Pracy + 3GF

Aktualizacja: 2026-12-16. Statusy odnoszą się do aktualnego `main`, nie do historycznych gałęzi.

- [x] Grafik Pracy PR #141: ekstrakcja helpera `timestampMillis` wraz z testami, scalona po pełnym CI.
- [x] 3GF PR #97: wersjonowane fixture GPS API i testy builderów, scalone po pełnym CI i testach APK/upgrade.
- [ ] 3GF issue #72: nadal wymagany rzeczywisty test integracyjny retry z PostgreSQL.

## Zakończone i zweryfikowane

- [x] [#102 Testy regresyjne i walidacja aktualnego APK](https://github.com/gry17051997-commits/GrafikPracyApp/issues/102)  
  Testy aplikacji i backendu, eksport WWW, build APK, ZIP verification, Full Project Audit, Deploy Web i CodeQL przeszły. Brak nowej publikacji APK w ramach tej walidacji.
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
- [x] Grafik Pracy PR #137: wydzielenie helperów dat, grafiku, kolorów i porównania wersji. PR Validation, Web export, release APK verification i CodeQL PASS.
- [x] 3GF PR #92: mirror Maven Central; pełny Build Android APK i test upgrade PASS.
- [x] 3GF PR #93: testy kontraktu API; PR Validation, APK build/upgrade i CodeQL PASS.
- [x] 3GF PR #94: otwieranie udostępnionych linków do konkretnych tras; PR Validation, APK build/upgrade i CodeQL PASS.
- [x] 3GF release v1.4.11 / versionCode 52: automatyczna publikacja po pełnej weryfikacji APK, podpisu i aktualizacji in-place.
- [x] 3GF issue #75: bezpieczne wylogowanie, gdy zatrzymanie GPS nie powiedzie się.

## Otwarte priorytety Grafik Pracy

- [ ] [#101 Rozdzielenie Firebase Hosting](https://github.com/gry17051997-commits/GrafikPracyApp/issues/101)  
  Potwierdzić i ustawić osobne site ID/targety dla Grafik Pracy i 3GF. Nie wykonywać deployu do niezweryfikowanego targetu.
- [ ] [#103 CORS i bezpieczeństwo API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/103)  
  Ustalić rzeczywiste domeny klientów, wdrożyć allowlistę, przetestować preflight i zachować obsługę aplikacji mobilnej.
- [ ] [#111 Refaktoryzacja AppRuntime](https://github.com/gry17051997-commits/GrafikPracyApp/issues/111) oraz [#117](https://github.com/gry17051997-commits/GrafikPracyApp/issues/117)  
  Dalszy podział monolitu z testami regresyjnymi. Nie zmieniać jednocześnie wielu obszarów logiki.

## Otwarte priorytety 3GF

- [ ] [#71 Refaktoryzacja GPS, mapy i historii tras](https://github.com/gry17051997-commits/3gf/issues/71)  
  PR #94 naprawił otwieranie linku do trasy, PR #95 dodał filtry historii. Pozostały refaktor mapy i testy fizycznego urządzenia.
- [ ] [#72 Kontrakt API 3GF z centralnym backendem](https://github.com/gry17051997-commits/3gf/issues/72)  
  PR #93 dodał testy kontraktowe; PR #97 dodaje fixture JSON i testy builderów. Pozostaje pełny test integracyjny idempotentnych retry GPS z PostgreSQL.
- [x] PR #95: filtry tras po okresie, kierowcy i zmianie. PR Validation, Central API Check, CodeQL, web export, release APK i test upgrade PASS.
- [x] 3GF PR #96: poprawka workflow-validation i walidacji na push main. PR Validation, APK build/verification, upgrade i CodeQL PASS; scalony.
- [x] 3GF PR #97: fixture JSON dla GPS API. Testy, Web export, Android APK, APK verification, upgrade in-place i CodeQL PASS; scalony commit `9cdac05248efd9ec305fb6f01e6347e54f50a874`.

## Zasady

- Każda zmiana zachowania wymaga testu regresyjnego.
- Nie scalać starych gałęzi, jeśli ich kod jest już zastąpiony w main.
- Nie publikować APK bez wzrostu versionName/versionCode i weryfikacji podpisu oraz aktualizacji in-place.
- Nie wdrażać WWW bez potwierdzonych site ID i zgody wdrożeniowej.
- Nie dodawać płatnych usług ani kosztownych zależności.

- [x] Grafik Pracy PR #139: poprawka workflow-validation YAML i push trigger. Post-merge Workflow Validation, CodeQL i Full Project Audit PASS.
- [x] Grafik Pracy PR #141: ekstrakcja `timestampMillis` z AppRuntime. Testy regresyjne, live API smoke/login, Web export, Android APK, APK verification i CodeQL PASS; scalony commit `8df4dab27505990a3205d34d164ceedbead402b9`.
