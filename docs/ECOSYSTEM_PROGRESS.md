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
- Po merge main SHA: fb7b50bcca797f10544343f38c644477f54ac2e2. Workflow post-merge Workflow and Test Validation i CodeQL Advanced zostały uruchomione i w chwili zapisu były QUEUED; wymagają późniejszego sprawdzenia.
- Zmiana dotyczy bezpieczeństwa CI/infrastruktury, nie jest publikacją APK ani potwierdzeniem pełnej stabilności aplikacji.

### Ocena postępu
- Nie zmieniono ocen żadnej z dziewięciu kategorii. Rejestr pozostaje niezweryfikowany do pełnego audytu obu repozytoriów.
- Historyczna baza 72% z 2026-12-18 nie jest bieżącą oceną.
