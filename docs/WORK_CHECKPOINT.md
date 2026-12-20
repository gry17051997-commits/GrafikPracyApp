# Checkpoint prac ekosystemu

Ten plik służy do wznowienia pracy po przerwaniu lub kolejnym uruchomieniu automatyzacji. Aktualizuj go po każdym logicznym etapie, a nie po samym odczycie repozytorium.

## Ostatni zapisany stan

- Data zapisu: 2026-12-19
- Repozytorium: gry17051997-commits/GrafikPracyApp
- Gałąź: main
- Ostatni commit kodu produktu przed dodaniem rejestru: 845adfa8e7fe2184311cfd6bab66040363fe0af4
- Rejestr kanoniczny: [docs/ECOSYSTEM_PROGRESS.md](./ECOSYSTEM_PROGRESS.md)
- Status ostatniego etapu: wdrożenie mechanizmu rejestru rozpoczęte; brak jeszcze zakończonego zadania produktowego w ramach tego etapu.

## Stan pracy

- Data weryfikacji: 2026-12-19, 22:25 CET.
- Aktualny main: sprawdzony przez GitHub; ostatnie commity w main dotyczą dokumentacji rejestru, a nie produktu.
- PR #151 pozostaje otwarty, nie scalony, mergeable=true, head SHA c36151f04c27983a83ca2ea18323904253cd3523.
- Dla PR #151 potwierdzono PASS na tym SHA: Workflow and Test Validation run 50530548773, PR Validation run 50530548829, CodeQL Advanced run 50530548909, Build Gemini audit package run 50530548778.
- Starszy run 50524527169 zakończył się failure na nieaktualnej asercji testu; późniejszy commit c36151f poprawił asercję, a świeże kontrole dla nowego SHA przeszły.
- PR #151 wymaga sekretu EXPO_PUBLIC_MAPTILER_KEY. Dostępne API GitHub nie pozwala potwierdzić obecności sekretu. Nie odczytywano ani nie ujawniano wartości. Bez potwierdzenia konfiguracji nie scalać ani nie wdrażać WWW.
- Wydanie APK v1.51 zostało opublikowane 2026-12-19; dzienny limit wydania Grafik Pracy został wykorzystany. Nie publikować kolejnego APK tego dnia.
- Zmiany produktowe w tym uruchomieniu: brak. Testy produktu nie były uruchamiane ponownie, ponieważ sprawdzano zakończone runy dla istniejącego PR.

## Następny konkretny krok

1. Po uzyskaniu dostępu do ustawień repozytorium potwierdzić obecność sekretu EXPO_PUBLIC_MAPTILER_KEY bez ujawniania jego wartości.
2. Jeśli sekret istnieje, ponownie sprawdzić świeżość head/checks, następnie scalić PR #151 i wdrożyć wyłącznie WWW Grafiku Pracy po backupie i kontroli produkcyjnej.
3. Jeśli sekretu brak, administrator repozytorium musi dodać go bezpiecznie; nie omijać fail-fast ani nie publikować mapy z pustym kluczem.
4. Kontynuować niezależną stabilizację 3GF; nie traktować otwartego PR #100 jako ukończonego.

## Szablon kolejnego checkpointu

- Data i godzina:
- Branch:
- SHA:
- Zadanie:
- Zmienione pliki:
- Testy i wyniki:
- CI / run ID / URL:
- PR:
- Backup:
- Ryzyka / blokady:
- Następny krok:


## Wspólny checkpoint ekosystemu (2026-12-20)

- W tym uruchomieniu wykonano i scalono poprawkę stabilizacyjną w repozytorium 3GF: PR #116, walidacja współrzędnych trwałej kolejki GPS.
- 3GF merge commit: 6847cc3dcbb9eaaeefd490cb9761552e6621adff. Testy PR Validation, Workflow and Test Validation i CodeQL zakończone sukcesem; CodeQL main po merge również PASS.
- Rejestr kanoniczny zaktualizowany o dowody i pozostałe ograniczenia: docs/ECOSYSTEM_PROGRESS.md.
- GrafikPracyApp: w tym uruchomieniu nie wprowadzano zmian produktowych. PR #151 pozostaje otwarty; brak statusów CI widocznych w sprawdzeniu status endpointu. Nie wykonano deployu WWW ani APK.
- Aktualny następny krok: zweryfikować stan PR #151 i jego wymagane kontrole, a niezależnie kontynuować krytyczną stabilizację kolejki GPS/ACK w 3GF. Nie liczyć otwartych PR jako ukończonych.
- Wskaźnik całego ekosystemu: niezweryfikowany; brak kompletnej ponownej oceny wszystkich dziewięciu kategorii.


## Checkpoint po scaleniu naprawy CI (2026-12-20, 21:35 CET)

- Aktualny main SHA: 4db23bef21f5cd775bcc4c8226956bf9671861b7.
- PR #162: MERGED do main; merge commit 4db23bef21f5cd775bcc4c8226956bf9671861b7.
- PR #165: MERGED do main; merge commit 4e17bcd12a66c2f234aa11ba37661763df92a1a5. Zmiana dotyczy wyłącznie ograniczonej, rate-limit-aware polityki smoke testu API i jego testów.
- CI PR #165: Workflow and Test Validation 50586664613 PASS; Build Gemini audit package 50586664624 PASS; CodeQL Advanced 50586664642 PASS; PR Validation 50586664688 PASS.
- Main po PR #162: Workflow and Test Validation 50663830076 PASS; Full Project Audit 50663829999 PASS; Build Gemini audit package 50663829948 PASS; Deploy Web 50663830083 PASS; CodeQL Advanced 50663830033 PASS.
- Historyczny branch fix/ci-rate-limit-aware-smoke-2026-12-20 (head d019f3db70305acaf731a4cc072d7b3f12e55b98) jest już scalonym branchem PR #165. Nie kontynuować na nim i nie tworzyć duplikatu.
- Nie zmieniano sekretów, produkcyjnych limitów API/Render ani konfiguracji WAF. Nie wykonywano ręcznych testów produkcyjnych. Nie publikowano APK.
- Następny krok: kontynuować niezależną pracę nad stabilnością GPS/ACK i sprawdzić aktualny stan PR #151, jego wymagane kontrole oraz blokadę sekretu EXPO_PUBLIC_MAPTILER_KEY przed jakimkolwiek merge/deployem.
- Łączny postęp ekosystemu: niezweryfikowany; brak kompletnego audytu wszystkich dziewięciu kategorii.


## Checkpoint PR #168 i walidacji po merge (2026-12-20, 22:26 CET)

- PR #168: https://github.com/gry17051997-commits/GrafikPracyApp/pull/168; oznaczony jako ready po przeglądzie diffu i zaliczonych kontrolach, następnie scalony squash.
- Zmiany ograniczone do .github/workflows/pr-validation.yml (ścieżka testu smoke w triggerze) oraz GrafikPracy_Final/tests/central-api-smoke.test.js (65 linii testów regresyjnych): HTTP-date Retry-After, niepoprawny Retry-After i retry 429 na health/login.
- PR head SHA: 9a70053e66ffbcc58868ab5b037331f72b4d5c70. Kontrole na head: Workflow and Test Validation 50679365323 PASS; Build Gemini audit package 50679365318 PASS; PR Validation 50679365296 PASS; CodeQL Advanced 50679365231 PASS.
- PR Validation zakończył eksport WWW, generowanie Androida, build release APK, weryfikację APK i upload artefaktu. Artefakt CI: Grafik-Pracy-Standard-APK, SHA-256 51d4373a491709e1c8907eacaecfb33048ecd077e11b0602bfe15b560016e1d4. To artefakt walidacyjny, nie publikacja wydania.
- Backup main przed merge: backup/main-before-merge-pr168-2026-12-20, wskazuje na poprzedni main SHA 46e6a30785bfd15ac95ca8d0e5c986aec666f696.
- Merge commit: 998b4d01ac6571331a4d099b26305cf0b792c9b4. Main po merge uruchomił Workflow and Test Validation 50682052607, Full Project Audit 50682052608, Build Gemini audit package 50682052615 i CodeQL Advanced 50682052634; w chwili zapisu wszystkie były QUEUED. Nie deklarować post-merge CI jako PASS.
- Nie zmieniano sekretów, produkcyjnych limitów API, WAF, bazy ani backendu. Nie wykonano deployu WWW ani publikacji APK.
- Następny krok: potwierdzić końcowy wynik czterech workflow po merge; osobno odświeżyć status PR #151 i warunek sekretu EXPO_PUBLIC_MAPTILER_KEY.


## Aktualizacja wyników post-merge PR #168 (2026-12-20, 22:28 CET)

- Workflow and Test Validation 50682052607: PASS.
- Build Gemini audit package 50682052615: PASS.
- Full Project Audit 50682052608: CANCELLED; nie traktować jako zaliczonego ani jako błąd testów produktu. Run został anulowany przez mechanizm workflow/concurrency.
- CodeQL Advanced 50682052634: IN_PROGRESS w ostatnim odczycie; wynik końcowy oczekuje.
- PR #151 ponownie sprawdzony: nadal OPEN, nie scalony, mergeable=true. Nie scalano go, ponieważ poprzedni checkpoint wskazuje na nieweryfikowalną obecność sekretu EXPO_PUBLIC_MAPTILER_KEY; nie odczytywano ani nie zmieniano sekretów.
