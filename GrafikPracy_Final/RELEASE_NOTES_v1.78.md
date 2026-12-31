# Grafik Pracy 1.78 / 81

Aktualizacja z oficjalnej wersji 1.77/80.

- Widok grafiku: poprawiono potwierdzanie ustawień z serwera, tak aby poprawnie odczytany stan nie był mylony z lokalnymi, niezapisanymi zmianami.
- Poprawiono obsługę bezpiecznych, kanonicznych rewizji dokumentów zwracanych przez PostgreSQL jako tekst. Nieprawidłowe lub niepotwierdzone ustawienia nadal blokują zależne zakresy i eksport.
- Zachowano ochronę przy zmianie sesji oraz sprawdzanie autoryzacji i aktualności danych przed eksportem.

Bez zmian API, danych, rozliczeń, kolizji, GPS ani migracji bazy.
