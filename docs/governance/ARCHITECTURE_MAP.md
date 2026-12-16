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


## Mapa zależności AppRuntime, 16.12.2026

Audyt statyczny aktywnego `GrafikPracy_Final/AppRuntime.js` po PR #141. Zakresy linii są orientacyjne i należy je odświeżać po każdej ekstrakcji.

### Warstwy i odpowiedzialności

| Obszar | Zakres orientacyjny | Zależności i odpowiedzialność | Ryzyko przy ekstrakcji |
|---|---:|---|---|
| Entry, konfiguracja i aktualizacje | 1-190 | React Native, Expo, AsyncStorage, GitHub Releases, AppState, `appUpdate.js` | Niskie dla czystych helperów; średnie dla cyklu życia i powiadomień |
| Stan grafiku i użytkowników | 190-445 | `useState`, `useMemo`, `useRef`, pracownicy, tydzień, zmiany, kolory, szablony | Wysokie: wspólny stan ekranów i uprawnienia |
| Hydratacja lokalna i migracja | 445-620 | AsyncStorage, klucze `KEY`/`LEGACY_KEY`, ustawienia, raporty | Wysokie: kompatybilność backupów i danych istniejących instalacji |
| Mapowanie tygodnia i synchronizacja grafiku | 621-1040 | `apiClient`, Firestore-like adapter, snapshoty, `apiPatchSchedule`, dirty maps, retry timers | Krytyczne: konflikty, utrata ręcznych zmian, wyścigi i idempotencja |
| Raporty kierowcy i lokalizacja | 1045-1240 | parser czasu, WhatsApp deep links, `LocationService`, `expo-location`, magazyny | Wysokie: stan raportu, uprawnienia i GPS |
| Powiadomienia raportów i podsumowań | 1240-1555 | Expo Notifications, AsyncStorage, harmonogram zmian, timery i listeners | Wysokie: duplikaty, cykl życia i strefy czasowe |
| Logowanie i sesja | 1555-1615 | centralne API, token/session state, role i read-only | Krytyczne: bezpieczeństwo i dostęp administratora |
| Edycja grafiku i generator | 1615-1985 | `scheduleEngine.js`, `scheduleHelpers.js`, warunki, rotacja, walidacja, ręczne zmiany | Krytyczne: nie nadpisywać zmian manualnych ani zablokowanych |
| Recovery Ledger i nieobecności | 1985-2058 | `recoveryLedger.js`, salda, korekty, absencje i potwierdzenia | Krytyczne: rozliczenia i niezmienność ledger operations |
| Zamiany i propozycje zmian | 2058-2218 | API proposals, kontrola expected values, synchronizacja zmian | Wysokie: atomowość i konflikt ze zdalną zmianą |
| Podsumowania, backup i eksport | 2220-2588 | `useMemo`, backup JSON, AsyncStorage, Expo Sharing/Print/FileSystem/ViewShot | Wysokie: format backupu i zgodność rozliczeń |
| Widoki grafiku i podsumowania | 2590-3080 | komponenty renderujące, filtry pracownika, publiczne linki, dashboard | Średnie/wysokie: zależności od propsów i stanu nadrzędnego |
| Ustawienia, lokalizatory i modale | 3080-4030 | ustawienia, GPS assignments, warunki, edytory, eksport, Recovery Ledger | Wysokie: wiele dialogów współdzieli ten sam stan |
| Style | 4030-koniec | `StyleSheet.create` i stałe UI | Niskie, jeśli przenoszone bez zmian |

### Graf kluczowych zależności

- `AppRuntime` jest właścicielem stanu sesji, uprawnień, tygodnia, pracowników i widoków. Komponenty ekranów nie są jeszcze niezależnymi modułami domenowymi.
- `scheduleEngine.js` dostarcza reguły przydziałów i walidacji; `scheduleHelpers.js` dostarcza czyste operacje tworzenia/kopiowania tygodnia i formatowania kolorów.
- `scheduleDates.js` dostarcza daty lokalne i `timestampMillis`; nie zmieniać semantyki strefy Europe/Warsaw bez osobnych testów DST.
- Warstwa sync używa map tygodniowych, dirty shift keys, dirty config flags, `weeksRef`, timerów retry i lokalnej kolejki zapisów. Te elementy muszą pozostać spójne jako jedna granica ekstrakcji.
- `LocationService` odpowiada za lifecycle śledzenia i diagnostykę. `warehouseLocations` dostarcza odnośniki/geometrię magazynów.
- `recoveryLedger.js` normalizuje dane, ale operacje księgowania i ich wywołania nadal są w runtime.
- Eksport korzysta bezpośrednio z refów widoków oraz API Expo. Nie przenosić eksportu bez jawnego przekazania refów i sprawdzenia Android/Web.

### Bezpieczna kolejność dalszej ekstrakcji

1. Dodać testy charakterystyki dla raportów, eksportu i backup/restore.
2. Wydzielić czyste parsery/formatery raportów bez AsyncStorage i React.
3. Wydzielić buildery danych podsumowań i stawek, pozostawiając właściciela stanu w AppRuntime.
4. Wydzielić adapter eksportu dopiero po testach formatu plików i przekazaniu refów.
5. Następnie zaplanować osobny projekt dla persistence/sync. Nie wyciągać sync razem z UI ani nie zmieniać protokołu zapisu.
6. Generator, Recovery Ledger, GPS i sesja wymagają osobnych PR oraz testów kontraktowych.

### Ostatnie zweryfikowane ekstrakcje

- PR #137: `scheduleDates.js`, `scheduleHelpers.js`, `appUpdate.js` i testy.
- PR #141: `timestampMillis` do `scheduleDates.js` wraz z testami liczb, ISO, Timestamp i błędnych wartości. Scalony do main commit `8df4dab27505990a3205d34d164ceedbead402b9`.
- Oba etapy nie zmieniły wersji aplikacji ani nie opublikowały APK/WWW.
