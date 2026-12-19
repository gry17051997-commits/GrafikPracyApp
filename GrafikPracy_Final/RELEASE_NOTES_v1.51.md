# Grafik Pracy 1.51

## Najważniejsze zmiany
- Historia tras: bezpieczne przełączanie kontekstu pojazdu. Po zmianie auta poprzednia lista i szczegóły są czyszczone, a opóźnione odpowiedzi dla poprzedniego wyboru są ignorowane.
- Centralne API GPS: ponowienie wysyłki tego samego punktu z tym samym `pointId` nie tworzy duplikatu rekordu w historii.
- Stabilność: dodatkowe testy regresyjne dla historii raportów i granic dat tygodnia.

## Wersja Android
- versionName: 1.51
- versionCode: 54
- package: pl.grafikpracy.app
