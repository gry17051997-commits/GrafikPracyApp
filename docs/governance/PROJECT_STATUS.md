# Status projektu: Grafik Pracy
Aktualizacja: 2026-12-15
Gałąź raportowa: `governance/ecosystem-audit-2026-12-15`
Gałąź produkcyjna: `main`

## Aktualny etap
Audyt i porządkowanie ekosystemu. Kod produkcyjny nie jest refaktoryzowany, a main pozostaje nietknięty.

## Źródła prawdy
- Kod i historia: repozytorium GitHub.
- Raport audytu: [ECOSYSTEM_AUDIT_2026-12-15.md](ECOSYSTEM_AUDIT_2026-12-15.md).
- Rejestr zadań: GitHub Issues.
- Główne repozytorium: https://github.com/gry17051997-commits/GrafikPracyApp

## Stan bieżący
- Expo app: `GrafikPracy_Final/`.
- Android package: `pl.grafikpracy.app`.
- app.json: version 1.47, versionCode 50.
- Backend centralny: Express/PostgreSQL w `backend/`.
- API: `https://grafik-pracy-api-fra.onrender.com`.
- Firebase project: `grafik-pracy-c9006`.
- Gałęzie: 121 (117 unikalnych tipów, 3 grupy duplikatów).
- Najważniejsze ryzyka: wspólny Firebase Hosting site z 3GF, nieudany test regresyjny 36/78, nieudany ostatni Deploy Web i Diagnostic APK na SHA fa07cb63, duży AppRuntime.js.

## Zadania rejestrowane
- [#101 Rozdzielenie Firebase Hosting](https://github.com/gry17051997-commits/GrafikPracyApp/issues/101)
- [#102 Zielony zestaw testów i walidacja APK](https://github.com/gry17051997-commits/GrafikPracyApp/issues/102)
- [#103 Bezpieczeństwo rejestracji, CORS i logowania API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/103)

## PR do triage
- [#100 Mapa szczegółów przejazdu](https://github.com/gry17051997-commits/GrafikPracyApp/pull/100)
- [#92 Standardy rozwoju](https://github.com/gry17051997-commits/GrafikPracyApp/pull/92)
- [#88 Historia tras](https://github.com/gry17051997-commits/GrafikPracyApp/pull/88)
- [#77 Godziny i magazyn dla każdej zmiany, Draft i baza nie-main](https://github.com/gry17051997-commits/GrafikPracyApp/pull/77)

## Zasady wydania
Nie publikować APK ani WWW przed zielonymi testami, buildem APK i eksportem WWW dla tego samego SHA oraz końcową kontrolą. Nie wykonywać deployu przed rozdzieleniem site ID Firebase.

## Następny krok
Dokończyć porównanie gałęzi i PR, następnie zweryfikować konfigurację Firebase Hosting i naprawić test 36 bez zmiany polityki dostępu.

- [#104 Ograniczenie zduplikowanych buildów diagnostycznych CI](https://github.com/gry17051997-commits/GrafikPracyApp/issues/104)

- [#105 Magazynowa segmentacja tras GPS w centralnym API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/105)
- [#106 Przekazanie kierowcy po postoju w SP3](https://github.com/gry17051997-commits/GrafikPracyApp/issues/106)

## Rejestry
- [Rejestr zadań](TASKS.md)
- [Rejestr decyzji architektonicznych](DECISIONS.md)

## Aktywne prace kodowe
- PR [#107: warehouse-aware GPS trip segmentation](https://github.com/gry17051997-commits/GrafikPracyApp/pull/107) jest otwarty jako Draft. Zmiany dotyczą wyłącznie centralnego backendu i testów. CI jest w toku. Nie scalono i nie wdrożono.

- PR [#108: SP3 driver handover](https://github.com/gry17051997-commits/GrafikPracyApp/pull/108) jest Draft i oparty na PR #107. Nie scalono ani nie wdrożono.

- PR [#110: idempotent GPS ingest](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110) jest Draft i oparty na PR #108. Nie scalono ani nie wdrożono.

- [Mapa architektury ekosystemu](ARCHITECTURE_MAP.md)

## Skonsolidowany PR GPS
- [PR #110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110) jest Draft, bazuje na `main` i obejmuje łącznie problemy #105, #106 oraz #109.
- PR #107 i #108 zamknięto jako zastąpione przez PR #110; ich gałęzie pozostają zachowane.
- Aktualny commit wymaga zielonych testów backendu, PR Validation, APK, CodeQL oraz końcowego QA. Brak merge i deploymentu.

- [Pełny inwentarz gałęzi](BRANCH_INVENTORY_2026-12-15.md)

- [#111 Refaktoryzacja AppRuntime.js](https://github.com/gry17051997-commits/GrafikPracyApp/issues/111) zapisany jako kolejny etap po poprawkach GPS.

- Central API Check dla PR #110: **53/53 testy backendu zaliczone**. Pełny PR Validation i APK dla aktualnego SHA nadal w toku.

## Aktualizacja implementacji GPS (15.12.2026)
- Zintegrowane poprawki centralnego GPS są w Draft PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110), gałąź `fix/idempotent-gps-ingest-2026-12-15`.
- Najnowszy commit sprawdzony: `c4239b3d`.
- Central API Check: success; testy backendu przechodzą.
- CodeQL: success dla tego SHA.
- Diagnostic APK: nadal w trakcie kompilacji, nie ma jeszcze potwierdzonego artefaktu.
- PR Validation: uruchomienia były anulowane wskutek kolejnych pushy do PR. Wymaga jednego kompletnego przebiegu na stabilnym SHA.
- Nie wykonano merge, deployu API, WWW ani publikacji APK.

- Central API Check na SHA `1f6567b3`: **54/54 testy, 0 błędów**. PR Validation Web/Android nadal w toku.

- [Inwentarz otwartych Pull Requestów](OPEN_PR_INVENTORY_2026-12-15.md)

- [#112 Wersjonowany kontrakt centralnego API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/112) dodany do backlogu architektury.

- [#113 Ograniczenie odczytu assignments](https://github.com/gry17051997-commits/GrafikPracyApp/issues/113) dodany po audycie uprawnień API.

- Diagnostic APK dla PR #110: nieudany wyłącznie z powodu HTTP 429 Maven Central przy pobieraniu Gson; testy, syntax check i Expo prebuild przeszły. PR Validation nadal buduje APK.

- Zweryfikowano w main: Czat usunięty z nawigacji, publiczne linki `?pracownik=P/M/L` z przełącznikiem widoku wszystkich oraz mapa Live Location pokazująca całą flotę. Karta szczegółowa pozostaje dla jednego wybranego pojazdu.

- PR #110 na SHA `1f6567b3`: PR Validation SUCCESS, APK release zbudowany, zweryfikowany i przesłany jako artifact; CodeQL SUCCESS; Central API 54/54. Diagnostic APK ma osobny błąd Maven 429, a Android Runtime Diagnostics pozostaje w kolejce. PR nadal Draft.
- [Wynik PR Validation](https://github.com/gry17051997-commits/GrafikPracyApp/actions/runs/49430176855)

- [#114 Dokładnie jeden administrator](https://github.com/gry17051997-commits/GrafikPracyApp/issues/114) dodany do backlogu bezpieczeństwa.

- [PR #115: CI deduplikacja buildów i cache Gradle](https://github.com/gry17051997-commits/GrafikPracyApp/pull/115) jest Draft, bez zmian aplikacji; czeka na CI.

- Test 36 produkcyjnego hardening był nieaktualny; poprawiono go w PR #115 bez zmiany polityki dostępu endpointu floty.

- [Bramka końcowej weryfikacji wydania](RELEASE_GATE.md)

- PR #115 dodatkowo zabezpiecza przed auto-publikacją: test-only i workflow-only zmiany nie uruchamiają APK release ani WWW deploy.
