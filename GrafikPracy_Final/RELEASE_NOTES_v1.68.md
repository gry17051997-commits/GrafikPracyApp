# Grafik Pracy 1.68/71

- Administrator może archiwizować i przywracać konta; archiwizacja zachowuje grafik, przypisania, rozliczenia i historię przejazdów.
- Trwałe usunięcie jest odrębną operacją z jednoznacznym potwierdzeniem. Dotyczy wyłącznie zarchiwizowanego, nowo utworzonego, nigdy nieużywanego i niepowiązanego konta lokalizatora, gdy serwer potwierdzi brak zależności. Administratorzy, pracownicy i starsze konta nie kwalifikują się do tego usunięcia.
- Nieznany schemat lub zależności, brak potwierdzenia albo niepewność bazy blokują trwałe usunięcie. Brak automatycznego usuwania kont albo historii. Przywrócenie konta może reaktywować wcześniej wydaną, jeszcze ważną sesję; usunięte granty podglądu nie są przywracane automatycznie.
- Aktualizacja z 1.67/70. Addytywna migracja wymaga zweryfikowanej kopii i próby odtworzenia przed wdrożeniem produkcyjnym. Nie zmieniono zasad GPS, segmentacji tras ani rozliczeń.
