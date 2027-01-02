# Grafik Pracy 2.8 / 111

- Mój tydzień: brak grafiku, błędna odpowiedź lub niepotwierdzony tydzień nie są już przedstawiane jako zero godzin, zero wypłaty ani siedem dni wolnego. Aplikacja wyświetla neutralny komunikat do chwili potwierdzenia aktualnego, dostępnego tygodnia. Wyraźnie potwierdzony pusty grafik nadal pokazuje prawidłowe zera.
- Powrót po błędzie odczytu, nawet przy identycznej treści grafiku, pozwala ponownie potwierdzić aktualny stan w ramach dotychczasowego odświeżania. Nie zwiększono częstotliwości ani liczby żądań. Zmiana sesji lub osoby nadal nie ujawnia poprzednich danych. Wzory godzin i wypłaty, eksport i uprawnienia pozostają bez zmian.
- Bez zmian backendu, uprawnień, bazy i płatnych usług. Aktualizacja z 2.7/110, zgodny pakiet i podpis.
