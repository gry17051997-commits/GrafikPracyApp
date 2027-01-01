# Grafik Pracy 1.80 / 83

Aktualizacja z oficjalnej wersji 1.79/82.

- Publiczny grafik: poprawiono cykl odczytu podczas odświeżania, zmiany tygodnia i powrotu do widocznego okna. Spóźniona odpowiedź poprzedniego widoku nie zastępuje aktualnych danych.
- Ograniczono nakładające się odczyty tego samego widoku. Gdy poprzedni odczyt przekroczy limit czasu, ponowienia nie tworzą kolejnych równoległych operacji, dopóki poprzednia nie zakończy się; po zakończeniu można odświeżyć bieżący zakres. Nie oznaczamy niepotwierdzonych danych jako dni wolnych.
- Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy. Nie zmieniono uprawnień, prywatnego grafiku ani eksportu.
