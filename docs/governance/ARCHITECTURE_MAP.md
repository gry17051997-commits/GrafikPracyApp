# Mapa architektury ekosystemu

Stan zweryfikowany: 2026-12-16.

## Właściciele

| Obszar | Repozytorium | Odpowiedzialność |
|---|---|---|
| Grafik Pracy Android/Web | GrafikPracyApp | Grafik, rozliczenia, administracja, dashboard |
| Central API | GrafikPracyApp/backend | Autoryzacja, harmonogramy, GPS ingest, historia, przypisania |
| PostgreSQL | centralny backend Render | Użytkownicy, sesje, pojazdy, przypisania, punkty GPS i dokumenty |
| Nadajnik GPS | 3gf | Tracking foreground/background, kolejka offline, upload |
| Historia GPS UI | 3gf | Odczyt i prezentacja tras oraz zdarzeń magazynowych |

## Przepływ GPS

1. 3GF pobiera pozycję i zapisuje ją trwale w lokalnej kolejce.
2. Klient wysyła punkt do centralnego `POST /api/gps` z device token i stabilnym `pointId`.
3. Centralny API zapisuje punkt idempotentnie w `gps_history` i aktualizuje monotonicznie `gps_current`.
4. Centralny resolver przypisuje kierowcę na podstawie grafiku, poprzedniego punktu i warunku przekazania w SP3.
5. Historia tras korzysta z `warehouseGeo`, buduje trasy magazyn-magazyn i osobne zdarzenia postojów.

## Dane i reguły

- Dokumenty grafiku, ustawień i geometrii magazynów są przechowywane w centralnym store.
- Postój magazynowy wymaga co najmniej 10 minut.
- Postój w magazynie początkowym nie kończy trasy.
- Postój w magazynie docelowym jest osobnym zdarzeniem poza czasem trasy.
- Postoje poza magazynami nie kończą trasy.
- Trasy krótsze niż 500 m są pomijane.
- Handover kierowcy wymaga dwóch kolejnych punktów w SP3, w odstępie do 3 minut i dryfie do 12 m.

## Infrastruktura wymagająca dalszej weryfikacji

- Frankfurt jest aktywnym API origin.
- Dodatkowa usługa Render w Oregonie nie jest traktowana jako produkcyjna, dopóki nie zostanie rozwiązany i zweryfikowany problem DNS bazy.
- Firebase Hosting i wspólny EAS projectId wymagają odrębnej kontroli. Nie zmieniać identyfikatorów aplikacji Android.


## Moduły aplikacji Grafik Pracy

- `AppRuntime.js` nadal jest warstwą kompozycji głównych ekranów, ale czyste helpery zostały wydzielone:
  - `scheduleDates.js`: poniedziałek tygodnia, dodawanie dni i formatowanie dat.
  - `scheduleHelpers.js`: pusty tydzień, generator rotacji, kopiowanie zmian, czas zmian i kolory.
  - `appUpdate.js`: porównywanie wersji aplikacji.
  - `recoveryLedger.js`: normalizacja danych Recovery Ledger.
- Moduły są objęte testami uruchamianymi przez standardowe `npm test`.
- Następne ekstrakcje muszą zachować stan React, synchronizację, klucze AsyncStorage, ręczne zmiany i kontrakty API.

## Aktywny runtime 3GF

- Entry path: `index.js -> App.js -> TelematicsApp.js`.
- `TelematicsApp.js` odpowiada za sesję, tracking lifecycle i ekran live.
- `LocationService.js` korzysta z osobnych policy modules: `locationLifecyclePolicy.js`, `locationOptions.js`, `locationQueuePolicy.js`, `locationRecoveryPolicy.js` i `locationGeo.js`.
- `TripHistoryPanel.js` prezentuje trasy, postoje magazynowe i szczegóły. Obsługuje deep link przez `initialTripId` oraz filtry okresu, kierowcy i zmiany przez `tripHistoryFilters.js`.
- `backend/tripHistory.js` zwraca `shiftDate`/`shiftNumber` i metadane kierowcy postoju magazynowego, aby filtry historii nie musiały zmieniać algorytmu GPS.
- `AppRuntime.js` w 3GF nie jest aktywnym entry pointem; nie usuwać go bez przebudowy testów i workflow, które nadal go czytają.


## Dalsza ekstrakcja AppRuntime, 16.12.2026

- PR #141 przenosi czysty helper `timestampMillis` do `scheduleDates.js`, bez zmiany formatu danych ani zachowania sortowania raportów.
- Testy obejmują wartości liczbowe, daty ISO, obiekty Timestamp, sekundy Unix i niepoprawne wartości.
- PR #141 nie jest jeszcze scalony. Nie traktować nowego helpera jako elementu `main` przed zakończeniem walidacji.
