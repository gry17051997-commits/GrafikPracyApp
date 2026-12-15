# Rejestr decyzji architektonicznych: Grafik Pracy + 3GF
Aktualizacja: 2026-12-15

## ADR-001: Właściciel centralnego API
Status: przyjęta
GrafikPracyApp jest właścicielem centralnego API Express i PostgreSQL. 3GF jest klientem API oraz nadajnikiem GPS. Nie utrzymujemy dwóch niezależnych produkcyjnych źródeł historii GPS.

## ADR-002: Podział odpowiedzialności 3GF
Status: przyjęta
3GF odpowiada za foreground/background tracking, kolejkę offline, uprawnienia lokalizacyjne i prezentację GPS. Centralny backend odpowiada za przyjęcie punktów, przypisanie kierowcy, historię tras, statystyki i autoryzację.

## ADR-003: Jednoznaczne przekazanie kierowcy
Status: wymaga wdrożenia
Zmiana przypisanego kierowcy ma następować po spełnieniu warunku przekazania w SP3, a nie automatycznie tylko dlatego, że zegar przekroczył godzinę zmiany. Poprzedni kierowca pozostaje przypisany, dopóki pojazd nie przyjedzie do SP3 i nie spełni warunków postoju/przekazania. Szczegóły i testy w issue #106.

## ADR-004: Segmentacja tras magazynowych
Status: wymaga wdrożenia
Trasa zaczyna się na magazynie i kończy dopiero po przyjeździe do innego magazynu niż początkowy oraz postoju co najmniej 10 minut. Postój w magazynie początkowym nie kończy trasy, ale jest osobnym zdarzeniem i jego czas jest wyłączony z czasu trasy. Postój docelowy jest osobnym zdarzeniem i nie jest wliczany do czasu trasy. Trasy poniżej 500 m są pomijane. Szczegóły i testy w issue #105.

## ADR-005: Rozdzielenie Firebase Hosting
Status: blokada przed następnym deployem
Oba repozytoria nie mogą publikować do tego samego domyślnego site Firebase Hosting. Przed kolejnym deployem trzeba potwierdzić i ustawić osobne site ID/targety.

## ADR-006: Wydanie tylko z jednego zweryfikowanego SHA
Status: przyjęta
APK, eksport WWW, testy regresyjne i walidacja API muszą odnosić się do tego samego SHA. Zielony build z innego commita nie potwierdza gotowości wydania.

## ADR-007: Brak masowego usuwania gałęzi
Status: przyjęta
Nie usuwamy gałęzi na podstawie wieku, nazwy ani samego podobieństwa. Wymagane porównanie SHA, PR, workflow i odzyskanie wartościowych zmian. Duplikaty wskazane w audycie są kandydatami do późniejszego archiwum, nie do natychmiastowego kasowania.

## ADR-008: Bezpieczna refaktoryzacja
Status: przyjęta
Refaktoryzacja AppRuntime.js i modułów backendowych etapami, z testami regresyjnymi. Nie scalać starych gałęzi w całości.

Zwykłe postoje poza magazynami nie są osobnymi zdarzeniami historii i nie wpływają na segmentację trasy; ich łączny czas pozostaje w statystyce `stopSeconds`. Osobne zdarzenia historii tworzą wyłącznie postoje magazynowe spełniające próg 10 minut.
