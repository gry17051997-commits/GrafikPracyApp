# Status projektu: Grafik Pracy

Aktualizacja: 2026-12-16  
Gałąź produkcyjna: `main`  
Aktualny commit po PR #135: `0dcce3e4c526caa8cd7feba689ee2812b002b962`

## Stan potwierdzony

- Aplikacja Expo Android/Web: `GrafikPracy_Final/`.
- Wersja: **1.48**, Android `versionCode: 51`.
- Android package: `pl.grafikpracy.app`.
- Centralny backend Express/PostgreSQL: katalog `backend/` w tym repozytorium.
- Produkcyjny API origin: `https://grafik-pracy-api-fra.onrender.com`.
- Główna usługa Render we Frankfurcie jest aktywna. Dodatkowa usługa w Oregonie miała problem DNS z hostem bazy i nie jest traktowana jako źródło produkcyjne.
- Aktualny main zawiera segmentację tras warehouse-to-warehouse, zdarzenia postojów magazynowych, minimalny dystans 500 m, SP3 handover, idempotentny GPS ingest oraz ograniczenia dostępu do przypisań.
- Recovery Ledger normalizatory są wydzielone do `GrafikPracy_Final/recoveryLedger.js`; zachowano dynamiczne klucze pracowników.
- PR #135: testy aplikacji, testy API, eksport WWW, build/ZIP verification APK i CodeQL zakończone sukcesem.
- Po merge PR #135: Full Project Audit, Deploy Web i CodeQL na main zakończone sukcesem.

## Ograniczenia i otwarte ryzyka

- Nie ma nowego opublikowanego APK z wersją wyższą niż 1.48/51. APK z walidacji PR jest artefaktem CI, nie nowym GitHub Release.
- Rozdzielenie Firebase Hosting od 3GF nadal wymaga potwierdzenia osobnych site ID i targetów.
- CORS nadal wymaga allowlisty rzeczywistych originów. Nie wprowadzono arbitralnej listy domen.
- `AppRuntime.js` pozostaje dużym modułem. Refaktoryzacja ma przebiegać etapami, bez zmiany zachowania.

## Źródła prawdy

- Kod produkcyjny: `main`.
- Zadania: GitHub Issues, indeks w `TASKS.md`.
- Bramka wydania: `RELEASE_GATE.md`.
- Nie traktować historycznych raportów z 15.12 jako aktualnego statusu bez ponownej weryfikacji.
