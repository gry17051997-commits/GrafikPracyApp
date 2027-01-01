# Grafik Pracy 1.61

## Najważniejsze zmiany
- Centralne API: dodatkowy podział czasu trasy na okres pierwszego–ostatniego pomiaru, rozpoznaną jazdę, potwierdzony postój, odstępy ponad 2 minuty między pomiarami oraz czas nierozpoznany. Dystans rozpoznanej jazdy i jej szacowana średnia wynikają z tych samych wiarygodnych odcinków.
- Android i WWW: pełne daty początku i końca przejazdu, czytelne rozróżnienie rzeczywistego przedziału pomiarów od czasu uwzględnionego przez dotychczasowe reguły trasy oraz jawny brak danych, gdy nie można potwierdzić podziału czasu.
- Odstępy między pomiarami nie są przedstawiane jako dowód postoju ani utraty sygnału GPS. Szacowane znaczniki postojów pozostają odrębne od potwierdzonego czasu postoju. Gdy nie ma podstawy do obliczenia średniej, aplikacja pokazuje brak danych.
- Dotychczasowe dane, identyfikatory, statusy tras, geometria, segmentacja, reguły przypisań i uprawnienia pozostają bez zmian.

## Wersja Android
- versionName: 1.61
- versionCode: 64
- package: pl.grafikpracy.app
- Baseline aktualizacji: oficjalna 1.60/63.

Kandydat do wydania. Publikacja po zaliczeniu odrębnych kontroli wydawniczych.
