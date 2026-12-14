# Navidad en la Nube: plan de solución (MEGATHLON 2026)

> **Fechas clave:** entrega **hoy, lunes 14/12/2026, 23:59 (UTC-5)**: repo GitHub + URL desplegada. Presentación: **15/12**.
> Cualquier commit posterior al cierre resta **5 puntos**. Todo lo de este plan está ordenado por prioridad para que lo que llegue a las 23:59 sea demostrable.

---

## 1. Lo que dicen los datos

`dataset_navidad_2026.csv`: **1000 solicitudes**, 10 columnas, sin vacíos, IDs únicos `NAV-0001…NAV-1000`.

| Campo | Observación útil para la solución |
|---|---|
| `id_solicitud` | Clave primaria natural |
| `pais` / `ciudad` | 12 países, 44 ciudades, y cada ciudad pertenece a un solo país → **regla de coherencia** |
| `regalo` / `edad` | 28 regalos, cada uno con un rango de edad fijo (Sonajero 1-2, Tableta 12-17, Bloques 1-6…) → **regla de plausibilidad** |
| `cantidad` | Solo 1, 2 o 3 → **regla de rango** |
| `fecha_solicitud` | 2026-11-01 a 2026-12-13 |
| `estado_entrega` | Pendiente (250) → En preparacion (300) → Listo para envio (250) → Enviado (150) → Entregado (50) → **máquina de estados**: el Grinch "retrocede" entregas |

Estas reglas, sacadas del propio dataset, son la base del **detector de sabotaje** (sección 4).

---

## 2. Arquitectura propuesta (serverless, rápida de construir y fácil de defender)

```mermaid
flowchart LR
  U[Elfos / Santa] --> CF[CloudFront + S3<br/>o Amplify Hosting<br/>SPA web]
  CF --> COG[Cognito<br/>roles Santa / Elfo]
  CF --> APIGW[API Gateway HTTP API<br/>JWT + throttling]
  APIGW --> LAPI[Lambda API<br/>CRUD + firma de elfo HMAC]
  LAPI --> DDB[(DynamoDB Solicitudes<br/>PITR + deletion protection<br/>Streams NEW_AND_OLD)]
  G[Grinch<br/>consola / CLI / app] -. ataque .-> DDB
  DDB -- Streams --> GUARD[Lambda Guardián<br/>reglas + severidad]
  GUARD --> AUD[(DynamoDB Auditoría<br/>append-only, cadena de hashes)]
  GUARD --> S3A[S3 evidencias<br/>Versioning + Object Lock]
  GUARD --> SNS[SNS alerta<br/>email / SMS]
  GUARD -- auto-revert --> DDB
  EB[EventBridge Scheduler<br/>cada 5 min] --> VER[Lambda Verificador<br/>de integridad]
  VER --> S3B[S3 línea base<br/>CSV + manifiesto de hashes<br/>Object Lock]
  VER --> CW[CloudWatch<br/>dashboard + alarmas]
  BK[AWS Backup<br/>vault con Vault Lock] --> DDB
  LREST[Lambda Restauración<br/>registro / incidente / total] --> DDB
  LREST --> AUD
  BR[Amazon Bedrock<br/>informe forense] --> AUD
```

### Servicios y su papel (para el README y la defensa)

| Servicio | Función en la solución |
|---|---|
| **S3 + CloudFront** (o Amplify Hosting) | Aloja la aplicación web (URL pública con HTTPS) |
| **Cognito** | Login; roles `Santa` (admin, puede restaurar) y `Elfo` (operador) |
| **API Gateway (HTTP API)** | API REST con autorizador JWT y *throttling* contra ataques masivos |
| **Lambda (API)** | CRUD de solicitudes; sella cada escritura con `updated_by`, `version`, `hash` y una **firma HMAC** |
| **DynamoDB `Solicitudes`** | Fuente de verdad. **PITR** (35 días, granularidad de segundos), **deletion protection** y **Streams** |
| **DynamoDB Streams** | Captura *toda* escritura, venga de la app, la consola o la CLI. El Grinch no puede esquivarlo |
| **Lambda Guardián** | Evalúa cada cambio con las reglas, registra la auditoría, alerta y revierte |
| **DynamoDB `Auditoria`** | Historial inmutable (imagen anterior y nueva) con **cadena de hashes**: base de la restauración granular |
| **S3 con Object Lock** | Línea base (CSV original + manifiesto SHA-256) y evidencias WORM que ni un admin puede borrar |
| **EventBridge Scheduler** | Escaneo periódico de integridad contra la línea base + último estado legítimo |
| **SNS** | Alerta inmediata a Santa (email/SMS) |
| **AWS Backup** | Respaldo diario en un *vault* bloqueado: recuperación ante borrado total |
| **CloudWatch** | Métricas de integridad, alarmas y dashboard |
| **CloudTrail** | Rastro de auditoría de llamadas a la API de AWS (quién borró qué desde la CLI) |
| **Bedrock** (extra) | Genera el informe forense en lenguaje natural |
| **IAM** | Mínimo privilegio: la Lambda API no puede `DeleteTable`; restaurar exige el rol Santa |

> **No usar QLDB:** AWS lo retiró en julio de 2025. Si el jurado pregunta por un "ledger", la respuesta es la cadena de hashes en DynamoDB + S3 Object Lock.

---

## 3. Estrategia de respuesta y recuperación (el núcleo de la nota)

### 3.1 Integridad verificable
- Al importar el CSV se calcula **SHA-256 por registro** (JSON canónico de los campos de negocio) y un **hash raíz** del dataset → `manifest.json` en S3 con Object Lock.
- Cada escritura legítima por la API guarda `hash` + `firma HMAC` (clave en Secrets Manager/SSM). **Una escritura sin firma válida significa que no pasó por la app: es el Grinch.**
- El **Verificador** clasifica cada registro como ✅ íntegro, ✏️ modificado (hash no coincide), 🗑️ eliminado (falta) o 👻 inyectado (ID desconocido).

### 3.2 Tres niveles de recuperación

| Nivel | Escenario | Mecanismo | Tiempo | ¿En vivo? |
|---|---|---|---|---|
| 1. Registro | 1 registro alterado | Reponer la última imagen legítima desde `Auditoria` | < 1 s | ✅ |
| 2. Incidente | Ataque masivo (N cambios/borrados) | **"Rebobinar incidente"**: revierte todos los eventos sin firma o de la ventana `[t1, t2]`, en orden inverso | segundos | ✅ |
| 3. Desastre | Tabla destruida o corrupta | **PITR** a una tabla nueva o **AWS Backup**; la app apunta a ella con un parámetro SSM | minutos | Evidencia grabada |

**Punto clave para la defensa:** no restauramos "la foto del CSV" (perderíamos entregas legítimas posteriores), restauramos **el último estado legítimo**: línea base + cambios firmados.

---

## 4. Ideas de funcionalidad adicional / innovación ("Un paso por delante del Grinch")

Ordenadas por relación aporte/esfuerzo. **Recomendación: empaquetar las ideas 1 a 4 como "Escudo Anti-Grinch" y dejar la 5 como extra.**

| #   | Idea                                                                                                                                                                                                                                                                       | Servicios AWS                            | Aporte                                         | Esfuerzo   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------- | ---------- |
| 1   | **Guardián en tiempo real con auto-reparación**: cada cambio pasa por reglas (borrado masivo > 5/min, retroceso de estado, regalo incompatible con la edad, ciudad fuera del país, cantidad > 3, registro "Entregado" modificado). Si es grave, **revierte solo** y alerta | Streams, Lambda, SNS, CloudWatch         | Pasa de *recuperar* a *prevenir y autocurarse* | Medio      |
| 2   | **Firma de elfo (HMAC)**: detecta cualquier escritura que no pasó por la app (consola/CLI con credenciales robadas)                                                                                                                                                        | Lambda, Secrets Manager                  | Detección casi sin falsos positivos            | Bajo       |
| 3   | **Registros canario (honeytokens)**: solicitudes señuelo `NAV-9xxx` que ningún elfo toca; si alguien las modifica o borra, alarma roja inmediata                                                                                                                           | DynamoDB, Streams, SNS                   | Detecta exploración del atacante               | Muy bajo   |
| 4   | **"Rebobinar incidente" (time travel)**: un botón que revierte un ataque completo y muestra el diff antes/después                                                                                                                                                          | Lambda, DynamoDB Auditoría               | La demo más visual                             | Medio      |
| 5   | **Elfo forense con IA**: Bedrock (Claude) lee el incidente y redacta el informe: qué pasó, cuántos niños afectados, por país, acciones tomadas y recomendaciones                                                                                                           | Bedrock                                  | Efecto "wow" en innovación                     | Bajo-Medio |
| 6   | **Aprobación de dos elfos**: borrados masivos o cambios a "Entregado" quedan en espera hasta que Santa aprueba desde un enlace del correo                                                                                                                                  | Step Functions (task token), SNS, API GW | Prevención real                                | Medio-Alto |
| 7   | **Libro mayor a prueba de manipulación**: cadena de hashes exportada a S3 Object Lock (modo *compliance*)                                                                                                                                                                  | S3                                       | Integridad demostrable criptográficamente      | Bajo       |
| 8   | **Simulador del Grinch** (chaos engineering): botón que lanza ataques controlados para practicar la respuesta                                                                                                                                                              | Lambda                                   | Facilita la demo y demuestra madurez           | Bajo       |
| 9   | **Panel "Salud de la Navidad"**: % de integridad, incidentes, niños en riesgo por país, MTTD/MTTR                                                                                                                                                                          | CloudWatch / app                         | Comunica el valor de negocio                   | Bajo       |

---

## 5. Modelo de datos

**`Solicitudes`** (PK `id_solicitud`): campos del CSV + `version` (control optimista), `hash`, `firma`, `updated_by`, `updated_at`.

**`Auditoria`** (PK `id_solicitud`, SK `ts#eventId`): `tipo` (INSERT/MODIFY/REMOVE), `old_image`, `new_image`, `actor`, `firmado` (bool), `reglas_violadas[]`, `severidad`, `incidente_id`, `prev_hash`, `entry_hash`. GSI por `incidente_id`.

**`Incidentes`**: `incidente_id`, ventana temporal, registros afectados, estado (abierto/revertido), informe de Bedrock.

---

## 6. Plan de trabajo para hoy (3 personas)

| Prioridad | Bloque | Responsable | Definición de "hecho" |
|---|---|---|---|
| **P0** | DynamoDB + PITR + deletion protection; script de importación del CSV con manifiesto de hashes a S3 | A (datos) | 1000 registros cargados, manifest en S3 |
| **P0** | Lambda API CRUD + API Gateway | A | Listar/filtrar/editar/borrar funcionando |
| **P0** | SPA (tabla, filtros, edición de estado, panel) + hosting en S3/CloudFront o Amplify | B (frontend) | URL pública operativa |
| **P1** | Streams → Lambda Guardián → Auditoría; restauración por registro y por incidente; verificador de integridad | C (seguridad) | Ataque y restauración desde la UI |
| **P1** | README (descripción, diagrama, servicios, cómo se recupera) | B | README completo **antes de las 22:00** |
| **P2** | Reglas + SNS + auto-revert + canarios + firma HMAC + simulador del Grinch | C | Alerta en el celular durante el ataque |
| **P2** | Grabar evidencia de PITR/AWS Backup (video o capturas con hora) | A | Evidencia lista |
| **P3** | Bedrock: informe forense | B o C | Informe generado desde la UI |
| — | **Commit final antes de las 23:30** y después no tocar el repo | Todos | ✅ |

IaC: si el equipo ya maneja **AWS SAM o CDK**, úsenlo (suma en "arquitectura" y permite redesplegar). Si no, consola + scripts documentados en el README. Hoy no es día para aprender una herramienta nueva.

Región sugerida: `us-east-1` (Bedrock disponible). Costo esperado: dentro de la capa gratuita, salvo Bedrock y CloudFront, que son centavos.

---

## 7. Guion de demo (4 min)

| Tiempo | Qué se muestra | Criterio que cubre |
|---|---|---|
| 0:00–0:30 | El problema + diagrama de arquitectura | Solución, arquitectura |
| 0:30–1:00 | App en vivo: filtrar por país, cambiar estado, panel de salud | Funcionamiento |
| 1:00–1:50 | **Ataque 1, modificación**: el Grinch cambia regalos y retrocede estados **desde la AWS CLI** (fuera de la app). El Guardián detecta la falta de firma y las reglas violadas, llega la alerta SNS al celular y se revierte solo | Sabotaje, innovación |
| 1:50–2:50 | **Ataque 2, eliminación masiva**: borra 50 registros + un canario. Alarma → "Rebobinar incidente" → 50 restaurados → **Verificador: 1000/1000 hashes = manifiesto ✅** | Recuperación, integridad |
| 2:50–3:20 | Desastre total: evidencia grabada de restauración PITR/AWS Backup + Object Lock | Recuperación |
| 3:20–3:50 | Informe forense de Bedrock del incidente | Innovación |
| 3:50–4:00 | Cierre: detectar, contener, recuperar, demostrar | Claridad |

Ensayar con cronómetro. Tener plan B: video de toda la demo por si falla la red.

---

## 8. Preguntas probables del jurado (preparar respuestas)

1. **¿Por qué DynamoDB y no RDS?** Serverless, PITR con granularidad de segundos, Streams nativos para detectar cambios y escala sin administración.
2. **¿Qué RPO y RTO tienen?** RPO ≈ 0 para revertir incidentes (Streams captura todo) y ≈ segundos con PITR. RTO de segundos (nivel 1-2) o minutos (nivel 3).
3. **¿Y si el Grinch tiene credenciales de admin y borra los backups?** Object Lock en modo *compliance* + AWS Backup Vault Lock: ni el root puede borrarlos durante el periodo de retención. Mejora futura: copia a otra cuenta.
4. **¿Cómo saben que lo restaurado es lo original?** Hashes SHA-256 por registro contra el manifiesto inmutable y cadena de hashes en la auditoría.
5. **¿Por qué no restaurar todo con PITR siempre?** PITR crea una tabla nueva, tarda minutos y descarta los cambios legítimos posteriores. La reversión por eventos es quirúrgica.
6. **¿Qué pasa si el Grinch desactiva Streams o la Lambda?** IAM con mínimo privilegio, CloudTrail + alarma ante `UpdateTable`/`DeleteFunction`, y el verificador programado detecta igualmente las diferencias.
7. **¿Falsos positivos?** Las reglas salen del dataset, la firma HMAC es determinista y los cambios dudosos de baja severidad solo se marcan, no se revierten.
