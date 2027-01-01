# Grafik Pracy 1.83 / 86

Aktualizacja z oficjalnej wersji 1.82/85.

- Wspólny system tygodniowy: planowane zmiany wszystkich pracowników w wybranym tygodniu mają długość 8, 10 lub 12 godzin. Początki zmian mogą się różnić, również przy przejściu przez północ. Przed zapisem aplikacja kontroluje zgodność godzin z systemem, a zmiana systemu wymaga potwierdzenia.
- Gdy istniejący plan zawiera różne długości, administrator może przejrzeć i potwierdzić naprawę wszystkich niespójnych zmian w jednym zapisie. Podgląd pokazuje stare i nowe godziny, zachowując obsadę, magazyny, blokady oraz pozostałe pola. Nie zmieniamy historycznych danych automatycznie. Anulowanie lub utrata aktualności sesji, tygodnia albo danych blokuje zapis; nieudany reset nie zmienia widocznych godzin.
- Zatwierdzenie systemu jest wymagane przed utworzeniem obsady przez zmianę rotacji. Reguła dotyczy planowanego grafiku głównego, nie zmian KAMAG D/N, czasu rzeczywistego, nadgodzin ani stawek. Wersja wprowadza walidację interfejsu i zachowuje dotychczasowe mechanizmy kolizji oraz potwierdzania serwerowego. Nie obejmuje osobnej walidacji serwerowej (#196), zmiany API, migracji bazy ani GPS.
