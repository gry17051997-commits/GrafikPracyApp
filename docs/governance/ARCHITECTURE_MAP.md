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
