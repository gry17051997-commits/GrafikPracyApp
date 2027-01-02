# Grafik Pracy 2.7 / 110

- MOJE, niedostępność: po 15 sekundach oczekiwania aplikacja pokazuje niepewny wynik zapisu lub anulowania zamiast bez końca wyświetlać oczekiwanie. Trwające żądanie nie jest automatycznie ponawiane; ponowne otwarcie widoku nie pozwala wysłać drugiej zmiany, dopóki wynik nie zostanie rozstrzygnięty.
- Ręczne odświeżenie tylko odczytu pozwala potwierdzić stan z serwera po zakończeniu żądania. Niepotwierdzona odpowiedź lub błędne potwierdzenie anulowania (inna rewizja albo przedział) nie odblokowuje kolejnego zapisu i nie zgłasza fałszywego sukcesu. Dotychczasowe zasady uprawnień, kolizji, planowania i rozliczeń pozostają bez zmian.
- Bez zmian backendu, uprawnień, bazy i płatnych usług. Aktualizacja z 2.6/109, zgodny pakiet i podpis.
