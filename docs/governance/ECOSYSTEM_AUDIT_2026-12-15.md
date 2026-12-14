# Audyt ekosystemu: Grafik Pracy
Data: 2026-12-15
Gałąź audytowa: `governance/ecosystem-audit-2026-12-15`
Baza: `main`
Zakres: audyt wstępny, bez zmian w kodzie produkcyjnym.

## Stan repozytorium
- Domyślna gałąź: `main`.
- Expo app: `GrafikPracy_Final/`.
- Centralny backend Express/PostgreSQL: `backend/`.
- Repozytorium ma 82 ścieżki w aktualnym drzewie main.
- Wersja aplikacji w `GrafikPracy_Final/app.json`: 1.47, Android versionCode: 50.
- Android applicationId: `pl.grafikpracy.app`.
- Firebase Hosting project: `grafik-pracy-c9006`.
- API produkcyjne skonfigurowane w workflow APK/WWW: `https://grafik-pracy-api-fra.onrender.com`.

## Wykryte problemy i ryzyka
1. `GrafikPracy_Final/AppRuntime.js` ma ok. 269 KB i wymaga kontrolowanego podziału na moduły.
2. `backend/server.js` ma ok. 47 KB i zawiera wiele obszarów odpowiedzialności.
3. Testy `GrafikPracy_Final/tests/production-hardening.test.js`: ostatni sprawdzony workflow Deploy Web zakończył się wynikiem 77/78. Test 36 oczekuje starego warunku roli guest, podczas gdy backend używa jawnej listy ról admin/employee/locator. Najpierw należy poprawić test lub potwierdzić intencję polityki, nie osłabiać zabezpieczeń.
4. Ostatni sprawdzony workflow Deploy Web na SHA `fa07cb63` nie wykonał eksportu ani wdrożenia, ponieważ zatrzymał się na regresji testów.
5. Ostatni potwierdzony udany APK build na SHA `182ddfe7` poprzedza późniejsze zmiany main. Nie potwierdza APK odpowiadającego najnowszemu main.
6. Workflow `web.yml` wdraża do Firebase project `grafik-pracy-c9006`; repozytorium 3gf używa tego samego projektu i domyślnej witryny. Ryzyko wzajemnego nadpisywania WWW jest krytyczne.
7. W repozytorium istnieje nested `GrafikPracy_Final/.github/workflows/web.yml`; wymaga sprawdzenia, czy jest używany, zanim zostanie usunięty.
8. W katalogu `backend/` znajduje się centralne źródło API. Należy zachować je jako właściciela backendu telematycznego po potwierdzeniu wdrożeń.

## Zależności z 3GF
- 27 plików ma identyczną zawartość w obu repozytoriach.
- 28 wspólnych ścieżek ma różną zawartość.
- Szczególnie istotne różnice: AppRuntime.js, LocationService.js, apiClient.js, backend/server.js, backend/tripHistory.js i TripHistoryPanel.js.
- Szczegóły porównania należy traktować jako punkt wyjścia do mapy właścicieli, nie jako instrukcję kopiowania plików.

## Priorytety
- P0: rozdzielić hosting WWW Grafiku Pracy i 3GF.
- P0: naprawić rozbieżność testu 36 i doprowadzić do zielonego CI.
- P0: potwierdzić, że APK odpowiada aktualnemu main.
- P1: ustalić jednego właściciela backendu i kontraktu API.
- P1: rozdzielić AppRuntime na moduły po przygotowaniu testów regresyjnych.
- P1: uporządkować workflowy, aby nie dublowały kosztownych buildów.
- P2: dokumentacja, gałęzie i etykiety zadań.

## Zasady bezpieczeństwa
- Nie zmieniać `main` w ramach audytu.
- Nie usuwać gałęzi, tagów ani plików bez porównania i planu rollbacku.
- Nie publikować APK ani WWW przed pełną weryfikacją.
- Nie przenosić sekretów do repozytorium.
- Utrzymać darmową infrastrukturę i narzędzia.

## Status
Audyt wstępny zapisany na gałęzi audytowej. Brak zmian w kodzie aplikacji i brak wdrożeń.
