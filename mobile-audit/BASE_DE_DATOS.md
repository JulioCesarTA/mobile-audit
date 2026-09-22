# Base de datos — diseño propuesto

Postgres corriendo en Docker (un solo container por ahora, sin nada más). Pensado para lo que ya existe hoy (login, YAML guardado, resultado de rendimiento, resultado de portabilidad en AWS) — nada de columnas para funcionalidad que todavía no existe.

## docker-compose.yml (referencia, no aplicado)

```yaml
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_DB: mobile_audit
      POSTGRES_USER: mobile_audit
      POSTGRES_PASSWORD: cambiar_esto
    ports:
      - "5432:5432"
    volumes:
      - db_data:/var/lib/postgresql/data
volumes:
  db_data:
```

## Tablas

### `users`
Login y registro.

| columna | tipo | notas |
|---|---|---|
| id | uuid, PK | |
| email | text, unique | |
| password_hash | text | nunca la contraseña en texto plano |
| created_at | timestamptz | |

### `yaml_flows`
Cada YAML que un usuario guarda (el mismo que se usa después para correr funcional o portabilidad).

| columna | tipo | notas |
|---|---|---|
| id | uuid, PK | |
| user_id | uuid, FK → users | dueño del YAML |
| app_package | text | ej. `com.mobileaudit.sample` |
| content | text | el YAML tal cual |
| created_at | timestamptz | |

### `test_runs`
Una corrida de "Correr prueba funcional" — incluye el rendimiento medido en esa misma corrida (siempre van juntos, no hace falta tabla aparte).

| columna | tipo | notas |
|---|---|---|
| id | uuid, PK | |
| user_id | uuid, FK → users | |
| yaml_flow_id | uuid, FK → yaml_flows | |
| passed | boolean | |
| summary | text | |
| screenshot_url | text | nullable |
| startup_ms | integer | nullable, arranque |
| cpu_ms | integer | nullable |
| memory_peak_mb | numeric | nullable |
| memory_final_mb | numeric | nullable |
| battery_before | integer | nullable |
| battery_after | integer | nullable |
| jank_percent | numeric | nullable |
| created_at | timestamptz | |

### `portability_runs`
Una corrida de "Probar portabilidad en 3 dispositivos" (AWS Device Farm).

| columna | tipo | notas |
|---|---|---|
| id | uuid, PK | |
| user_id | uuid, FK → users | |
| yaml_flow_id | uuid, FK → yaml_flows | |
| aws_run_arn | text | |
| console_url | text | |
| created_at | timestamptz | |

### `portability_devices`
Un dispositivo dentro de un `portability_run` (siempre 3: alta/media/baja).

| columna | tipo | notas |
|---|---|---|
| id | uuid, PK | |
| portability_run_id | uuid, FK → portability_runs | |
| device_name | text | ej. "Google Pixel 8a" |
| tier | text | `alta` / `media` / `baja` |
| os_version | text | |
| result | text | `PASSED` / `FAILED` / etc |
| device_minutes | numeric | nullable |
| screenshot_url | text | nullable |

## Relaciones

```
users 1──N yaml_flows
users 1──N test_runs
users 1──N portability_runs
yaml_flows 1──N test_runs
yaml_flows 1──N portability_runs
portability_runs 1──N portability_devices
```

## Pendiente (mencionado para más adelante, no diseñado todavía)

Reportes generados con IA — cuando lo encares, probablemente una tabla `ai_reports` con `user_id`, referencia opcional a `test_run_id` o `portability_run_id`, y el contenido generado. La dejo afuera de este diseño porque todavía no sabés qué datos va a necesitar tomar.
