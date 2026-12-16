# Status projektu: Grafik Pracy + 3GF

Aktualizacja: 2026-12-16  
Gałąź produkcyjna Grafik Pracy: `main`  
Commit GrafikPracyApp: `8df4dab27505990a3205d34d164ceedbead402b9`  
Commit 3GF: `9cdac05248efd9ec305fb6f01e6347e54f50a874`

## Grafik Pracy

- Aplikacja Expo Android/Web: `GrafikPracy_Final/`.
- Wersja skonfigurowana i opublikowana: **1.48**, Android `versionCode: 51`.
- Android package: `pl.grafikpracy.app`.
- Centralny backend Express/PostgreSQL: katalog `backend/`.
- Produkcyjny API origin: `https://grafik-pracy-api-fra.onrender.com`.
- Frankfurt jest aktywnym API origin. Dodatkowa usługa w Oregonie nie jest traktowana jako produkcyjna, dopóki nie zostanie rozwiązany problem DNS bazy.
- Aktualny main zawiera warehouse-to-warehouse GPS segmentation, warehouse stop events, próg 10 minut, minimum 500 m, SP3 handover, idempotentny GPS ingest oraz ograniczenia dostępu do przypisań.
- Recovery Ledger helpery są wydzielone do `GrafikPracy_Final/recoveryLedger.js`.
- PR #137 wydzielił `scheduleDates.js`, `scheduleHelpers.js` i `appUpdate.js`. PR #141 wydzielił dodatkowo `timestampMillis` wraz z testami. `AppRuntime.js` nadal wymaga dalszych etapów refaktoryzacji.
- PR #137: PR Validation, testy regresyjne, Expo Web export, Android release APK, weryfikacja APK i CodeQL zakończone sukcesem.
- Po merge PR #137: Full Project Audit zakończony sukcesem.
- Po merge PR #137 workflow Deploy Web zbudował i zweryfikował web bundle oraz przesłał artefakt CI. **Firebase deploy został pominięty**, ponieważ nie ma potwierdzonych odrębnych site ID i sekretu zgody wdrożeniowej. Nie było publikacji WWW.
- Najnowszy opublikowany release Grafik Pracy: **v1.48**. Nie opublikowano nowego APK po PR #137.

## 3GF

- Repozytorium: `gry17051997-commits/3gf`.
- Aktywny entry path: `index.js -> App.js -> TelematicsApp.js`.
- Wersja skonfigurowana i opublikowana: **1.4.11**, Android `versionCode: 52`.
- Android package: `pl.grafikpracy.threegf`.
- 3GF pozostaje nadajnikiem GPS i klientem centralnego API. Źródłem prawdy dla historii i przypisań jest centralny backend GrafikPracyApp.
- PR #92: odporny mirror Maven Central dla Expo Android; scalony po pełnym PR Validation, build APK, weryfikacji APK, upgrade in-place i CodeQL.
- PR #93: testy kontraktu 3GF z centralnym API; scalony po PR Validation, APK build/upgrade i CodeQL.
- PR #94: obsługa `initialTripId` i otwierania udostępnionego linku do konkretnej trasy; scalony po PR Validation, APK build/upgrade i CodeQL.
- Release **v1.4.11** został opublikowany automatycznie przez Build Android APK run #295 po sprawdzeniu wzrostu versionName/versionCode, testach regresyjnych, weryfikacji APK i podpisu oraz instalacji poprzedniego wydania i aktualizacji do bieżącej wersji na emulatorze Android.
- Po merge PR #94 workflow Deploy Web zbudował i zweryfikował web bundle oraz przesłał artefakt CI. **Firebase deploy został pominięty** z powodu braku potwierdzonych odrębnych site ID i zgody wdrożeniowej. Nie było publikacji WWW.
- PR #95: filtry historii tras po okresie, kierowcy i zmianie. Scalony po testach aplikacji, backendu, Central API Check, CodeQL, eksporcie WWW, APK build, weryfikacji APK i upgrade in-place.
- Po merge PR #95: Central API Check i CodeQL PASS; Deploy Web zakończył eksport WWW i kontrolę bundle, Firebase deploy został pominięty przez bramkę site ID/approval. Nie było publikacji WWW.
- PR #96 (3GF) i PR #139 (Grafik Pracy): poprawka workflow-validation YAML, push trigger na main i walidacja testów. Oba PR-y scalone; post-merge Workflow and Test Validation oraz CodeQL PASS. Full Project Audit Grafik Pracy PASS.
- Issue #75 (bezpieczne wylogowanie przy błędzie zatrzymania GPS) zamknięte jako wykonane.
- Issue #71 i #72 pozostają otwarte. PR #97 dodał fixture JSON i testy builderów; pełny test integracyjny retry z PostgreSQL nadal wymaga wykonania.

## Ograniczenia i otwarte ryzyka

- Firebase Hosting wymaga potwierdzenia osobnych site ID/targetów i jawnej zgody. Nie wdrażać do niezweryfikowanego targetu.
- CORS wymaga allowlisty rzeczywistych originów; nie dodawać arbitralnych domen.
- Fizyczne testy 3GF: praca GPS w tle, restart telefonu, przełączanie aplikacji, synchronizacja z central API.
- Issue #72: fixture JSON są przygotowane w PR #97; pozostał pełny test integracyjny ponowień GPS z PostgreSQL.
- `AppRuntime.js` pozostaje duży. Dalsza refaktoryzacja etapowa, bez zmiany zachowania.
- Pomocniczy check `.github/workflows/workflow-validation.yml` został naprawiony w PR #96 i #139. Po scaleniu walidacja workflow na main przechodzi w obu repozytoriach.

## Źródła prawdy

- Kod produkcyjny: `main` w obu repozytoriach.
- Zadania: GitHub Issues oraz `docs/governance/TASKS.md`.
- Architektura: `docs/governance/ARCHITECTURE_MAP.md`.
- Bramka wydania: `docs/governance/RELEASE_GATE.md`.
- Nie traktować historycznych raportów z 15.12 jako aktualnego statusu bez ponownej weryfikacji.


## Najnowsze kontrole po scaleniu 2026-12-16

- Grafik Pracy main: `a2b92c1c7f76188756454c0108988c4312d2b2d4`; PR #139 scalony. Workflow and Test Validation, CodeQL i Full Project Audit: SUCCESS.
- 3GF main: `c8f33d56435dfa8e5af4aa538d0ce697f13b5647`; PR #96 scalony. Workflow and Test Validation oraz CodeQL: SUCCESS.
- 3GF PR #97 dodaje syntetyczne, wersjonowane fixture GPS API. Testy aplikacji/backendu, eksport WWW i CodeQL PASS; build APK oraz kontrola podpisu/upgrade nadal w toku.
- Grafik Pracy PR #141 wydziela `timestampMillis` z `AppRuntime.js` do `scheduleDates.js`. Testy aplikacji/backendu, eksport WWW i walidacja workflow PASS; build APK i CodeQL nadal w toku.
- Żaden z tych PR-ów nie zmienia wersji aplikacji ani nie publikuje APK/WWW.
