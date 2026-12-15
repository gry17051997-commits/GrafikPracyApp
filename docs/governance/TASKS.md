# Rejestr zadań: Grafik Pracy
Aktualizacja: 2026-12-15

## P0: blokady bezpieczeństwa i poprawności danych
- [ ] [#101 Rozdzielenie Firebase Hosting](https://github.com/gry17051997-commits/GrafikPracyApp/issues/101)
- [ ] [#102 Zielony zestaw testów i walidacja APK](https://github.com/gry17051997-commits/GrafikPracyApp/issues/102)
- [ ] [#103 Bezpieczeństwo rejestracji, CORS i logowania API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/103)
- [ ] [#105 Magazynowa segmentacja tras GPS w centralnym API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/105) • PR #107, status do ponownej weryfikacji
- [ ] [#106 Przekazanie kierowcy dopiero po postoju w SP3](https://github.com/gry17051997-commits/GrafikPracyApp/issues/106) • skonsolidowany PR #110
- [ ] [#109 Idempotencja ingestu GPS po pointId](https://github.com/gry17051997-commits/GrafikPracyApp/issues/109) • PR #110, status do ponownej weryfikacji

## P1: utrzymanie i jakość
- [ ] [#104 Ograniczenie zduplikowanych buildów GitHub Actions](https://github.com/gry17051997-commits/GrafikPracyApp/issues/104)

## Zasady
- Każde zadanie ma właściciela, zakres, testy akceptacyjne i warunek wydania w GitHub Issue.
- Ten plik jest indeksem, a nie drugim niezależnym źródłem szczegółów.
- Zmiana statusu wymaga aktualizacji GitHub Issue i tego indeksu.
- Nie wykonywać deployu produkcyjnego przed testami i końcową kontrolą.

## Refaktoryzacja aktywnego runtime
- [ ] [#111 Rozbić AppRuntime.js na moduły](https://github.com/gry17051997-commits/GrafikPracyApp/issues/111)
- [ ] [#117 Modułowa refaktoryzacja AppRuntime.js](https://github.com/gry17051997-commits/GrafikPracyApp/issues/117)
- [ ] [#118 Recovery ledger helpers](https://github.com/gry17051997-commits/GrafikPracyApp/pull/118) • CI, testy, WWW i release APK zweryfikowane. Draft, bez merge.
- [ ] [#121 Helpery dat grafiku](https://github.com/gry17051997-commits/GrafikPracyApp/pull/123) • PR Validation, CodeQL, WWW export/bundle, Diagnostic APK i Android Runtime Diagnostics PASS. Bez osobnego potwierdzenia release APK/upgrade in-place. Draft.
- [ ] [#120 Atomowy bootstrap pierwszego administratora](https://github.com/gry17051997-commits/GrafikPracyApp/pull/124) • Backend 14/14, frontend, smoke API, WWW, release APK/weryfikacja/upload i CodeQL PASS. Test współbieżności na atrapie DB. Android Runtime Diagnostics: jeden job ponawiany w toku, trzy pozostałe zakończone sukcesem lub anulowane przez macierz. Draft.
- [ ] [#119 Utwardzić CORS i limity logowania API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/119) • najpierw ustalić domeny produkcyjne i trust proxy na Render.

## 3GF: refaktoryzacja GPS
- [ ] [Issue #71: rozdzielenie LocationService i aktywnego runtime](https://github.com/gry17051997-commits/3gf/issues/71) • PR #80 i #81 mają pełne PR Validation oraz CodeQL PASS. Pozostaje test fizyczny GPS, kontrakt API, refaktor mapy/historii i audyt zależności AppRuntime.
- [ ] [PR #80: helpery geo, kolejka offline, options i recovery](https://github.com/gry17051997-commits/3gf/pull/80) • Draft, CI PASS, bez merge/deploy/publikacji.
- [ ] [PR #81: lifecycle tracking policy](https://github.com/gry17051997-commits/3gf/pull/81) • Draft, pełne CI i CodeQL PASS, release APK zweryfikowany, upgrade in-place PASS, artefakt Actions przesłany, bez publikacji. Test fizyczny GPS nadal wymagany.
- [ ] [PR #82: kontrakt API 3GF](https://github.com/gry17051997-commits/3gf/pull/82) • Draft, testy dodane, brak potwierdzonego CI/CodeQL.
- [ ] [PR #83: helpery danych mapy tras](https://github.com/gry17051997-commits/3gf/pull/83) • Draft, moduł izolowany, niepodłączony do UI, brak potwierdzonego CI/CodeQL.
