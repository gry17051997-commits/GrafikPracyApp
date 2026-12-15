# Mapa architektury ekosystemu
Stan zweryfikowany: 2026-12-15

## Komponenty i odpowiedzialność

| Obszar | Właściciel | Rola |
|---|---|---|
| Grafik Pracy Android/Web | GrafikPracyApp | Grafik, rozliczenia, administracja, dashboard floty |
| 3GF Android | 3gf | Nadajnik GPS, tracking foreground/background, kolejka offline, historia GPS UI |
| Central API | GrafikPracyApp/backend | Autoryzacja, dane grafiku, GPS ingest, historia, przypisania kierowców |
| PostgreSQL | centralny backend Render | Trwałe dane użytkowników, pojazdów, sesji, punktów GPS i dokumentów |
| Firebase Hosting | oba workflowy, obecnie konflikt | Hosting WWW, wymaga osobnych site ID |
| EAS | oba app.json, obecnie wspólny projectId | Build/OTA, wymaga decyzji o rozdzieleniu |

## Główne przepływy

### Grafik i ustawienia
Grafik Pracy AppRuntime -> apiClient -> centralny API `/api/store` -> PostgreSQL `documents`.
Dokumenty `schedules`, `settings`, `warehouseZones` są przechowywane jako dokumenty w centralnej tabeli.

### GPS
3GF LocationService -> lokalna kolejka offline -> POST `/api/gps` z device token -> central API -> `gps_history` i `gps_current`.
Centralny backend przypisuje kierowcę i zmianę podczas ingestu.
3GF TripHistoryPanel -> GET `/api/gps/:vehicleId/trips` -> trasy i zdarzenia magazynowe.
Szczegóły -> GET `/api/gps/:vehicleId/trips/:tripId` -> punkty i map matching.

## Właściciel plików
- `GrafikPracy_Final/AppRuntime.js`: integracja aplikacji, nawigacja, ekran grafiku i konfiguracja.
- `GrafikPracy_Final/LocationService.js` w 3GF: tracking lokalny, kolejka i upload.
- `GrafikPracy_Final/TripHistoryPanel.js` w 3GF: prezentacja historii i zdarzeń.
- `backend/server.js` w GrafikPracyApp: centralne endpointy.
- `backend/gpsDriverAssignment.js` w GrafikPracyApp: przypisanie kierowcy.
- `backend/tripHistory.js` w GrafikPracyApp: segmentacja tras i statystyki.
- `GrafikPracy_Final/warehouseLocations.js`: geometria domyślna i interpretacja geostref.

## Znane rozbieżności / ryzyka
1. Centralny API musi korzystać z aktualnego `warehouseGeo` dokumentu przy segmentacji tras. PR #107.
2. Handover kierowcy musi być potwierdzony na SP3, nie tylko przez zmianę czasu. PR #108.
3. 3GF ma lokalną kopię backendu i `render.yaml`, ale nie jest to backend używany przez aktywnego klienta. Potwierdzić stan Render przed wyłączeniem.
4. Firebase Hosting obu repozytoriów nie ma jawnego rozdzielenia site ID.
5. EAS projectId jest wspólny.
6. AppRuntime i backend/server pozostają dużymi modułami do refaktoryzacji etapowej.

## Zasada zmian
Zmiany kontraktu i logiki GPS wprowadzać po stronie centralnego API, a testy klienta w 3GF utrzymywać jako kontraktowe. Nie kopiować całych modułów między repozytoriami.
