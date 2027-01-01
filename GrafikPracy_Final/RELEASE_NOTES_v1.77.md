# Grafik Pracy 1.77/80

- Aktualizacja z 1.76/79.
- Sekcja „Widok grafiku” zawiera przełączniki tygodnia, JPG tygodnia, 2 tygodni i miesiąca. Jest widoczna dla dotychczas uprawnionych użytkowników również podczas wczytywania lub oczekiwania na potwierdzenie synchronizacji.
- Podglądy i JPG pozostają wtedy zablokowane; aplikacja pokazuje przyczynę i wskazówkę, a dotychczasowy tygodniowy widok pozostaje dostępny zgodnie z uprawnieniami. Po ustąpieniu blokady wybrany zakres może zostać przywrócony wyłącznie w tej samej sesji.
- Przy wylogowaniu natychmiast blokowane są nowe operacje podglądu/eksportu zakresu. Nieudane wylogowanie pozwala wrócić do świeżego widoku tygodniowego; nie cofa to zapisów już rozpoczętych przez system.
- Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy. Nie zmieniono zasad dostępu, potwierdzania danych ani zapisu plików.
