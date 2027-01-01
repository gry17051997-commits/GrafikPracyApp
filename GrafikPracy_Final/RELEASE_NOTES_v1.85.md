# Grafik Pracy 1.85 / 88

Aktualizacja z oficjalnej wersji 1.84/87.

- Mapa floty WWW pokazuje wszystkie pojazdy z prawidłową pozycją GPS z już autoryzowanej listy, zamiast wyświetlać tylko pojedynczy automatycznie wybrany pojazd. Po odświeżeniu usunięte z listy pozycje nie pozostają jako stare znaczniki.
- Wybór pojazdu do historii tras pozostaje niezależny od mapy live i automatycznego źródła bieżącej trasy. Pojazdy bez prawidłowego punktu GPS nie są pokazywane jako znaczniki.
- Przy chwilowym błędzie odczytu zachowujemy dotychczasowe ostatnie dane wraz z komunikatem o błędzie; potwierdzony brak pozycji, odmowa dostępu lub nieprawidłowa odpowiedź usuwają nieaktualny widok zgodnie z istniejącą obsługą. Nie zmieniamy uprawnień, API, logiki GPS, kolejki synchronizacji ani mapy Androida.
- Testy regresji uruchamiają zamontowany komponent WWW/Android i rzeczywisty kod renderera mapy na danych syntetycznych. Nie oznacza to testu realnej floty, fizycznego telefonu ani dostępności zewnętrznych kafelków mapy.
