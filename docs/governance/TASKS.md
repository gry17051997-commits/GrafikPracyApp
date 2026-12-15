# Rejestr zadań: Grafik Pracy
Aktualizacja: 2026-12-15

## P0: blokady bezpieczeństwa i poprawności danych
- [ ] [#101 Rozdzielenie Firebase Hosting](https://github.com/gry17051997-commits/GrafikPracyApp/issues/101)
- [ ] [#102 Zielony zestaw testów i walidacja APK](https://github.com/gry17051997-commits/GrafikPracyApp/issues/102)
- [ ] [#103 Bezpieczeństwo rejestracji, CORS i logowania API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/103)
- [ ] [#105 Magazynowa segmentacja tras GPS w centralnym API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/105) • PR roboczy [#107](https://github.com/gry17051997-commits/GrafikPracyApp/pull/107), CI w toku
- [ ] [#106 Przekazanie kierowcy dopiero po postoju w SP3](https://github.com/gry17051997-commits/GrafikPracyApp/issues/106) • skonsolidowany PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110)
- [ ] [#109 Idempotencja ingestu GPS po pointId](https://github.com/gry17051997-commits/GrafikPracyApp/issues/109) • PR roboczy [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110), CI w toku

## P1: utrzymanie i jakość
- [ ] [#104 Ograniczenie zduplikowanych buildów GitHub Actions](https://github.com/gry17051997-commits/GrafikPracyApp/issues/104)

## Zasady
- Każde zadanie ma właściciela, zakres, testy akceptacyjne i warunek wydania w GitHub Issue.
- Ten plik jest indeksem, a nie drugim niezależnym źródłem szczegółów.
- Zmiana statusu zadania wymaga aktualizacji GitHub Issue i tego indeksu.
- Nie wykonywać deployu produkcyjnego przed testami i końcową kontrolą.

- [ ] [#111 Rozbić AppRuntime.js na moduły bez zmiany zachowania](https://github.com/gry17051997-commits/GrafikPracyApp/issues/111)

## Status implementacji GPS
- [ ] #105, #106, #109: implementacja zbiorcza w Draft PR #110. Testy API na ostatnim potwierdzonym SHA przeszły, końcowa walidacja APK/WWW nadal trwa.

- [ ] [#112 Wprowadzić wersjonowany kontrakt centralnego API dla 3GF](https://github.com/gry17051997-commits/GrafikPracyApp/issues/112)

- [ ] [#113 Ograniczyć odczyt assignments do ról i przypisanych urządzeń](https://github.com/gry17051997-commits/GrafikPracyApp/issues/113)

- [ ] [#114 Wymusić dokładnie jednego administratora centralnego API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/114)

- [ ] [#104 CI: ograniczyć duplikację buildów, PR #115](https://github.com/gry17051997-commits/GrafikPracyApp/pull/115)

- [ ] [#102 Test 36 role-based fleet access, poprawka w PR #115](https://github.com/gry17051997-commits/GrafikPracyApp/pull/115)


## Refaktoryzacja aktywnego runtime
- [ ] [#117 Modułowa refaktoryzacja AppRuntime.js (267.8 KB / 4303 linii)](https://github.com/gry17051997-commits/GrafikPracyApp/issues/117) • najpierw mapa zależności i testy charakterystyki, następnie wydzielanie modułów etapami.

- [ ] [#117 Modułowa refaktoryzacja AppRuntime.js](https://github.com/gry17051997-commits/GrafikPracyApp/issues/117) • etap 1: Draft PR [#118](https://github.com/gry17051997-commits/GrafikPracyApp/pull/118), helpery recovery ledger; CI PASS, testy, web export i release APK zweryfikowane. Bez merge do testu urządzenia i końcowej kontroli.
- [ ] [#121 Helpery dat grafiku](https://github.com/gry17051997-commits/GrafikPracyApp/issues/121) • Draft PR [#123](https://github.com/gry17051997-commits/GrafikPracyApp/pull/123), HEAD `d9e1033fd001ed530c3406afd89c186b704bb1a1`; PR Validation PASS, CodeQL PASS, WWW export/bundle PASS, Diagnostic APK PASS; Android Runtime Diagnostics oczekuje w kolejce. Release APK nie jest potwierdzony. Bez merge.
 
- [ ] [#119 Utwardzić CORS i limity logowania centralnego API](https://github.com/gry17051997-commits/GrafikPracyApp/issues/119) • najpierw ustalić domeny produkcyjne i `trust proxy` na Render; bez zmian produkcyjnych przed weryfikacją.

- [ ] [#120 Atomowy bootstrap pierwszego administratora](https://github.com/gry17051997-commits/GrafikPracyApp/issues/120) • Draft PR [#124](https://github.com/gry17051997-commits/GrafikPracyApp/pull/124), transakcja PostgreSQL + advisory lock, tworzenie użytkownika i sesji w jednym COMMIT; Backend Check PASS 14/14, frontend PASS, smoke API PASS, WWW bundle PASS, release APK/weryfikacja/upload PASS i CodeQL PASS. Test współbieżności korzysta z atrapy bazy, bez testu rzeczywistej instancji PostgreSQL. PR Draft, bez merge.
