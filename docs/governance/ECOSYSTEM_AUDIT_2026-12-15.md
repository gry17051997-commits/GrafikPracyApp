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

## Addendum: audyt gałęzi, PR i kontroli dostępu (15.12.2026)

### Gałęzie
- Aktualny wynik paginowanego wyszukiwania: 121 gałęzi, w tym `main` i gałąź audytowa.
- Nie wykonywać masowego usuwania. Gałęzie z grudnia obejmują m.in. szablony grafików, historię tras, magazyny, godziny zmian, mapy i przypisania kierowców.
- Porównanie z main potwierdza, że ważne gałęzie są rozbieżne i mają niewielkie, ale znaczące zmiany w konkretnych plikach. Przykłady:
  - `feat/schedule-display-templates-jpg-2026-12-12`: 3 commity ahead, zmiany AppRuntime.js.
  - `feature/trip-history-release-final-2026-12-06`: 9 commitów ahead, zmiany TripHistoryPanel.js i backendu map matching/historii.
  - `fix/auto-map-warehouse-users-2026-12`: 16 commitów ahead, zmiany dashboardów i app.json.
  - `feature/per-shift-hours-warehouse-2026-12-03`: 7 commitów ahead, AppRuntime i testy.
  - `feature/central-gps-driver-history-integration`: 19 commitów ahead, zawiera dodatkowy gpsDriverAssignment.js i zmiany API.
- Wnioski z porównań nie oznaczają, że gałęzie można scalać w całości. Przed odzyskaniem zmian sprawdzić aktualny diff względem main i cherry-pickować logiczne, testowalne porcje.

### Otwarte Pull Requesty
- Wyszukiwanie zwróciło liczne otwarte PR, w tym PR #100 (mapa szczegółów przejazdu), #92 (standardy rozwoju), #88 (historia tras) i #77 (indywidualne godziny/magazyn zmian).
- PR #77 jest Draft i ma bazę `feature/schedule-list-view-sharing`, a nie `main`. Nie scalać bez uprzedniego ustalenia zależności.
- PR #92 wprowadza dokument standardów; istnieje odpowiednik PR #41 w 3GF. Uzgodnić jeden standard i nie utrzymywać dwóch sprzecznych kopii.
- PR #100 wymaga CI i walidacji na Android/Web przed scaleniem.
- Przed scaleniem każdego PR ponownie sprawdzić base SHA, head SHA, testy i konflikty, ponieważ stan main zmienia się niezależnie.

### Firebase Hosting
- Oba repozytoria mają `.firebaserc` z tym samym projektem `grafik-pracy-c9006`.
- Oba workflow `web.yml` generują tymczasowy root `firebase.json` z sekcją `hosting`, ale nie ustawiają odrębnego targetu ani site ID.
- To potwierdza wysokie ryzyko, że deployment jednego repozytorium opublikuje pliki drugiej aplikacji w tym samym domyślnym site.
- Przed kolejnym wdrożeniem ustalić dwa istniejące/nowe site ID i przypisać jawne targety. Najpierw odczyt konfiguracji Firebase, bez tworzenia zasobów lub zmian produkcyjnych.

### Konfiguracja Android/EAS
- Aktualny main ma Android package `pl.grafikpracy.app` i versionCode 50.
- Wspólny EAS projectId z 3GF nie jest sam w sobie dowodem konfliktu, ale wymaga rozdzielenia projektów lub udokumentowanego uzasadnienia.
- PR #23 w 3GF zawierał odłączenie EAS projectId, ale jego app.json ma historyczne version 1.2.8/versionCode 29. Nie przenosić tej konfiguracji w całości do obecnego 3GF.
- AppRuntime pozostaje monolitem ok. 269 KB.

### Kontrola dostępu GitHub
- Odczyt rulesets: brak rulesets w GrafikPracyApp; w 3GF aktywny jest ruleset Copilot Code Review dla default branch.
- Odczyt branch protection endpoint zwrócił 403 dla obu repozytoriów. Nie można zatem potwierdzić, czy klasyczna ochrona main jest skonfigurowana.
- Zalecenie: włączyć ochronę main, wymagane PR i wymagane zielone testy po sprawdzeniu dostępnych ustawień konta.

### CI i publikacje
- Ostatni odczyt runów: GrafikPracyApp ma nieudany Deploy Web #666 i Diagnostic APK #725 na SHA fa07cb63; test regresyjny 36 z 78 nie przeszedł.
- 3GF ma udany APK #290 na SHA 1a5de247 i udany Deploy Web #143 na SHA 670aadc1. Są to różne SHA, więc nie dowodzą, że ten sam commit przeszedł oba procesy.
- Nie publikować nowego wydania do czasu uzyskania spójnego zielonego zestawu testów i artefaktów dla jednego SHA.

### Stan
To jest audyt read-only plus dokumentacja na gałęzi audytowej. Nie zmieniono main, nie usunięto gałęzi, nie scalono PR i nie wykonano deploymentu.

## Addendum 2: status PR i CI (15.12.2026)
- Wyszukiwanie zwróciło 44 otwarte PR w repozytorium. To wymaga triage, a nie automatycznego scalania.
- PR #100 `fix/trip-history-detail-map-1.39` ma zielone CodeQL i cztery testy runtime, ale nie przechodzi `Validate Web + Android + Stage 3` ani build diagnostycznego APK. Przyczyną testu regresyjnego jest rozbieżność wersji: oczekiwano `1.37`, gałąź zawiera `1.39`. Gałąź jest również oparta na starszym stanie niż obecny main 1.47. Nie scalać w obecnej postaci.
- PR #100 zawiera poprawki mapy szczegółów, które należy porównać z aktualnym main i PR #62 w 3GF. Wartościową część można odzyskać selektywnie po odświeżeniu gałęzi.
- Ostatni workflow main #666 ma inny problem testowy: test 36/78 nadal oczekuje starego warunku guest. To oddzielny błąd testu na aktualnym main i ma osobny issue #102.
- Issue #101 śledzi rozdzielenie Firebase Hosting; issue #102 śledzi przywrócenie zielonego CI i APK.
- Nie wykonywać merge PR #100, #88, #77 ani #92 podczas porządkowania bez osobnego review i walidacji.

## Addendum 3: grupowanie końcówek gałęzi
Na podstawie pełnej listy refs GitHub:
- 121 gałęzi, 114 unikalnych SHA commitów.
- 3 grupy gałęzi wskazują dokładnie ten sam commit:
  - `backup/2026-10-13-maptiler-working` i `fix/android-live-map-webview-2026-10-13` (e57f02bc). Zachować backup MapTiler; druga nazwa jest kandydatem do późniejszego archiwum/usunięcia.
  - `diagnostic/app-bootstrap-runtime` i `fix/production-hardening-2026-09-28` (f664198d). Jedną z gałęzi można rozważyć do archiwizacji po sprawdzeniu PR i linków.
  - `feature/trip-history-rebuild-2026-12-06` i `feature/trip-history-release-final-2026-12-06` (8a86ae8f). Ten sam commit; zachować nazwę używaną przez aktywny PR #88, drugą oznaczyć jako kandydat do archiwizacji.
- Najwięcej gałęzi ma prefiks `fix/` (52), a następnie `feature/` (12). To potwierdza potrzebę klasyfikacji, ale nie jest powodem do masowego kasowania.
- Identyczny SHA commitów jest silniejszym dowodem duplikacji niż sama podobna nazwa. Mimo to przed usunięciem sprawdzić, czy gałąź nie jest używana przez PR, workflow lub zewnętrzny link.

## Addendum 4: przegląd punktów wejścia centralnego API
Odczyt aktualnego `backend/server.js` potwierdził:
- Globalne `app.use(cors())` bez allowlisty originów.
- Publiczny endpoint `POST /api/auth/register`.
- Pierwsze konto w pustej tabeli `users` otrzymuje automatycznie rolę admin.
- Endpoint `POST /api/auth/login` nie ma dedykowanego limitera prób w widocznym middleware.
- Istnieją limitery in-memory dla wybranych operacji schedule/proposal/public schedule, ale nie są podłączone do rejestracji/logowania.
- Hasła są hashowane scrypt, a weryfikacja korzysta z `timingSafeEqual`; tego mechanizmu nie zastępować bez potrzeby.
- To nie dowodzi, że produkcyjna baza jest pusta lub że konto admina jest obecnie zagrożone. Wymaga sprawdzenia konfiguracji i stanu kont przed zmianą.
- Utworzono issue [#103](https://github.com/gry17051997-commits/GrafikPracyApp/issues/103) na kontrolowany bootstrap admina, CORS allowlist, ochronę logowania/rejestracji i testy.

## Addendum 5: duplikacja workflow CI
- `diagnostic-apk.yml` GrafikPracyApp uruchamia się na każdym push do main i każdym PR, bez paths filter.
- `android-apk.yml` uruchamia testy runtime na PR.
- `pr-validation.yml` wykonuje własne testy i walidację Android/Web.
- `build-apk.yml` wykonuje produkcyjny APK build po push do main.
- To powoduje nakładanie się kosztownych zadań. 3GF ma `diagnostic-apk.yml` i `android-apk.yml` ustawione manual-only, więc konfiguracje repozytoriów nie są spójne.
- Utworzono issue [#104](https://github.com/gry17051997-commits/GrafikPracyApp/issues/104), aby uprościć CI bez usuwania pokrycia testowego.

## Addendum 6: krytyczne rozbieżności aktywnego API 3GF
Potwierdzono, że frontend 3GF korzysta z centralnego API Grafiku Pracy, a nie z `3gf/backend/server.js`.
- 3GF `apiClient.js` odczytuje `EXPO_PUBLIC_API_URL`; workflow WWW wskazuje jawnie centralny endpoint `https://grafik-pracy-api-fra.onrender.com`. APK pobiera adres z sekretu `EXPO_PUBLIC_API_URL`.
- 3GF `apiGetGpsTrips()` oczekuje `warehouseStops`, a `TripHistoryPanel.js` buduje oś czasu z tras i zdarzeń magazynowych.
- Aktywny centralny API Grafik Pracy zwraca jednak `warehouseStops: []` i wywołuje `buildTrips()` bez `warehouseGeo` oraz bez `requireWarehouseEndpoints`. Szczegóły przejazdu również nie używają geometrii magazynów.
- 3GF ma lokalną kopię `backend/tripHistory.js` z segmentacją magazynową i `buildWarehouseStops()`, ale ten kod nie jest wywoływany przez aktywne API. `render.yaml` deklaruje osobny backend 3GF, ale nie jest to endpoint używany przez workflow WWW i nie potwierdzono aktywności usługi.
- Lokalna implementacja 3GF ma próg `stationaryDuration() > 10 min` w podziale trasy, podczas gdy zdarzenie postoju jest kwalifikowane przez `>= 10 min`. Wymaganie użytkownika to co najmniej 10 minut, więc warunki muszą być identyczne.
- Utworzono [issue #105](https://github.com/gry17051997-commits/GrafikPracyApp/issues/105) oraz [issue #68](https://github.com/gry17051997-commits/3gf/issues/68).

### Przekazanie kierowcy
- Aktywny centralny API wywołuje `resolveGpsDriverAssignment(q, observed)` bez poprzedniego punktu GPS.
- Resolver centralny przypisuje kierowcę na podstawie zmiany z grafiku i nie sprawdza przyjazdu/postoju w SP3.
- Ekran 3GF informuje jednak, że przypisanie zmienia się wyłącznie po wykryciu postoju w SP3.
- Stara implementacja 3GF ma testy opisujące to zachowanie, ale korzysta ze starej tabeli `schedules`, więc nie może być skopiowana bez adaptacji do centralnego modelu `documents`.
- Utworzono [issue #106](https://github.com/gry17051997-commits/GrafikPracyApp/issues/106) oraz [issue #69](https://github.com/gry17051997-commits/3gf/issues/69).

### Geometria magazynów
- Pliki `warehouseLocations.js` w obu repozytoriach różnią się tylko linkiem mapy SP3. Współrzędne, granice i promienie są identyczne w aktualnym main.
- Oznacza to, że można użyć tej samej geometrii w centralnym backendzie bez kopiowania nieaktualnych granic. Nadal trzeba pobierać aktualne nadpisania `warehouseGeo` z dokumentu `warehouseZones/main`.

## Addendum 7: decyzje dotyczące odzyskiwania funkcji
Porównanie starszych gałęzi z main wykazało:
- Aktualny main już ma edytowalne godziny dla poszczególnych zmian (`shift.startTime`, `shift.endTime`) i edytor zmiany. Gałąź `feature/per-shift-hours-warehouse-2026-12-03` jest 107 commitów za main i nie jest źródłem do merge. Funkcjonalność jest już obecna w main.
- Aktualny main ma wiele szablonów tabel, list, kart i podsumowań, a także eksport JPG/PDF. Gałąź `feat/schedule-display-templates-jpg-2026-12-12` jest 79 commitów za main i zawiera starszą, uboższą listę szablonów. Nie scalać.
- Gałąź `fix/auto-map-warehouse-users-2026-12` jest 81 commitów za main. Nie kopiować całego AppRuntime ani dashboardów. Sprawdzać wyłącznie małe, nadal aktualne poprawki.
- Starsze gałęzie mapy/historii GPS w 3GF również są za main i część ich UI została już zastąpiona. Nie przywracać ich bez testu porównawczego na urządzeniu.
- Wniosek: w tych obszarach odzyskiwanie zmian nie jest obecnie priorytetem. Priorytetem jest naprawa aktywnego centralnego API, aby frontend 3GF otrzymywał prawidłowe zdarzenia i przypisanie kierowcy.

### Rejestry
Dodano `TASKS.md` i `DECISIONS.md` w gałęzi audytowej. Szczegóły zadań pozostają w GitHub Issues.

## Addendum 8: rozpoczęcie naprawy P0 #105
- Utworzono gałąź `fix/central-warehouse-trip-segmentation-2026-12-15` od aktualnego `main`.
- Otworzono Draft PR [#107](https://github.com/gry17051997-commits/GrafikPracyApp/pull/107).
- Dodano do centralnego backendu segmentację tras zależną od `warehouseGeo`, zdarzenia `warehouse_stop` i próg postoju co najmniej 10 minut.
- Endpoint listy tras zwraca teraz wyliczone `warehouseStops`; lista i szczegóły używają tej samej logiki magazynowej.
- Próg ruchu jest zgodny z regułą: prędkość 5 km/h i niższa jest traktowana jako postój.
- Dodano testy logiki i test kontraktu endpointu. Pierwsze uruchomienia CI wykryły błędy w samych testach/ich asercjach; zostały poprawione i uruchomiono ponowne workflowy. Wynik najnowszego SHA wymaga jeszcze potwierdzenia.
- PR pozostaje Draft, nie ma merge i nie ma deploymentu. Issue #105 nie zamykamy do czasu przejścia testów i przeglądu.

## Addendum 9: rozpoczęcie naprawy przekazania kierowcy
- Utworzono gałąź `fix/central-sp3-driver-handover-2026-12-15` na bazie PR #107.
- Otworzono Draft PR [#108](https://github.com/gry17051997-commits/GrafikPracyApp/pull/108), którego bazą jest gałąź PR #107, aby zmiany można było walidować warstwowo.
- Resolver centralny otrzymuje poprzedni chronologiczny punkt GPS i aktualną geometrię SP3.
- Handover jest potwierdzany na podstawie dwóch kolejnych punktów w geofence SP3, które wskazują pozostawanie pojazdu w miejscu. Nie dodano progu prędkości.
- Poprzedni kierowca pozostaje przypisany poza SP3, także po planowym końcu zmiany.
- Jeśli kolejna zmiana zaczyna się w ciągu 30 minut i pojazd stoi na SP3, przypisywany jest kolejny kierowca.
- Dodano testy resolvera i integracji ingestu. Wyniki CI dla najnowszego SHA są w toku.
- PR #108 nie jest scalony i nie powoduje deploymentu.

## Addendum 10: idempotencja kolejki offline GPS
- 3GF `LocationService.js` generuje stabilny `pointId` dla każdego pomiaru, zapisuje go w kolejce i ponawia ten sam payload po timeoutach.
- Centralny `POST /api/gps` wcześniej ignorował `pointId` i za każdym retry wykonywał nowy INSERT do `gps_history`. `gps_current` ma monotoniczny UPSERT, ale nie zabezpiecza historii przed duplikatami.
- To może tworzyć powielone punkty i fałszywe postoje/segmenty tras.
- Utworzono issue [#109](https://github.com/gry17051997-commits/GrafikPracyApp/issues/109) oraz 3GF issue [#70](https://github.com/gry17051997-commits/3gf/issues/70).
- Implementacja jest w Draft PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110), opartym na PR #108. Dodaje nullable point_id, partial unique index i `ON CONFLICT DO NOTHING`, bez przepisywania starych danych.
- PR #110 nie jest scalony ani wdrożony.

## Addendum 11: konsolidacja poprawek GPS
- PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110) został przekierowany bezpośrednio na `main` i zawiera zmiany z wcześniejszych PR #107 i #108 oraz idempotencję GPS #109. PR #107 i #108 zamknięto jako zastąpione, bez merge; ich gałęzie pozostają zachowane.
- Zakres jednego PR: magazynowa segmentacja tras, przekazanie kierowcy SP3, ochrona kolejki offline przed duplikatami.
- PR pozostaje Draft i nie jest scalony. Wymaga pełnego CI i końcowego QA.

- [Pełny inwentarz gałęzi](BRANCH_INVENTORY_2026-12-15.md)

## Addendum 12: plan refaktoryzacji monolitu
- AppRuntime.js ma ok. 269 KB. Utworzono issue [#111](https://github.com/gry17051997-commits/GrafikPracyApp/issues/111) na etapową ekstrakcję modułów po stabilizacji GPS i CI.

## Addendum 13: walidacja centralnego GPS
- Na aktualnym SHA PR #110 centralny workflow backendu zakończył się sukcesem: **53/53 testy**.
- Potwierdzono testami: inny magazyn jako warunek zakończenia trasy, postój początkowy poza czasem trasy, próg dokładnie 10 minut, 5 km/h jako postój, SP3-only handover, okno 30 minut, północ, DST Europe/Warsaw, zachowanie ostatniego przypisanego kierowcy i idempotencję pointId.
- PR Validation, Diagnostic APK i CodeQL dla aktualnego SHA są nadal w toku. Brak merge i deploymentu.

## Addendum 11: bieżący status walidacji PR #110
- Wspólny Draft PR #110 zawiera segmentację tras według magazynów, przekazanie kierowcy w SP3 oraz idempotencję ingestu pointId.
- Dodatkowe przypadki brzegowe zostały objęte testami: postój na magazynie początkowym nie kończy trasy; postój na magazynie innym niż początkowy kończy trasę po co najmniej 10 minutach; punkty geofence są testowane na rzeczywistych wielokątach; brak metadanych w pojedynczym punkcie nie powinien gubić ostatniego przypisania kierowcy.
- Central API Check przeszedł na SHA `c4239b3d`; CodeQL również success.
- PR Validation oraz Android Runtime Diagnostics były wielokrotnie anulowane przez szybkie pushowanie kolejnych poprawek. Nie uznawać ich za zaliczone.
- Diagnostic APK nadal kompiluje się na SHA `c4239b3d`; build, weryfikacja ZIP i upload nie zostały jeszcze potwierdzone.
- PR pozostaje Draft i nie jest scalony. Brak deployu.

## Addendum 14: potwierdzenie testów po doprecyzowaniu postojów
- Na aktualnym SHA `1f6567b3` Central API Check zakończył się sukcesem: **54/54 testy, 0 błędów**.
- Zwykłe postoje poza magazynami nie są osobnymi zdarzeniami historii; ich łączny czas pozostaje w `stopSeconds`.
- Postoje magazynowe są osobnymi zdarzeniami `warehouseStops`; trasa kończy się dopiero na innym magazynie niż początkowy.
- PR Validation dla tego samego SHA jest w toku i obejmuje web export oraz budowę/verify APK. Nie scalono ani nie wdrożono.

- [Inwentarz otwartych Pull Requestów](OPEN_PR_INVENTORY_2026-12-15.md)

## Addendum 15: wersjonowanie kontraktu API
- Utworzono centralne issue [#112](https://github.com/gry17051997-commits/GrafikPracyApp/issues/112) na wersjonowanie kontraktu i testy zgodności API z 3GF.

## Addendum 16: audyt uprawnień endpointów
- Przegląd tras centralnego API wykazał, że `GET /api/assignments` wymaga tylko auth i zwraca wszystkie aktywne przypisania pojazd/telefon/użytkownik. Utworzono issue [#113](https://github.com/gry17051997-commits/GrafikPracyApp/issues/113), aby ustalić potrzebny zakres dostępu.
- `DELETE /api/store/:collection/:id` nie wywołuje `assertCollectionName`, w przeciwieństwie do pozostałych metod store. Dopisano to do issue #103.
- `/api/public/schedule` jest celowo publiczny i read-only zgodnie z wymaganiem publicznych linków; endpoint ma limit odczytu. Nie zmieniać tej dostępności bez decyzji użytkownika.
- `/api/gps/device` i `/api/gps` są publiczne na poziomie Express, ale wymagają aktywnego device token hash w bazie.

## Addendum 17: ograniczenie Maven Central 429
- W PR #110 równolegle uruchomiły się Diagnostic APK i PR Validation, oba wykonujące Gradle build.
- Diagnostic APK zakończył się błędem po trzech próbach pobrania `com.google.code.gson:gson:2.9.1`; Maven Central zwrócił HTTP 429 Too Many Requests.
- Syntax check, testy frontendowe, Expo config, prebuild i konfiguracja JS bundle zakończyły się sukcesem. Nie powstał APK z tego joba, bo build nie mógł pobrać zależności.
- To ograniczenie zewnętrznego repozytorium i nadmiarowych równoległych buildów, nie wykryty błąd kodu.
- Issue #104 uzupełniono o manual-only Diagnostic APK i cache Gradle. PR Validation nadal wykonuje wymagany APK build.

## Addendum 18: weryfikacja wcześniejszych wymagań UI w main
Na podstawie aktualnego kodu GrafikPracyApp `main`:
- Zakładka Czat nie występuje już w nawigacji; raporty zostały przeniesione do sekcji historii raportów.
- Publiczne linki do grafików są generowane w AppRuntime jako `?pracownik=P`, `?pracownik=M`, `?pracownik=L`. App.js przekazuje klucz do PublicScheduleView.
- PublicScheduleView domyślnie pokazuje wybranego pracownika i ma przełącznik widoku wszystkich pracowników. Strona nie ma pozostałych zakładek aplikacji.
- LiveLocationDashboard pobiera całą flotę do `fleet`, a mapa rysuje wszystkie pozycje z tablicy `vehicles`; karta szczegółowa i historia poniżej dotyczą jednego wybranego pojazdu.
- Te funkcje są już obecne w kodzie main. Nie zostały zmienione w PR #110 i nie były przez ten audyt publikowane w nowym APK.

## Addendum 19: pełna walidacja PR #110
Na SHA `1f6567b3`:
- Central API Check: SUCCESS, 54/54 testy.
- PR Validation: SUCCESS, testy produkcyjne, smoke test live API/login, Expo config, Web export, native Android project, release APK build, ZIP verification i upload artifact.
- Zweryfikowany APK artifact: `Grafik-Pracy-Standard-APK`, retencja 14 dni.
- CodeQL Advanced: SUCCESS.
- Build Gemini audit package: SUCCESS.
- Diagnostic APK: FAILURE wyłącznie przez Maven Central HTTP 429 dla Gson po 3 próbach; nie jest to błąd kodu. Główny PR Validation APK mimo tego zbudował się i przeszedł weryfikację.
- Android Runtime Diagnostics: QUEUED.
- Brak merge, release i deploymentu.

## Addendum 20: singleton administratora
- Aktualny `POST /api/users` pozwala adminowi tworzyć kolejne konta admin, a `PATCH /api/users/:uid` pozwala promować użytkowników. To nie spełnia wymagania jednego administratora.
- Utworzono issue [#114](https://github.com/gry17051997-commits/GrafikPracyApp/issues/114). Najpierw należy sprawdzić produkcyjne konta w PostgreSQL, dopiero potem dodać ograniczenie i procedurę transferu.

### Uwaga o prywatności publicznych grafików
- Linki `?pracownik=P/M/L` nie są hasłem ani sekretem, zgodnie z wymaganiem.
- Endpoint publiczny zwraca cały grafik, a widok pracownika filtruje go w przeglądarce; przełącznik pozwala pokazać wszystkich.
- W praktyce każda osoba posiadająca dowolny link może przełączyć widok i zobaczyć wszystkie zmiany. To konsekwencja wymaganego publicznego przełącznika „wszyscy”, nie błąd implementacji. Nie zmieniać bez decyzji użytkownika.

## Addendum 21: PR #115 na ograniczenie duplikacji CI
- Otworzono Draft PR [#115](https://github.com/gry17051997-commits/GrafikPracyApp/pull/115). Diagnostic APK i Android Runtime Diagnostics stają się manual-only, PR Validation dostaje cache Gradle/npm i npm ci. Produkcyjny build-apk pozostaje bez zmian.

## Addendum 22: nieaktualny test autoryzacji floty
- PR #115 zawiera poprawkę testu 36, który oczekiwał starej roli guest. Aktualny backend dopuszcza admin/employee/locator i filtruje locatora do przypisanych pojazdów. Polityki dostępu nie zmieniano.


## Addendum 3: wznowienie audytu, porównanie gałęzi i Render (15.12.2026)

### Potwierdzone zasoby Render
Odczyt workspace `My Workspace`:
- `grafik-pracy-api-fra`: web service, repozytorium `GrafikPracyApp`, branch `main`, root `backend`, Frankfurt, plan Free, URL `https://grafik-pracy-api-fra.onrender.com`.
- `grafik-pracy-api`: web service, to samo repozytorium/branch/root, Oregon, plan Free, URL `https://grafik-pracy-api.onrender.com`.
- Lista instancji PostgreSQL Render: brak instancji.
- Nie znaleziono usługi Render wdrażanej z repozytorium 3GF.
- Nie zmieniono usług, środowisk, baz ani deploymentów. Nie wyłączać starszej usługi Oregon bez sprawdzenia użycia adresu przez klientów.

### Status PR i CI
- Centralny PR #110 pozostaje Draft. Central API Check: SUCCESS; PR Validation: SUCCESS (w tym web export i APK build/verify); CodeQL: SUCCESS. Android Runtime Diagnostics pozostawał queued podczas ostatniego odczytu. Diagnostic APK zakończył się FAILURE wyłącznie przez Maven Central HTTP 429 podczas pobierania Gson, po 3 próbach. Nie jest to błąd kompilacji źródeł aplikacji.
- PR #115 (CI deduplication/cache) pozostaje Draft, ale PR Validation, CodeQL i build pakietu audytowego zakończyły się SUCCESS; APK w PR Validation został zbudowany i zweryfikowany.
- 3GF PR #73 (resize mapy szczegółów) pozostaje Draft; PR Validation i CodeQL były in_progress podczas ostatniego odczytu.
- Żaden z powyższych PR nie został scalony ani wdrożony w ramach wznowienia audytu.

### Porównanie gałęzi do aktualnego main
- Gałęzie GPS/historii tras są rozbieżne i bazują na starszych commitach. Przykładowo 3GF `fix/warehouse-stop-trip-splitting-and-map-2026-12-10` ma 10 commitów ahead i 102 behind; Grafik `feature/central-gps-driver-history-integration` ma 19 ahead i 100 behind.
- Gałąź 3GF `fix/gps-history-build-and-central-api-contract` ma 36 ahead i 158 behind. Jej ostatni commit zawierał korektę JSX z literalnym znakiem `\\n`; nie przenosić tej gałęzi w całości.
- Gałąź Grafik `feature/per-shift-hours-warehouse-2026-12-03` ma 7 ahead i 107 behind; jej dodatkowe testy dotyczą edycji godzin i magazynu dla pojedynczej zmiany. Przed odzyskaniem funkcji trzeba porównać bieżący main i aktualne UI.
- Gałąź 3GF `fix/3gf-gps-long-running-stability` ma 20 ahead i 87 behind; część zmian dotyczy diagnostyki podpisu i ścieżek builda, a niekoniecznie stabilności GPS. Nie scalać jej całościowo.
- Wnioski: odzyskiwać pojedyncze funkcje i testy po aktualizacji do bieżącego main, nie wykonywać merge/cherry-pick całych historycznych gałęzi.

### Następny krok
Dokończyć przegląd PR i wybranych diffów funkcjonalnych; następnie przygotować małe, odwracalne PR-y refaktoryzacyjne po testach charakterystyki. Rozdzielenie Firebase Hosting pozostaje blokadą przed następnym wdrożeniem WWW.

## Addendum 23: blokada przypadkowych publikacji przy zmianach CI
- PR #115 dodaje wykluczenia test-only i workflow-only ścieżek z automatycznych triggerów `build-apk.yml` i `web.yml`. Ręczne `workflow_dispatch` pozostaje. Dzięki temu merge samej korekty CI nie opublikuje APK ani WWW.
