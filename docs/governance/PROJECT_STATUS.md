# Status projektu: Grafik Pracy + 3GF

Aktualizacja: 2026-12-16  
Gałąź produkcyjna Grafik Pracy: `main`  
Commit GrafikPracyApp: `ecc79b0d3bc208ce46375acede241ced42a2429e`  
Commit 3GF: `00314dc2c74179a586225fbc029025067f9ac6e5`

## Grafik Pracy

- Aplikacja Expo Android/Web: `GrafikPracy_Final/`.
- Wersja skonfigurowana i opublikowana: **1.48**, Android `versionCode: 51`.
- Android package: `pl.grafikpracy.app`.
- Centralny backend Express/PostgreSQL: katalog `backend/`.
- Produkcyjny API origin: `https://grafik-pracy-api-fra.onrender.com`.
- Frankfurt jest aktywnym API origin. Dodatkowa usługa w Oregonie nie jest traktowana jako produkcyjna, dopóki nie zostanie rozwiązany problem DNS bazy.
- Aktualny main zawiera warehouse-to-warehouse GPS segmentation, warehouse stop events, próg 10 minut, minimum 500 m, SP3 handover, idempotentny GPS ingest oraz ograniczenia dostępu do przypisań.
- Recovery Ledger helpery są wydzielone do `GrafikPracy_Final/recoveryLedger.js`.
- PR #137 wydzielił `scheduleDates.js`, `scheduleHelpers.js` i `appUpdate.js`. `AppRuntime.js` zmniejszył się do ok. 265 KB / 4200 linii. Refaktoryzacja nadal wymaga etapów.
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
- PR #95: filtry historii tras po okresie, kierowcy i zmianie. Testy aplikacji, backendu, Central API Check i CodeQL są zielone; release APK build i weryfikacja upgrade pozostają w toku.
- Issue #75 (bezpieczne wylogowanie przy błędzie zatrzymania GPS) zamknięte jako wykonane.
- Issue #71 i #72 pozostają otwarte. Wymagają dalszych testów fizycznego urządzenia oraz pełnych fixture/integration tests kontraktu API.

## Ograniczenia i otwarte ryzyka

- Firebase Hosting wymaga potwierdzenia osobnych site ID/targetów i jawnej zgody. Nie wdrażać do niezweryfikowanego targetu.
- CORS wymaga allowlisty rzeczywistych originów; nie dodawać arbitralnych domen.
- Fizyczne testy 3GF: praca GPS w tle, restart telefonu, przełączanie aplikacji, synchronizacja z central API.
- Issue #72 wymaga jeszcze testów opartych na fixture JSON i pełnych testów integracyjnych ponowień GPS.
- `AppRuntime.js` pozostaje duży. Dalsza refaktoryzacja etapowa, bez zmiany zachowania.
- Pomocniczy check `.github/workflows/workflow-validation.yml` zwrócił failure bez utworzonych jobs na push. Główne PR Validation, Full Project Audit i CodeQL są zielone; przyczynę pomocniczego checka należy zbadać oddzielnie.

## Źródła prawdy

- Kod produkcyjny: `main` w obu repozytoriach.
- Zadania: GitHub Issues oraz `docs/governance/TASKS.md`.
- Architektura: `docs/governance/ARCHITECTURE_MAP.md`.
- Bramka wydania: `docs/governance/RELEASE_GATE.md`.
- Nie traktować historycznych raportów z 15.12 jako aktualnego statusu bez ponownej weryfikacji.
