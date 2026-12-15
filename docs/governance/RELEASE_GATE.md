# Bramka wydania: Grafik Pracy + centralne API

Aktualizacja: 2026-12-15

## Zasada
Nie publikować APK, WWW ani centralnego API, dopóki wszystkie wymagane punkty dla tego samego SHA nie są zaliczone. Samo zielone CI nie zastępuje testu na rzeczywistym telefonie i sprawdzenia usług produkcyjnych.

## Centralne API
- [ ] Backend test suite zielony.
- [ ] Migracje PostgreSQL idempotentne i sprawdzone na kopii/środowisku testowym.
- [ ] Autoryzacja admin/employee/locator potwierdzona.
- [ ] Idempotent GPS retry i pointId potwierdzone.
- [ ] Segmentacja tras, warehouseStops, 10 minut i różne magazyny potwierdzone.
- [ ] SP3 handover, okno 30 minut i zachowanie poprzedniego kierowcy potwierdzone.
- [ ] Smoke test health, auth i GPS endpoints.
- [ ] Render service i baza potwierdzone; plan rollbacku gotowy.

## Grafik Pracy WWW
- [ ] npm ci i pełny zestaw testów zielony.
- [ ] Expo web export zielony.
- [ ] PublicScheduleView: P/M/L, widok wszystkich, brak pozostałych zakładek.
- [ ] Mapa Live Location pokazuje wszystkie pojazdy.
- [ ] Firebase Hosting site/target Grafiku Pracy jawnie wskazany.
- [ ] Hosting 3GF nie może zostać nadpisany.
- [ ] Weryfikacja URL po deployu.

## Android APK
- [ ] APK zbudowany z tego samego SHA co backend i web.
- [ ] APK ZIP/signature verification zielone.
- [ ] Emulator install/launch/upgrade zielone.
- [ ] Test na rzeczywistym telefonie Android.
- [ ] Numer version/versionCode poprawny i wyższy od poprzedniego wydania.
- [ ] Link do artefaktu zweryfikowany.

## Bezpieczeństwo i publikacja
- [ ] Dokładnie jeden administrator potwierdzony.
- [ ] CORS allowlist i rate limits zatwierdzone.
- [ ] Firebase Hosting targets rozdzielone.
- [ ] Nie ma sekretów w repo, logach ani artefaktach.
- [ ] Rollback APK/WWW/API opisany.
- [ ] Końcowa zgoda na publikację po przeglądzie wyników.

## Stan 2026-12-15
PR #110 ma 54/54 testy backendu, PR Validation Web+Android i CodeQL zielone. APK został zbudowany i zweryfikowany jako CI artifact. Android Runtime Diagnostics jest w toku. PR pozostaje Draft; brak merge i deploymentu.
