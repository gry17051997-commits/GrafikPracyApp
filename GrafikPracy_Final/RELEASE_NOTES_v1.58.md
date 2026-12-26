# Grafik Pracy 1.58

## Najważniejsze zmiany
- Centralne API: historia GPS uwzględnia przejazdy rozpoczynające się poza magazynami (minimum 500 m), a zakończenie takiego przejazdu wymaga potwierdzonego postoju co najmniej 10 minut. Brak danych GPS nie jest dowodem postoju. Dotychczasowe reguły tras magazynowych pozostają bez zmian. Lista i szczegóły korzystają z tego samego zakresu historii.
- Szczegóły przejazdu: możliwość samodzielnego otwarcia przybliżonej całej trasy przez punkty GPS w Mapach Google, także gdy nie wykryto żadnego postoju. Mapy Google mogą wyznaczyć inny przebieg; otwarcie następuje wyłącznie po naciśnięciu przycisku.
- Historia GPS: zaliczanie potwierdzonych postojów od 10 minut (600 sekund włącznie), z zachowaniem wymaganych wiarygodnych punktów, tożsamości pojazdu/kierowcy/zmiany i odrębności postojów magazynowych.
- Szczegóły przejazdu: rozróżnienie czasu całkowitego, rozpoznanej jazdy, liczby i sumy wykrytych postojów oraz czasu poza rozpoznaną jazdą. Brak lub niespójność danych nie jest przedstawiana jako potwierdzony postój.

## Wersja Android
- versionName: 1.58
- versionCode: 61
- package: pl.grafikpracy.app
- Baseline aktualizacji: oficjalna 1.57/60.

Kandydat do wydania. Publikacja po zaliczeniu odrębnych kontroli wydawniczych.
