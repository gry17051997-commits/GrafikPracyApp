# Grafik Pracy 1.81 / 84

Aktualizacja z oficjalnej wersji 1.80/83.

- Raporty WhatsApp: uporządkowano odczyt automatyczny. Przy wolnym połączeniu wykonywana jest co najwyżej jedna niezakończona operacja odczytu na jedną aktywną subskrypcję. Pierwszy odczyt pozostaje natychmiastowy, a cykl odświeżania nadal wynosi 4 sekundy; zajęte cykle nie uruchamiają dodatkowych odczytów.
- Spóźniona odpowiedź lub błąd zakończonej subskrypcji albo nieaktualnej sesji nie zastępuje bieżących raportów. Potwierdzona pusta lista pozostaje odróżniona od błędu odczytu; zachowano dotychczasowe sortowanie i lokalną ciągłość raportów.
- Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy. Nie zmieniono logowania, uprawnień, pozostałych odczytów i zapisów. Brak pomiaru oszczędności w produkcji; zmiana nie anuluje operacji po stronie serwera.
