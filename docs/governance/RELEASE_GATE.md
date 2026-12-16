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

- Main: `a2b92c1c7f76188756454c0108988c4312d2b2d4`.
- Wersja: 1.48 / versionCode 51.
- PR #135 przeszedł testy aplikacji i API, eksport WWW, build APK i ZIP verification.
- Po merge PR #139: Full Project Audit, Workflow and Test Validation oraz CodeQL na main są zielone.
- Nie opublikowano nowego APK, ponieważ nie zwiększono wersji aplikacji.
- Kolejne wydanie wymaga zwiększenia obu numerów i pełnej weryfikacji aktualizacji in-place.

- PR #141 jest wyłącznie ekstrakcją helpera. Jego APK walidacyjny nie jest wydaniem i nie wolno publikować nowego APK bez wzrostu wersji.
