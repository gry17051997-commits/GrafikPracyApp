# Grafik Pracy 2.2 / 105

- Ustawienia administratora: lista kont odświeża się z jednym trwającym żądaniem, bez nakładania odczytów i cofania świeżych danych. Brak potwierdzenia nie jest już mylony z pustą listą; ostatnio potwierdzone wpisy pozostają oznaczone jako niepotwierdzone do kolejnego poprawnego odczytu.
- Przyznawanie i cofanie podglądu: akcja wymaga aktualnego potwierdzonego zakresu i listy kont. Zmiana sesji, uprawnień, zakładki lub przejście w tło unieważnia stary odczyt; błędne dane konta, w tym imię, e-mail i powiązanie, nie odblokowują akcji. Archiwizacja nie pozwala staremu odczytowi przywrócić wpisu.
- Zachowano zwykły i delegowany pojedynczy kafelek KAMAG, dotychczasowe zasady uprawnień i operacji kont. Bez zmian backendu, uprawnień, bazy i płatnych usług. Aktualizacja z 2.1/104, zgodny pakiet i podpis.
