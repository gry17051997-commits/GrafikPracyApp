# Kontrakt API telematyki

**Źródło prawdy:** centralny backend w repozytorium GrafikPracyApp.  
**Klient zapisujący GPS:** 3gf Android.  
**Klienci odczytujący:** 3gf Android i Grafik Pracy.

## Obecne ścieżki kompatybilności

Ścieżki są już obecne w centralnym backendzie i powinny zostać zachowane podczas wydzielania:

| Metoda | Ścieżka | Cel |
|---|---|---|
| GET | `/api/gps/device` | Odczyt przypisania urządzenia, nagłówek `X-Device-Token` |
| POST | `/api/gps` | Zapis pojedynczego punktu GPS, nagłówek `X-Device-Token` |
| GET | `/api/gps/mine` | Pojazd przypisany do zalogowanego użytkownika |
| GET | `/api/gps/vehicles` | Bieżące pozycje floty |
| GET | `/api/gps/:vehicleId/trips` | Lista tras z ostatnich 7 dni |
| GET | `/api/gps/:vehicleId/trips/:tripId` | Szczegóły trasy |
| GET | `/api/gps/:vehicleId/history` | Surowa historia punktów |

Endpointy użytkownika wymagają `Authorization: Bearer <token>`. Zapis GPS wykorzystuje odrębny token urządzenia.

## Payload zapisu GPS

```json
{
  "latitude": 51.0,
  "longitude": 16.0,
  "accuracy": 8,
  "altitude": 250,
  "speed": 12.5,
  "heading": 90,
  "observedAt": 1795363200000
}
```

- `latitude` i `longitude` są wymagane i muszą mieścić się w granicach geograficznych.
- `speed` jest w m/s w zapisie GPS; API historii wylicza km/h.
- `observedAt` to czas pomiaru urządzenia w Unix milliseconds.
- Czas odbioru serwera jest przechowywany oddzielnie jako `received_at`.
- Punkty mogą dotrzeć poza kolejnością; bieżąca pozycja ma być monotoniczna według `observed_at`.

## Odpowiedź zapisu

```json
{
  "ok": true,
  "vehicleId": "uuid",
  "registration": "DSW00000",
  "observedAt": "2026-11-22T12:00:00.000Z",
  "currentUpdated": true
}
```

Pole `currentUpdated` jest propozycją do dodania po wdrożeniu monotonicznego UPSERT. Nie traktować go jako istniejącego pola, dopóki zmiana nie zostanie wdrożona.

## Docelowe endpointy wersjonowane

Nowe endpointy można wprowadzać pod `/api/v1/telematics`, ale nie usuwać istniejących tras przed migracją wszystkich klientów.

| Metoda | Docelowa ścieżka | Cel |
|---|---|---|
| POST | `/api/v1/telematics/points/batch` | Paczka punktów z kolejki |
| GET | `/api/v1/telematics/live` | Pozycje widoczne dla bieżącej roli |
| GET | `/api/v1/telematics/vehicles/:id` | Szczegóły pojazdu |
| GET | `/api/v1/telematics/vehicles/:id/trips` | Historia przejazdów |
| GET | `/api/v1/telematics/trips/:id` | Szczegóły trasy |
| GET | `/api/v1/telematics/devices/me` | Status przypisanego urządzenia |

## Zasady bezpieczeństwa

- Nie przyjmować identyfikatora pojazdu z klienta jako dowodu uprawnień.
- Backend ustala pojazd na podstawie tokenu urządzenia.
- Backend sprawdza prawo użytkownika do odczytu pojazdu i historii.
- Obecna polityka: `admin` i `employee` mają dostęp do floty zgodnie z aktualnym UI; `locator` tylko do pojazdu przypisanego do jego konta; nieznane role są odrzucane.
- Token urządzenia nie może być używany jako token użytkownika.
- Nie przesyłać sekretów w deep linkach.
- Błędy sieci nie mogą automatycznie usuwać przypisania urządzenia.
- Dane lokalizacyjne są wrażliwe i wymagają ograniczonego dostępu oraz retencji.

## Aktualizacja stanu implementacji: 2026-12-15
Ta sekcja ma pierwszeństwo przed historycznymi opisami powyżej.
- Aktywny klient 3GF kieruje się do centralnego API `https://grafik-pracy-api-fra.onrender.com`; build APK pobiera origin z sekretu `EXPO_PUBLIC_API_URL`.
- Endpoint listy tras w centralnym backendzie ma zakresy `recent` (30 dni) i `older` (starsze niż 30 dni), a szczegóły trasy odczytują do 400 dni. Historyczny opis „ostatnie 7 dni” nie odzwierciedla aktualnej implementacji.
- Centralny endpoint listy tras obecnie zwraca `warehouseStops: []` i nie przekazuje `warehouseGeo` do generatora tras. To jest znany brak, śledzony w issue #105.
- Aktualny centralny API zapisuje metadane kierowcy/zmiany do `gps_history`, ale nie implementuje przekazania kierowcy po postoju w SP3. To jest śledzone w issue #106.
- Kontrakt docelowy musi zachować obecne pola klienta: `vehicleId`, `registration`, `trips`, `warehouseStops`, a szczegóły trasy: `trip`, `matchedSegments`, `matched`.
- Przed zmianą kontraktu uruchomić testy klienta 3GF i centralnego backendu na jednym SHA/PR.

### Idempotent GPS upload
- 3GF sends a stable `pointId` for every GPS sample and retains it across retries from the offline queue.
- Central API PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110) adds `gps_history.point_id`, a partial unique index on `(vehicle_id, point_id)`, and `ON CONFLICT DO NOTHING`.
- A duplicate retry returns HTTP 200 with `duplicate: true` and is safe for the 3GF queue to acknowledge.
- Legacy clients that omit pointId remain supported, but do not get retry idempotency.
- Tracking issue: [GrafikPracyApp #109](https://github.com/gry17051997-commits/GrafikPracyApp/issues/109), [3GF #70](https://github.com/gry17051997-commits/3gf/issues/70).
