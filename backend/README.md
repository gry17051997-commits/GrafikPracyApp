# Grafik Pracy Central API

Centralny backend aplikacji. Firestore i Firebase Functions nie są wymagane.

## Wymagania

- Node.js 20+
- PostgreSQL
- DATABASE_URL

## Uruchomienie

npm ci
npm start

Serwer automatycznie wykonuje schema.sql przy starcie.

## API

- POST /api/auth/register
- POST /api/auth/login
- GET /api/me
- GET/POST/PATCH/DELETE /api/users...
- GET/POST/PATCH/DELETE /api/vehicles...
- GET/POST/PATCH /api/phones...
- GET/POST /api/assignments...
- POST /api/gps przez X-Device-Token
- GET /api/gps/vehicles
- GET /api/gps/:vehicleId/history
- GET/PUT /api/schedules/:weekId
- centralny store dokumentowy pod /api/store

## Telefon GPS

Administrator tworzy telefon w panelu, a backend zwraca jednorazowy token urządzenia. Token zapisuje się na konkretnym telefonie. Administrator następnie przypisuje telefon do samochodu. Nadajnik GPS nie wysyła numeru rejestracyjnego jako źródła prawdy, tylko token urządzenia, a serwer rozpoznaje przypisany samochód.

## Aplikacja

Build Android musi otrzymać zmienną EXPO_PUBLIC_API_URL wskazującą publiczny adres backendu. Bez niej aplikacja celowo nie uruchomi synchronizacji API.

## Bezpieczeństwo

Hasła są haszowane scrypt z indywidualną losową solą. Tokeny sesji i tokeny urządzeń GPS są przechowywane po stronie serwera wyłącznie jako SHA-256 hash.

## EK-017: prywatny grafik KAMAG (draft)

- Właściciel odczytywany z aktualnego konta sesji, nie z payload. Employee korzysta z aktywnego profilu, admin musi jawnie powiązać własny profil. Locator i niepowiązane konta nie mogą zapisać zmiany.
- GET /api/kamag: własne stawki, plan/wykonanie i korekty, oraz własny serwerowy główny grafik (mainShifts=null przy braku wiarygodnego powiązania lub danych). Nie używa lokalnego cache ani lokalnego generatora.
- PUT /api/kamag/rates, PUT /api/kamag/binding (admin), PUT/DELETE /api/kamag/shifts/:id, PUT /api/kamag/shifts/:shiftId/corrections/:id. Kwoty w groszach, UUID i oczekiwana rewizja, minuty z jawnego UTC/offsetu. Wykonanie wymaga obu czasów rzeczywistych, nadgodziny wyłącznie jawnie potwierdzone. Potwierdzone wykonanie pozostaje niezmienne, korekta jest osobnym rekordem.
- GET /api/kamag/unavailability?weekId=YYYY-MM-DD (admin): wyłącznie przedziały neutralnej niedostępności ograniczone do lokalnego tygodnia, bez kwot i prywatnego źródła.
- Jedna transakcyjna blokada PostgreSQL serializuje wszystkie operacje mogące zmienić skuteczny grafik, łącznie z legacy store, ustawieniami, zamianami, bootstrap i zmianą przypisania. Weryfikacja końcowego stanu przed COMMIT. KAMAG_COLLISION jest konfliktem czasu, KAMAG_MAIN_UNAVAILABLE brakiem pewności źródła. Styk zmian jest legalny. Brak zapisu przed odpowiedzią serwera nie oznacza potwierdzenia po stronie klienta.
- Nowy klient zapisuje wolne z odzyskiem przez jeden PATCH /api/schedules/:weekId/patch z recoveryChange:true i dokładnym jednym slotem/expectedSlots. Dług i zmiana grafiku są w jednej transakcji, odpowiedź zawiera recoveryBalances, recoveryLedger i settingsRevision. CAS expectedRevision:0 oznacza wymagany brak dokumentu. Przy aktywnym KAMAG lub zachowanych wpisach atomowych modyfikacja salda/rejestru wymaga aktualnej rewizji, zapis bez rewizji zwraca RECOVERY_STALE (niezmienione/niezwiązane pola nadal dozwolone). Nowe wpisy OFF poza atomowym PATCH są blokowane nawet z rewizją (RECOVERY_ATOMIC_REQUIRED). Oddzielne operacje OFF i ustawień starych klientów nie są atomowe, dlatego stare klienty muszą zaktualizować ścieżkę zapisu (kolizje samego grafiku są egzekwowane centralnie). Jawna ręczna korekta salda z aktualną rewizją pozostaje odrębną operacją.
- Testy izolowane PostgreSQL + HTTP używają wyłącznie KAMAG_TEST_DATABASE_URL lub GPS_TEST_DATABASE_URL na localhost z bazą kamag_test lub grafik_pracy_test. Każdy przebieg używa losowego osobnego schematu i syntetycznych kont. Nie kierować na bazę produkcyjną. Migracja przyrostowa, backup i niezależna weryfikacja przed wdrożeniem.

## #210: rozdzielenie KAMAG i niedostępności

Prywatne `/api/kamag` i operacje finansowe są tylko dla aktywnego administratora,
ze świeżym sprawdzeniem roli po uzyskaniu wspólnej blokady. Dotychczasowe rekordy
KAMAG pracowników pozostają bez zmian, niewidoczne dla pracownika, i nadal
wpływają na neutralną niedostępność. Pracownik z jednoznacznie przypisanym
aktywnym profilem może użyć osobnego `GET /api/availability?from=YYYY-MM-DD&to=YYYY-MM-DD`
(lokalne dni włącznie), `PUT /api/availability/:id` i `DELETE /api/availability/:id`
z rewizją. DTO ograniczone do własnego identyfikatora, czasów, rewizji i anulowania;
bez powodów, stawek, finansów i identyfikatorów innych kont. Administrator ma
neutralny tygodniowy podgląd połączonych przedziałów pod dotychczasowym
`/api/kamag/unavailability`. Wszystkie kolizje są walidowane we wspólnej
transakcji, zakresy mają półotwarte granice, a nocne zmiany nie są dzielone.
