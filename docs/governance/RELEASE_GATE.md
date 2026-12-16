# Bramka wydania: Grafik Pracy

## Warunki obowiązkowe

- [ ] Testy aplikacji i backendu zielone na kandydacie do wydania.
- [ ] Eksport WWW i walidacja bundle zielone na tym samym SHA.
- [ ] APK zbudowany z tego samego SHA.
- [ ] ZIP/APK integrity i podpis zweryfikowane.
- [ ] versionName oraz Android versionCode większe niż w poprzednim wydaniu.
- [ ] Podpis zgodny z najnowszym opublikowanym APK.
- [ ] Aktualizacja in-place przetestowana na emulatorze.
- [ ] CodeQL zielony.
- [ ] Końcowy przegląd zmian i rollback.
- [ ] Hosting target zweryfikowany przed publikacją WWW.

## Stan 2026-12-16

- Main: `0dcce3e4c526caa8cd7feba689ee2812b002b962`.
- Wersja: 1.48 / versionCode 51.
- PR #135 przeszedł testy aplikacji i API, eksport WWW, build APK i ZIP verification.
- Full Project Audit, Deploy Web i CodeQL na main są zielone.
- Nie opublikowano nowego APK, ponieważ nie zwiększono wersji aplikacji.
- Kolejne wydanie wymaga zwiększenia obu numerów i pełnej weryfikacji aktualizacji in-place.
