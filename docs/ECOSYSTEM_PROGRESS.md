# Rejestr postępu ekosystemu Grafik Pracy + 3GF

> Kanoniczne źródło prawdy dla zakresu, statusów zadań i dowodów obu aplikacji. Aktualizuj ten plik po każdym rzeczywistym etapie prac. Nie traktuj go jako raportu z samej analizy.

## Zasady nadrzędne

- Zakres obejmuje uzgodnione funkcje i stabilizację GrafikPracyApp oraz 3GF.
- Wskaźnik 72% (72,15% przed zaokrągleniem) z 2026-12-18 jest wyłącznie historyczną bazą. Nie jest bieżącym wynikiem.
- Nowy łączny procent wolno obliczyć dopiero po aktualnej weryfikacji wszystkich dziewięciu kategorii i obu repozytoriów w kategoriach wspólnych.
- Stałe wagi: 18%, 17%, 20%, 15%, 10%, 8%, 5%, 3%, 4%. Nie zmieniaj wag ani mianownika.
- Otwarty PR, analiza, plan, issue, komentarz, checkpoint, samo CI bez merge, sam merge bez wymaganej weryfikacji ani samo wydanie nie oznaczają ukończenia funkcji.
- Uznaj zadanie za ukończone dopiero po spełnieniu kryteriów akceptacji i zapisaniu dowodów. Dowody powinny wskazywać repo, SHA/commit, pliki lub PR, testy i ich wynik, a dla funkcji produkcyjnych także wdrożenie lub potwierdzone działanie.
- Nie licz ponownie efektu już obecnego w main. Stare PR-y nie są automatycznie zaległościami. Sprawdź aktualność i powiązanie z aktywnym zakresem.
- Gdy dowodu brakuje, status to „niezweryfikowane”, a nie domniemane „ukończone”.
- Rejestr aktualizuj atomowo po zakończeniu logicznego etapu. Każdy wpis musi być odtwarzalny z linków GitHub.

## Statusy

| Status | Znaczenie |
|---|---|
| Ukończone i zweryfikowane | Zmiana jest w main, kryteria akceptacji i wymagane testy są spełnione, dowody zapisane. |
| W trakcie | Istnieje aktywna implementacja lub walidacja, ale kryteria nie są jeszcze spełnione. |
| Zaplanowane | Zatwierdzony element zakresu, bez rozpoczętej implementacji. |
| Zablokowane | Dalszy krok zależy od konkretnego sekretu, uprawnienia, decyzji lub zewnętrznej przeszkody. |
| Niezweryfikowane | Nie ma wystarczających aktualnych dowodów, by przypisać inny status. |
| Odrzucone / zastąpione | Zakres wycofany lub zastąpiony innym rozwiązaniem; podaj przyczynę i link. |

## Aktualny punkt kontrolny repozytoriów

Stan odczytany z GitHub 2026-12-20. SHA są punktami odniesienia, nie potwierdzeniem ukończenia wszystkich funkcji.

| Repozytorium | Gałąź | Ostatni commit kodu produktu przed dodaniem rejestru |
|---|---|---|
| GrafikPracyApp | main | [845adfa8e7fe2184311cfd6bab66040363fe0af4](https://github.com/gry17051997-commits/GrafikPracyApp/commit/845adfa8e7fe2184311cfd6bab66040363fe0af4) |
| 3GF | main | [6847cc3dcbb9eaaeefd490cb9761552e6621adff](https://github.com/gry17051997-commits/3gf/commit/6847cc3dcbb9eaaeefd490cb9761552e6621adff) |

Ostatnie znane zmiany w main:
- GrafikPracyApp: wydanie v1.51 oraz zmiany izolacji historii tras według pojazdu (#149).
- 3GF: wydanie v1.4.12, utwardzenie pomiarów ruchu/historii tras, deduplikacja punktów GPS między segmentami oraz walidacja współrzędnych trwałej kolejki (PR #116 scalony 2026-12-20).
- To są dowody obecności commitów w main. Każda funkcja wymaga odrębnej weryfikacji kryteriów i testów przed uznaniem jej za ukończoną.

## Rejestr dziewięciu kategorii

Oceny pozostają **niezweryfikowane** do czasu kompletnego audytu. Nie kopiuj historycznych ocen bazowych jako bieżących.

| # | Kategoria | Waga | Aktualna ocena | Status weryfikacji | Wymagane dowody |
|---:|---|---:|---|---|---|
| 1 | Grafik, pracownicy, generator, zmiany i rozliczenia | 18% | — | Niezweryfikowane | Aktualny kod main, testy logiki grafiku/rotacji/zamian/rozliczeń, issue i wdrożone zachowanie. |
| 2 | Centralne API, konta, administracja, synchronizacja i bezpieczeństwo | 17% | — | Niezweryfikowane | Kontrakty API, autoryzacja, uprawnienia, migracje, testy integracyjne, CORS/logowanie, stan produkcji. |
| 3 | GPS, tło, kolejka offline, retry i przypisanie pojazdu | 20% | — | Niezweryfikowane | Kod obu aplikacji, trwałość kolejki, deduplikacja, ACK, retry, testy awarii i ograniczeń Androida. |
| 4 | Historia tras, magazyny, postoje, filtry i mapy | 15% | — | Niezweryfikowane | Algorytmy segmentacji, granice magazynów, postoje, filtry per pojazd, mapy, testy regresji. |
| 5 | Android/Web, UI, eksport i udostępnianie | 10% | — | Niezweryfikowane | Osobny audyt UI obu aplikacji, wszystkie ekrany i przepływy, eksport, responsywność, dostępność, testy. |
| 6 | Raporty, powiadomienia i workflow kierowcy | 8% | — | Niezweryfikowane | Przepływy raportów, powiadomień i statusów, testy oraz potwierdzone działanie. |
| 7 | Architektura i refaktoryzacja | 5% | — | Niezweryfikowane | Mapy zależności, aktywne entrypointy, wydzielone moduły, testy zachowania i brak regresji. |
| 8 | Hosting, wdrożenia i infrastruktura | 3% | — | Niezweryfikowane | Grafik WWW i centralne API, konfiguracja środowisk, workflow deploy, health check, rollback. |
| 9 | Testy, wydania i weryfikacja urządzeń | 4% | — | Niezweryfikowane | CI, testy jednostkowe/integracyjne, CodeQL, APK, podpis/aktualizacja, emulator; test fizyczny tylko jeśli faktycznie wykonany. |

**Łączny postęp: niezweryfikowany.** Historyczna baza: 72% z 2026-12-18. Nie pokazuj nowego procentu, dopóki wszystkie dziewięć kategorii nie ma aktualnych, wystarczających dowodów.

## Aktywne i zatwierdzone elementy zakresu

Poniższa lista jest indeksem do dalszej pracy, a nie deklaracją ukończenia. Przed zmianą statusu sprawdź issue/PR i aktualny main.

### GrafikPracyApp
- [#148](https://github.com/gry17051997-commits/GrafikPracyApp/pull/148) trwała kolejka GPS: sprawdź aktualny stan w main i testy, nie licz otwartego PR jako wdrożenia.
- [#147](https://github.com/gry17051997-commits/GrafikPracyApp/pull/147) idempotentne retry PostgreSQL: sprawdź aktualny stan w main i testy.
- [#149](https://github.com/gry17051997-commits/GrafikPracyApp/issues/149) historia tras filtrowana według pojazdu: commit obecny w historii main; zweryfikuj testy i zachowanie.
- [#157](https://github.com/gry17051997-commits/GrafikPracyApp/issues/157) mapa w zakładce Teraz; [PR #151](https://github.com/gry17051997-commits/GrafikPracyApp/pull/151) wymaga sprawdzenia aktualnego merge, konfiguracji i wdrożenia.
- [#117](https://github.com/gry17051997-commits/GrafikPracyApp/issues/117) refaktoryzacja aktywnego AppRuntime.
- [#119](https://github.com/gry17051997-commits/GrafikPracyApp/issues/119), [#103](https://github.com/gry17051997-commits/GrafikPracyApp/issues/103), [#120](https://github.com/gry17051997-commits/GrafikPracyApp/issues/120) bezpieczeństwo API i bootstrap administratora.
- [#160](https://github.com/gry17051997-commits/GrafikPracyApp/issues/160) pełny audyt i dopracowanie UX/UI.
- [#101](https://github.com/gry17051997-commits/GrafikPracyApp/issues/101) rozdzielenie i naprawa procesu Firebase Hosting.

### 3GF
- [#104](https://github.com/gry17051997-commits/3gf/pull/104) segmentowana kolejka GPS: sprawdź aktualny stan w main i testy.
- [#102](https://github.com/gry17051997-commits/3gf/issues/102) normalizacja metadanych kolejki: commit jest w historii main; zweryfikuj testy i zachowanie.
- [#71](https://github.com/gry17051997-commits/3gf/issues/71) refaktoryzacja aktywnego TelematicsApp/LocationService.
- [#105](https://github.com/gry17051997-commits/3gf/issues/105) pełny audyt i dopracowanie UX/UI.
- [#67](https://github.com/gry17051997-commits/3gf/issues/67) weryfikacja EAS i nieużywanego backendu Render.

### Zatwierdzone rozszerzenia po stabilizacji
- Grafik: wiele grafik i scheduleId, prywatny grafik KAMAG, widok „Moje”, stawki i audytowalne korekty, propozycje zamian.
- 3GF: centrum pojazdów, przypisanie kierowcy, magazyny/geofencing, segmentacja tras, postoje, diagnostyka i historia 7 dni.
- Wspólny ekosystem: spójne identyfikatory, kontrakty API, uprawnienia i testy kontraktowe.
- Widgety Androida, panel kierowcy i status floty pozostają przyszłymi rozszerzeniami, poza bieżącą oceną do czasu rozpoczęcia zatwierdzonego etapu.

## Format wpisu po zakończonym zadaniu

Każde zadanie ma otrzymać wpis z polami:
- ID zadania / issue / PR:
- Repozytorium:
- Zakres i kryteria akceptacji:
- Status:
- Commit w main i SHA:
- Zmienione pliki:
- Testy: komenda/nazwa, wynik, link do run:
- Wdrożenie / potwierdzone działanie:
- Ryzyka i ograniczenia:
- Data weryfikacji:
- Wpływ na kategorię i uzasadnienie:
- Linki do dowodów:

Nie wpisuj „ukończone” bez linkowalnego dowodu. Jeśli zadanie jest częściowe, zapisz co dokładnie pozostało.

## Historia zmian rejestru

| Data | Zmiana | Dowód |
|---|---|---|
| 2026-12-19 | Utworzono kanoniczny rejestr i schemat dowodów. Kategorie pozostają niezweryfikowane do czasu pełnego audytu. | Commit tworzący ten plik. |


## Dowód wykonania: 3GF PR #116, walidacja współrzędnych kolejki GPS (2026-12-20)

- Repozytorium: gry17051997-commits/3gf; zadanie: stabilizacja integralności trwałej kolejki GPS, kategoria 3 (GPS).
- Status: scalone do main. PR: [#116](https://github.com/gry17051997-commits/3gf/pull/116).
- Commit w main: [6847cc3dcbb9eaaeefd490cb9761552e6621adff](https://github.com/gry17051997-commits/3gf/commit/6847cc3dcbb9eaaeefd490cb9761552e6621adff).
- Zmiany: GrafikPracy_Final/locationQueuePolicy.js; GrafikPracy_Final/tests/location-queue-policy.test.js.
- Kryteria sprawdzone: odrzucanie brakujących, niefinitywnych, logicznie niepoprawnych i poza zakresem WGS84 współrzędnych; normalizacja tekstowych wartości liczbowych; testy regresyjne.
- CI PR head 5e9ab6a298efe10e7194bb8cd07881f25554eba6: PR Validation PASS (50548483257), Workflow and Test Validation PASS (50548483278), CodeQL Advanced PASS (50548483203).
- Merge: squash, wynik 6847cc3dcbb9eaaeefd490cb9761552e6621adff. CodeQL na main po merge: PASS (50548494241, SHA edb2427fe802b96d2261fb614a4e3fb351e19a03). Pełny zestaw testów po merge nie został osobno uruchomiony; testy PR zaliczone.
- Ryzyko pozostałe: testy urządzeniowe po odtworzeniu/odczycie starszej kolejki i scenariusze utraty sieci nie zostały wykonane na fizycznym telefonie. Nie uznawać całego GPS za ukończony.
- Wpływ: potwierdza węższy zakres walidacji danych kolejki; nie podnosi łącznego procentu, ponieważ kompletna ocena dziewięciu kategorii nadal nie została wykonana.


## Dowody wykonania: naprawa smoke testu API i pinowanie GitHub Actions (2026-12-20)

### GrafikPracyApp: PR #165, naprawa HTTP 429 w CI
- Status: MERGED do main. PR: [#165](https://github.com/gry17051997-commits/GrafikPracyApp/pull/165), powiązane zadanie [#164](https://github.com/gry17051997-commits/GrafikPracyApp/issues/164).
- Merge commit: [4e17bcd12a66c2f234aa11ba37661763df92a1a5](https://github.com/gry17051997-commits/GrafikPracyApp/commit/4e17bcd12a66c2f234aa11ba37661763df92a1a5). Aktualny main po PR #162: [4db23bef21f5cd775bcc4c8226956bf9671861b7](https://github.com/gry17051997-commits/GrafikPracyApp/commit/4db23bef21f5cd775bcc4c8226956bf9671861b7).
- Pliki: .github/workflows/pr-validation.yml; GrafikPracy_Final/package.json; GrafikPracy_Final/scripts/smoke-test-central-api.js; GrafikPracy_Final/tests/central-api-smoke.test.js.
- Polityka: 429 respektuje Retry-After (sekundy/data HTTP), ograniczone próby i budżet 30 s; 5xx i błędy sieciowe mają ograniczone retry; inne 4xx nie są ponawiane. Smoke test pozostaje obowiązkowy i fail-closed.
- Testy i CI PR #165: Workflow and Test Validation PASS (50586664613); Build Gemini audit package PASS (50586664624); CodeQL Advanced PASS (50586664642); PR Validation PASS (50586664688). PR Validation wykonał eksport WWW, build APK, sprawdzenie APK i kompatybilność aktualizacji in-place.
- Main po PR #162: Workflow and Test Validation PASS (50663830076); Full Project Audit PASS (50663829999); Build Gemini audit package PASS (50663829948); Deploy Web PASS (50663830083); CodeQL Advanced PASS (50663830033).
- Nie wykonywano ręcznych żądań testowych do produkcji. Nie zmieniano limitów Render/WAF/API ani sekretów. PR #162 również scalony do main jako 4db23bef21f5cd775bcc4c8226956bf9671861b7.
- Branch naprawczy fix/ci-rate-limit-aware-smoke-2026-12-20 (head d019f3db70305acaf731a4cc072d7b3f12e55b98) jest historycznym branchem PR #165, który został scalony. Nie kontynuować na nim i nie tworzyć duplikatu. Porównanie z aktualnym main wykazuje 4 commity ahead i 2 behind, co wynika z historii branchu po merge; poprawka jest już w main.

### 3GF: PR #121, przypięcie zależności GitHub Actions
- Status: MERGED do main. PR: [#121](https://github.com/gry17051997-commits/3gf/pull/121), powiązane issue [#119](https://github.com/gry17051997-commits/3gf/issues/119).
- Branch: copilot/pin-actions-pr-validation; head SHA: 8611ea86cb20abf4be3cd8bb22f78404789208fe. Merge commit: [fb7b50bcca797f10544343f38c644477f54ac2e2](https://github.com/gry17051997-commits/3gf/commit/fb7b50bcca797f10544343f38c644477f54ac2e2).
- Zmieniony wyłącznie .github/workflows/pr-validation.yml: pięć ruchomych tagów zastąpiono pełnymi SHA. Każdy z pięciu SHA ponownie potwierdzono przez GitHub API jako dokładny cel odpowiedniego taga upstream.
- PR Validation PASS (50673801127), Workflow and Test Validation PASS (50673801145), CodeQL Advanced PASS (50673801139). PR Validation objął eksport WWW, build APK, weryfikację integralności i kompatybilności aktualizacji in-place.
- Niezależny audyt referencji: pięć pełnych SHA, zero nierozwiązanych wpisów. Audyt klasyfikował format referencji, a zgodność z tagami potwierdzono osobnym odczytem refs/tags upstream.
- Po merge main SHA: fb7b50bcca797f10544343f38c644477f54ac2e2. Workflow post-merge: Workflow and Test Validation PASS (50676739022); CodeQL Advanced pozostaje IN_PROGRESS (50676739016), bez wyniku końcowego.
- Zmiana dotyczy bezpieczeństwa CI/infrastruktury, nie jest publikacją APK ani potwierdzeniem pełnej stabilności aplikacji.

### Ocena postępu
- Nie zmieniono ocen żadnej z dziewięciu kategorii. Rejestr pozostaje niezweryfikowany do pełnego audytu obu repozytoriów.
- Historyczna baza 72% z 2026-12-18 nie jest bieżącą oceną.



## Rejestr zgłoszeń i kontrola kompletności, aktualizacja 2026-12-21

Ta sekcja rozszerza istniejący rejestr kanoniczny. Nie tworzy nowej listy zastępującej wcześniejsze wymagania. Wymagania z rozmów, issue, PR, zrzutów ekranu i wcześniejszych checkpointów pozostają częścią zakresu, dopóki użytkownik ich jawnie nie wycofa lub nie zastąpi.

### Punkt kontrolny GitHub

Stan odczytany bezpośrednio z GitHub 2026-12-21:
- GrafikPracyApp main: `ce0979680240f40fb608808336779a7c811c5f83`, commit z walidacją nakładania jawnie skonfigurowanych geofence.
- 3GF main: `89fb95014f1ca19a0c1a4e4fce86c4d1c8738c4b`, commit przygotowujący wydanie v1.4.14.
- GrafikPracyApp #160 i #163 pozostają otwarte. #157, #154, #170, #112, #117, #119, #120, #101, #100 i #88 również widnieją jako otwarte.
- 3GF #105, #122, #123, #118, #131, #99, #98 i #71 widnieją jako otwarte.
- Lista otwartych issue zawiera również starsze pozycje. Nie wolno automatycznie uznawać ich za aktualne braki ani zamykać ich bez sprawdzenia kodu, PR, zależności i historii. Mogą być duplikatami, zadaniami historycznymi albo częściowo rozwiązanymi.
- Aktualny rejestr jest dokumentacją zakresu i stanu, nie raportem pełnego audytu kodu.

### Statusy wymagań zgłoszonych przez użytkownika

| ID | Obszar | Wymaganie / kryterium | Status na 2026-12-21 | Źródło / dowód |
|---|---|---|---|---|
| EK-001 | Grafik Pracy UX | Pełny audyt Android i WWW, inwentaryzacja ekranów, spójny UI, responsywność, dostępność, stany błędów/offline/loading | W trakcie planowania / niezweryfikowane wdrożenie | [Grafik #160](https://github.com/gry17051997-commits/GrafikPracyApp/issues/160), [#163](https://github.com/gry17051997-commits/GrafikPracyApp/issues/163) |
| EK-002 | 3GF UX | Pełny audyt ekranów Android, GPS, mapy, diagnostyka, konfiguracja, uprawnienia, brak regresji działania w tle | W trakcie planowania / niezweryfikowane wdrożenie | [3GF #105](https://github.com/gry17051997-commits/3gf/issues/105), [#122](https://github.com/gry17051997-commits/3gf/issues/122), [#123](https://github.com/gry17051997-commits/3gf/issues/123) |
| EK-003 | Widget „Teraz” | Pokazuje bieżącą zmianę, pracownika, magazyn, godziny i czas do końca; odświeża się po zmianie grafiku | Niezweryfikowane; pliki widgetów są znane, ale nie potwierdzono pełnego działania | `widgets.js`, `widget-task-handler.js` w GrafikPracy_Final; wymagany audyt rejestracji, aktualizacji i restartu |
| EK-004 | Widget „Auto / GPS” | Status GPS, przypisany pojazd i aktualność lokalizacji; poprawne stany braku sieci i uprawnień | Niezweryfikowane | Jak wyżej; wymagana weryfikacja na Androidzie |
| EK-005 | Widget „Ostatni raport” | Ostatni raport, magazyn, czas i status; poprawne odświeżanie | Niezweryfikowane | Jak wyżej; wymagana weryfikacja na Androidzie |
| EK-006 | Użytkownicy | Administrator może trwale usunąć użytkownika, jeśli brak zależności; przy zależnościach bezpieczna archiwizacja i czytelna blokada; potwierdzenie operacji | Niezweryfikowane; istnieją komponenty administracyjne, lecz nie potwierdzono semantyki trwałego usunięcia | [Grafik #160](https://github.com/gry17051997-commits/GrafikPracyApp/issues/160), `AdminUsersPanel.js`, `AdminUserService.js` |
| EK-007 | Grafik UI | Przenieść ustawienia grafiku do rozwijanego panelu w zakładce Grafik i usunąć duplikaty z Ustawień | Otwarte / niezweryfikowane | [Grafik #160](https://github.com/gry17051997-commits/GrafikPracyApp/issues/160) |
| EK-008 | Usunięcie elementów UI | Usunąć akcje backupu JSON i udostępniania backupu, kafelki Ostatnie raporty WhatsApp i Centrum sterowania | Otwarte / niezweryfikowane | [Grafik #160](https://github.com/gry17051997-commits/GrafikPracyApp/issues/160) |
| EK-009 | Usunięcie elementów UI | Usunąć z widoku sekcje Zarządzanie długiem (Ledger) i Raporty godzinowe, bez kasowania danych i logiki używanej przez rozliczenia/audyt | Otwarte / niezweryfikowane | Doprecyzowanie zrzutów w [Grafik #160](https://github.com/gry17051997-commits/GrafikPracyApp/issues/160) |
| EK-010 | Pracownicy i dane historyczne | Nie scalać ani nie usuwać duplikatów pracowników bez potwierdzenia tożsamości; chronić grafiki, rozliczenia, ledger i raporty | Niezweryfikowane | [Grafik #160](https://github.com/gry17051997-commits/GrafikPracyApp/issues/160) |
| EK-011 | Magazyny / geofence | Admin CRUD magazynów, wyszukiwanie lokalizacji po adresie, propozycja obrysu, ręczna edycja granicy, overlap validation, zachowanie historii | Częściowe zmiany geofence w main; pełny panel zarządzania niezweryfikowany | Grafik main `ce0979680240f40fb608808336779a7c811c5f83`; dalsza weryfikacja obu repo |
| EK-012 | GPS i segmentacja | Trasa zaczyna się przy magazynie, kończy po przyjeździe do magazynu i postoju min. 10 min; postój nie wlicza się do czasu jazdy; parkowanie poza magazynem nie kończy trasy | Częściowo wdrażane; pełne kryteria niezweryfikowane | Issue GPS i historia tras w obu repo; testy przypadków brzegowych wymagane |
| EK-013 | GPS offline | Kolejka trwała, retry bez duplikatów, ACK, odporność na restart/brak sieci i długą zmianę; poniżej 5 km/h postój | Częściowe zmiany w obu repo; pełna regresja niezweryfikowana | Testy jednostkowe/integracyjne i urządzeniowe wymagane |
| EK-014 | Historia tras | Minimum 30 dni w Grafik Pracy, grupowanie dzienne/miesięczne, wykresy, filtry kierowca/pojazd/okres/zmiana, szczegóły mapy, czytelne drogi i miejscowości | Częściowo wdrożone, część zgłoszeń nadal otwarta | [Grafik #88](https://github.com/gry17051997-commits/GrafikPracyApp/issues/88), [#100](https://github.com/gry17051997-commits/GrafikPracyApp/issues/100), [#157](https://github.com/gry17051997-commits/GrafikPracyApp/issues/157) |
| EK-015 | Publiczne grafiki | Trzy oddzielne linki WWW, po jednym dla każdego pracownika, bez tokenów; tylko własny widok tygodnia, bez edycji i dostępu do danych innych osób | Niezweryfikowane | Wymagane sprawdzenie uprawnień, izolacji danych i zachowania linków |
| EK-016 | Aktualizacje APK 3GF | Wydanie v1.4.15 po v1.4.14, z walidacją wersji, podpisu, package ID, zachowaniem danych i sesji | Oczekujące na wykonanie i potwierdzenie wydania | 3GF main `89fb95014f1ca19a0c1a4e4fce86c4d1c8738c4b`; [3GF #99](https://github.com/gry17051997-commits/3gf/issues/99), [#98](https://github.com/gry17051997-commits/3gf/issues/98) |
| EK-017 | Grafik dodatkowy KAMAG | Prywatny, opcjonalny grafik; wpisy widoczne wyłącznie właścicielowi; blokada kolizji z głównym grafikiem; bez GPS; oddzielne rozliczenie i indywidualna stawka | Zatwierdzone rozszerzenie, zaplanowane | Wymaganie zatwierdzone w rozmowach; nie traktować jako bieżącej usterki |
| EK-018 | Eksport i raporty | Eksport JPG/PDF, raporty i podsumowania, udostępnianie zgodnie z uprawnieniami | Wymaga audytu regresji; nie zakładać braku ani ukończenia | Powiązane historyczne zgłoszenia i aktualny kod |
| EK-019 | Rozliczenia | 10 h = 300 PLN, 12 h = 360 PLN, nadgodziny 30 PLN; korekty audytowalne; zmiana grafiku nie zmienia zatwierdzonych rozliczeń | Wymaga audytu regresji | Wymagania bazowe projektu |
| EK-020 | Bezpieczeństwo i API | Wersjonowany kontrakt API, role i izolacja danych, CORS allowlist, rate limits, atomowy bootstrap admina, bezpieczne usuwanie kont | Otwarte / częściowo niezweryfikowane | [Grafik #112](https://github.com/gry17051997-commits/GrafikPracyApp/issues/112), [#119](https://github.com/gry17051997-commits/GrafikPracyApp/issues/119), [#120](https://github.com/gry17051997-commits/GrafikPracyApp/issues/120) |
| EK-021 | Architektura | Rozdzielanie aktywnych monolitów na moduły bez zmiany zachowania i bez utraty istniejących funkcji | W trakcie / niezweryfikowane | [Grafik #117](https://github.com/gry17051997-commits/GrafikPracyApp/issues/117), [3GF #71](https://github.com/gry17051997-commits/3gf/issues/71) |
| EK-022 | Hosting i wdrożenia | Oddzielne publikacje WWW, poprawny centralny backend, health checks, bezpłatna infrastruktura i rollback | Niezweryfikowane | [Grafik #101](https://github.com/gry17051997-commits/GrafikPracyApp/issues/101), [3GF #67](https://github.com/gry17051997-commits/3gf/issues/67) |

### Zasady rozstrzygania statusów i priorytetów

1. Każdy element ma osobny status dla GrafikPracyApp i 3GF, jeśli dotyczy obu aplikacji. Nie wolno przenosić statusu z jednego repo do drugiego.
2. Status „w kodzie” wymaga wskazania konkretnego pliku i commitu w aktualnym `main`.
3. Status „przetestowane automatycznie” wymaga wskazania testu, wyniku i run CI.
4. Status „zweryfikowane fizycznie” wymaga informacji o rzeczywistym sprawdzeniu na urządzeniu. Użytkownik potwierdził 2026-12-21 działanie checklisty obu aplikacji na swoim urządzeniu. To pozytywny test jednego urządzenia, nie test wszystkich modeli ani długoterminowej stabilności.
5. Status „opublikowane” wymaga linku do wydania i potwierdzenia poprawnej wersji/podpisu. Wydanie 3GF v1.4.14 jest ostatnim potwierdzonym punktem odniesienia; v1.4.15 pozostaje oczekiwanym kolejnym wydaniem.
6. Nie usuwać z backlogu dawnych issue tylko dlatego, że są stare lub oznaczone jako otwarte. Najpierw porównać zakres z aktualnym kodem i innymi zgłoszeniami.
7. Brak płatnych usług, sekretów w logach, osłabiania testów, usuwania danych historycznych i nadpisywania ręcznych korekt.
8. Wymagania z T00–T21 są indeksem roboczym i nie ograniczają pełnego zakresu tego rejestru.

### Kolejność realizacji

- **P0: integralność danych i bezpieczeństwo**: usuwanie użytkowników, synchronizacja, kontrakt API, role/uprawnienia, kolejka GPS i segmentacja tras, zachowanie danych przy aktualizacji.
- **P1: zgłoszone funkcje i UX**: widgety Androida, komplet poprawek UI z #160, audyt UI 3GF z #105, zarządzanie magazynami/geofence, historia tras/mapy, publiczne linki grafików, updater.
- **P2: zatwierdzone rozszerzenia i optymalizacja**: KAMAG, dalsza diagnostyka, optymalizacja baterii/GPS, porządkowanie architektury i raportowanie.

### Najbliższe zadania wykonawcze

1. Przeprowadzić inwentaryzację wszystkich ekranów i przepływów, nie tylko ekranu głównego, dla obu aplikacji.
2. Sprawdzić w kodzie i testach semantykę usuwania użytkownika oraz wszystkie zależności historyczne.
3. Zbadać trzy widgety od rejestracji Android po odświeżanie, restart, kliknięcia i stany offline.
4. Zweryfikować dokładnie wszystkie elementy UI do usunięcia/przeniesienia według #160, bez kasowania danych biznesowych.
5. Zrobić macierz GPS i tras z przypadkami pozytywnymi, negatywnymi i granicznymi dla obu aplikacji.
6. Zestawić każde otwarte issue z commitami main i PR, oznaczając duplikaty, zakres częściowy i rzeczywiste braki.
7. Dopiero po audycie wykonać zmiany na branchach roboczych, testy, walidację, a następnie publikację.

### Historia zmian

| Data | Zmiana | Dowód |
|---|---|---|
| 2026-12-21 | Rozszerzono istniejący rejestr o identyfikatory EK-001–EK-022, statusy zgłoszeń użytkownika, aktualne punkty kontrolne GitHub i kolejność prac. Nie zmieniono ocen dziewięciu kategorii ani wspólnego procentu. | Aktualny odczyt main i list otwartych issue obu repozytoriów; commit tego pliku. |


## Wyniki inspekcji kodu i nowe zadania wykonawcze, 2026-12-21

### EK-006: trwałe usuwanie użytkowników

- Potwierdzony brak: [GrafikPracyApp #181](https://github.com/gry17051997-commits/GrafikPracyApp/issues/181).
- `AdminUserService.js`: `deleteUserAccountWithoutFunctions` deleguje do `disableUserWithoutFunctions`, czyli PATCH `disabled:true`.
- `AdminUsersPanel.js`: interfejs pokazuje komunikat „zostanie dezaktywowane” i akcję „DEZAKTYWUJ”.
- `backend/server.js`: DELETE `/api/users/:uid` wykonuje `disableUserWithAdminGuard`, który tylko aktualizuje `disabled=true`. Nazwa metody HTTP nie odpowiada semantyce trwałego usunięcia.
- `backend/server.test.js`: obecne testy obejmują guard administratora/dezaktywację, ale nie trwałe usunięcie ani zachowanie wszystkich zależności historycznych.
- Status: **potwierdzony brak funkcji**, zadanie otwarte. Issue #160 pozostaje nadrzędnym zgłoszeniem UX; #181 wydziela bezpieczną implementację backend/UI.

### EK-003–EK-005: trzy widgety Android

- Potwierdzony brak pełnej integracji: [GrafikPracyApp #182](https://github.com/gry17051997-commits/GrafikPracyApp/issues/182).
- Istnieją komponenty `GrafikTerazWidget`, `GrafikAutoWidget`, `GrafikRaportWidget` w `GrafikPracy_Final/widgets.js` oraz `buildWidgetData` i `widgetTaskHandler` w `GrafikPracy_Final/widget-task-handler.js`.
- `react-native-android-widget` nie występuje w `GrafikPracy_Final/package.json` ani w `package-lock.json`.
- Aktywne pliki `index.js`, `App.js` i `AppRuntime.js` nie zawierają rejestracji widgetów ani task handlera.
- Status: **komponenty i logika przygotowania danych istnieją, integracja Android nie jest potwierdzona i na podstawie bieżącego entrypointu nie jest podłączona**. Nie oznaczać widgetów jako wdrożonych. #182 określa wymagane prace i testy.

### Rejestr nowych issue

| Issue | Zakres | Status |
|---|---|---|
| [Grafik #181](https://github.com/gry17051997-commits/GrafikPracyApp/issues/181) | Bezpieczne trwałe usuwanie kont z ochroną danych historycznych | Otwarte, potwierdzony brak |
| [Grafik #182](https://github.com/gry17051997-commits/GrafikPracyApp/issues/182) | Integracja, rejestracja i testy trzech widgetów Android | Otwarte, integracja niepodłączona |

Nie wykonano jeszcze zmian funkcjonalnych w aplikacji ani publikacji APK w ramach tej inspekcji. Oceny dziewięciu kategorii i wspólny procent pozostają bez zmian.


## Harmonogram realizacji etapami, zatwierdzony 2026-12-21

### Zasada prowadzenia prac

Realizować małe, logicznie powiązane pakiety zmian. Każdy etap ma własny zakres, kryteria akceptacji, testy i wydanie. Nie rozpoczynać ciężkiego etapu, jeśli poprzedni nie jest zamknięty lub jawnie odłożony. Nie publikować mieszaniny niedokończonych funkcji. Po każdym etapie:
1. sprawdzić różnice i zależności;
2. uruchomić testy jednostkowe, integracyjne i wymagane kontrole CI;
3. wykonać build WWW/APK, jeśli etap dotyka danego klienta;
4. sprawdzić kompatybilność aktualizacji, zachowanie danych i podpis APK;
5. opublikować gotowe zmiany i zapisać link do wydania;
6. zaktualizować statusy w rejestrze, bez podnoszenia procentu za samą analizę.

### Kolejność etapów

| Etap | Zakres | Repozytorium | Charakter | Warunek zamknięcia |
|---|---|---|---|---|
| **E1** | Porządki UI Grafik Pracy: usunięcie wskazanych sekcji „Ostatnie raporty WhatsApp”, „Zarządzanie długiem (Ledger)” i „Raporty godzinowe” oraz akcji „Kopia zapasowa JSON” i „Udostępnij backup”. Usunięcie wskazanego kafelka „Centrum sterowania” dopiero po potwierdzeniu właściwego elementu w widoku głównym. Nie kasować danych ani logiki biznesowej. | GrafikPracyApp | Mały, spójny pakiet UI | Wskazane elementy znikają z właściwych widoków, dane i rozliczenia pozostają nienaruszone; testy WWW/Android i opublikowane wydanie. |
| **E2** | Przeniesienie ustawień grafiku do rozwijanego panelu w zakładce Grafik i usunięcie duplikatów z Ustawień. Zachować magazyn, godziny zmian, warunki generatora, automatyczne generowanie, obsługę 24 h i propozycje zmian. | GrafikPracyApp | Mały/średni UI | Wszystkie ustawienia działają w nowym miejscu, generator nie nadpisuje ręcznych korekt, testy WWW/Android i publikacja. |
| **E3** | Małe poprawki ergonomii i spójności UI w Grafik Pracy, które nie zmieniają logiki grafiku: odstępy, etykiety, układ formularzy, czytelność stanów pustych/błędów, poprawki responsywności. | GrafikPracyApp | Mały/średni UI | Lista zmian z wcześniejszych zgłoszeń i zrzutów, testy ekranów oraz publikacja. |
| **E4** | Drobne poprawki UI 3GF: czytelność komunikatów, spójność przycisków i formularzy, układ małych ekranów, stany ładowania/błędów. Bez ruszania algorytmów GPS i architektury. | 3GF | Mały/średni UI | Testy podstawowych przepływów kierowcy, logowania/PIN i GPS bez regresji; opublikowane wydanie. |
| **E5** | Widgety Android Grafik Pracy: doprowadzenie trzech istniejących komponentów do rzeczywistej integracji, rejestracji, odświeżania i obsługi restartu/offline. | GrafikPracyApp | Średni, odrębny pakiet | Wszystkie trzy widgety widoczne w selektorze Android, poprawne dane, kliknięcia i aktualizacja; build oraz publikacja APK. |
| **E6** | Zarządzanie magazynami: CRUD, wyszukiwanie lokalizacji po adresie, propozycja geofence, ręczna edycja granicy i bezpieczna walidacja nakładania. | Obie aplikacje, w kolejności zależności | Średni/duży | Testy uprawnień, granic, nakładania, migracji i historii; publikacja obu klientów zależnie od zmian. |
| **E7** | Historia tras i mapy: filtry, szczegóły przejazdu, mapa, grupowanie, zakres archiwum, prezentacja miejscowości/ulic i regresja segmentacji. | Obie aplikacje | Duży | Testy algorytmów i danych, scenariusze GPS offline, WWW/Android oraz publikacja. |
| **E8** | Administracja użytkownikami: bezpieczne trwałe usuwanie tylko bez chronionych zależności, w przeciwnym razie archiwizacja/dezaktywacja z czytelną blokadą. | GrafikPracyApp / centralne API | Duży i wrażliwy na dane | Testy FK, transakcji, ostatniego administratora, historii i uprawnień; bez utraty danych; publikacja. |
| **E9** | Synchronizacja, kontrakt API, separacja danych, bezpieczeństwo kont i infrastruktura wdrożeniowa. | Obie aplikacje | Bardzo duży | Testy kontraktowe/integracyjne, migracje, bezpieczeństwo, rollback i niezależne wdrożenia. |
| **E10** | Refaktoryzacja największych modułów runtime, GPS i usług lokalizacji bez zmiany zachowania. | Obie aplikacje | Najcięższy, na końcu | Mapy zależności, testy regresji, etapowe wycinanie modułów, porównanie zachowania i publikacje po podetapach. |

### Reguły kolejności i zależności

- E1 jest pierwszym etapem wykonawczym i obejmuje wyłącznie usuwanie wskazanych elementów UI. Nie łączyć go z przenoszeniem ustawień, usuwaniem kont, przebudową GPS ani refaktoryzacją runtime.
- E2 i E3 są osobnymi wydaniami, aby łatwo ustalić źródło regresji.
- E4 dotyczy 3GF, a E5 widgetów Android. Każdy etap ma osobne testy i wydanie.
- E6 i E7 dotyczą kolejno geofence/magazynów i historii tras, wymagają ostrożności z danymi GPS.
- E8 trwałe usuwanie kont wymaga najpierw analizy relacji i retencji, więc nie należy go mieszać z drobnymi poprawkami.
- E9 i E10 są ostatnie ze względu na szeroki wpływ na cały ekosystem.
- Jeśli etap ujawni blokadę, opublikować wyłącznie bezpieczne, kompletne części tylko wtedy, gdy są niezależne i nie wprowadzają połowicznej funkcji. W przeciwnym razie wstrzymać wydanie i naprawić blokadę.
- Wymagania użytkownika i starsze issue pozostają w pełnym backlogu. Podział na etapy zmienia kolejność, nie usuwa zakresu.
- Nie wykonywać płatnych integracji. Nie usuwać danych historycznych. Nie nadpisywać ręcznych zmian grafiku.

### Bieżący etap

**E1: usunięcie wskazanych elementów UI Grafik Pracy.**
Zakres roboczy obejmuje wyłącznie wskazane sekcje i akcje. Przed zmianą trzeba potwierdzić właściwy element „Centrum sterowania”, ponieważ aktualny kod pokazuje tę nazwę w nagłówku widoku Ustawienia, a nie potwierdza osobnego kafelka na ekranie głównym. Po zmianie sprawdzić, czy ukrycie sekcji nie odcina wymaganych operacji backendowych ani danych rozliczeniowych.


### Doprecyzowanie etapów po przeglądzie kodu, 2026-12-21

E1 został celowo zawężony do prostych usunięć UI. Przeniesienie ustawień grafiku jest teraz osobnym E2, a nie częścią pierwszego wydania. Nie należy usuwać nagłówka widoku Ustawienia tylko dlatego, że zawiera tekst „Centrum sterowania”: w aktualnym `AppRuntime.js` znalezione wystąpienie znajduje się w `settingsHero`. Trzeba porównać je ze zrzutem użytkownika i usunąć dokładnie wskazany kafelek/element, nie cały ekran Ustawienia.

