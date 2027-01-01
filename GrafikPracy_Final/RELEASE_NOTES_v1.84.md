# Grafik Pracy 1.84 / 87

Aktualizacja z oficjalnej wersji 1.83/86.

- Centralna walidacja planu tygodniowego: zapis grafiku głównego, częściowa aktualizacja, zatwierdzenie propozycji zamiany i starsze ścieżki zapisu kontrolują wspólny system 8, 10 lub 12 godzin, również dla różnych godzin rozpoczęcia, zmian nocnych i czasu lokalnego przy zmianie DST. Nieprawidłowy nowy plan jest odrzucany bez częściowego zapisu.
- Istniejące historyczne niezgodności nie są automatycznie przepisywane. Zmiany niezwiązane z godzinami mogą zachować te same historyczne niezgodności; zmiana godzin wymaga kompletnej naprawy planu, a nie stopniowego pogłębiania błędu. Dotychczasowe konflikty wersji, dostępności, KAMAG i uprawnienia pozostają aktywne.
- Ustawienia globalnych godzin nie mogą niejawnie zmienić efektywnego czasu obsadzonych historycznych tygodni bez rozstrzygniętego systemu. W takim przypadku serwer odrzuca zmianę i wymaga jawnego uzupełnienia tygodnia. Niezależne ustawienia oraz tygodnie z jawnym systemem i godzinami nie otrzymują dodatkowej blokady.
- Ochrona zmian KAMAG i niedostępności potrafi teraz rozpoznawać poprawne, jawne 8-godzinne zmiany grafiku głównego, z zachowaniem kolizji, przylegających przedziałów i przejść przez północ. KAMAG pozostaje wyłącznie D 06:00–18:00 lub N 18:00–06:00. Nie wprowadzamy zmian stawek, zasad rozliczeń, nadgodzin ani czasu rzeczywistego.
- Bez migracji schematu, automatycznego poprawiania archiwalnych rekordów lub ingerencji w GPS. Historyczny import rozruchowy nadal zachowuje zastane dane; niejednoznaczne historyczne plany 8 godzin wymagają jawnego systemu. Testy serwerowe używają izolowanego PostgreSQL; fizyczny telefon i druk/SAF nie są przedmiotem tego etapu.
