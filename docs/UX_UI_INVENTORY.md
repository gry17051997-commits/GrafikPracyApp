# Grafik Pracy | Inwentarz widoków E3

Przegląd kodu na podstawie e9b386e i zmian w PR #187. Ścieżki względem GrafikPracy_Final/. Zakres #160 i #163. Poniżej stany do kontroli, bez deklaracji testu urządzenia.

| Wejście i plik | Przepływ i stany do sprawdzenia | Etap |
| --- | --- | --- |
| App.js → PublicScheduleView.js | Publiczny wybór P/M/L, zmiana tygodnia, brak danych, błąd sieci i powrót. Osobne wejście poza AppRuntime. | E3, E10 |
| App.js → AppRuntime.js | CrashBoundary, logowanie, rejestracja i gość. Klawiatura, zapamiętanie sesji, oczekiwanie, błędne dane i ponowienie. | E3 |
| AppRuntime.js → Teraz → NowDashboard.js | Bieżąca zmiana i pojazd, brak obsady lub pozycji. Dashboard.js nie jest celem tej zakładki. | E3, E7 |
| AppRuntime.js → Grafik → schedule | Tabela, lista i karty, wybór tygodnia, ustawienia grafiku, edycja zmian i generator. Sprawdzić anulowanie, zapis, konflikt wersji i eksport. Zachować istniejące zwijanie parametrów i ukryte akcje GP1. | E3, E9 |
| AppRuntime.js → Mój tydzień | Filtr administratora, własne rozliczenie pracownika, karty sum i kalendarz, tydzień bez zmian. Zachować obliczenia oraz mechanizmy raportów i korekt mimo ukrytych skrótów. | E3 |
| Auto → LiveLocationDashboard.js → TripHistoryPanel.js | Lokalizacja, brak GPS, historia po identyfikatorze pojazdu, szczegóły i powrót. Sprawdzić pustą listę i błąd mapy. | E7 |
| Ustawienia → AppRuntime.js | settings lub locatorSettings. Lokalizator bez Grafiku i rozliczeń. Sprawdzić komunikaty zapisu lokalnego i synchronizacji. | E3, E9 |
| Ustawienia administratora → AdminUsersPanel.js → AdminFleetPanel.js | Konta i flota, odmowa dostępu, błąd i powrót. Oddzielić dezaktywację od przyszłego usuwania. | E8, E10 |

## Kontrola przed wydaniem

- Android przy szerokości 320 i 360 dp z otwartą klawiaturą. Przewinąć do ostatniej akcji logowania, zamknąć klawiaturę, sprawdzić dolny pasek przy nawigacji systemowej.
- WWW przy 320 i 375 px. Sprawdzić etykiety, długie nazwiska, zawijanie filtrów, brak zasłoniętych akcji i powrót z dialogu.
- Przełączyć Wszyscy → osoba → Wszyscy, porównać sumy, sprawdzić komunikaty przy błędzie i po odzyskaniu połączenia. Nie zmieniać danych produkcyjnych.
- Test źródłowy tests/ui-removal-stage1.test.js chroni warunki i akcje. Kontrola renderowania pozostaje otwarta. Ujednolicenie wspólnych komponentów należy do E10.
