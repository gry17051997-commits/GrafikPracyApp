# Grafik Pracy 1.86 / 89

Aktualizacja z oficjalnej wersji 1.85/88.

- Ślad bieżącej zmiany na mapie live WWW i Android uwzględnia domyślny system 8-godzinny: 06:00–14:00 i 14:00–22:00, jeśli tydzień ma jawnie wybrane 8 godzin, ale brak zapisanych własnych godzin. Wcześniej w tym przypadku stosowano godziny systemu 10-godzinnego.
- Ślad przełącza się na aktualną zmianę zgodnie z jej przedziałem, a gdy nie ma aktywnej zmiany, znika z mapy; poprzednie trasy pozostają w historii. Nie zmieniamy odczytu GPS, segmentacji tras, przypisania kierowcy, wyboru pojazdu ani filtrów.
- Zachowujemy systemy 10 i 12 godzin, zapisane własne godziny tygodnia, indywidualne godziny zmian, dotychczasowe ustawienia globalne oraz lokalne przedziały nocne. Testy syntetyczne obejmują granice tygodni i poprawne przejścia przez zmianę czasu w strefie Europe/Warsaw; nie zmieniamy zasad rozwiązywania nieprawidłowych lub niejednoznacznych historycznych godzin.
- Bez zmian API, uprawnień, bazy, KAMAG, stawek, rejestrowania punktów GPS i mechanizmu synchronizacji. Testy zamontowanego komponentu oraz renderera na danych syntetycznych nie oznaczają sprawdzenia realnych tras, fizycznego telefonu ani dostępności zewnętrznych kafelków mapy.
