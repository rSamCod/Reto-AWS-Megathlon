# 🎄 Navidad en la Nube: Taller del Polo Norte a prueba de Grinch

**MEGATHLON 2026 · Reto Cloud · AWS Student Builder Group at UCSG**

Aplicación web serverless en AWS para gestionar las solicitudes de regalos (destinatarios, regalos y estado de entrega). Está diseñada para **detectar, contener y revertir** la modificación indebida y la eliminación de registros, y para **demostrar criptográficamente** que la información recuperada es la original.

> **Idea central:** no restauramos "una foto vieja" del CSV, porque eso perdería las entregas legítimas posteriores. Restauramos **el último estado legítimo** de cada registro, y lo probamos con hashes SHA-256 contra un manifiesto inmutable.

- **Aplicación desplegada:** **https://navidad.daynetlabs.com** (respaldo: https://d1y5c574a5iclu.cloudfront.net)
- **Región:** `us-east-1`
- **Infraestructura como código:** [`template.yaml`](template.yaml) (AWS SAM, un solo comando)

---

## 1. Arquitectura

```mermaid
flowchart LR
  U[Elfos / Santa<br/>navegador] -->|HTTPS| CF[CloudFront]
  CF --> S3W[S3 privado<br/>sitio web]
  U -->|x-clave| API[API Gateway HTTP API<br/>throttling]
  API --> LAPI[Lambda API<br/>CRUD firmado HMAC]
  API --> LG[Lambda Simulador Grinch<br/>sin acceso a la clave]
  LAPI --> SM[Secrets Manager<br/>clave HMAC]
  LAPI --> DDB[(DynamoDB Solicitudes<br/>PITR + deletion protection)]
  LG -. ataque directo .-> DDB
  CLI[Grinch real<br/>consola / AWS CLI] -. ataque directo .-> DDB
  DDB -->|Streams NEW_AND_OLD| GU[Lambda Guardián]
  GU --> AUD[(DynamoDB Auditoría<br/>append-only, hash encadenado)]
  GU --> INC[(DynamoDB Incidentes)]
  GU --> SNS[SNS: correo de alerta]
  GU -->|auto-reparación| DDB
  LAPI -->|rebobinar / restaurar| DDB
  LAPI --> BR[Amazon Bedrock<br/>agente Elfo Forense<br/>e informe]
  EB[EventBridge Scheduler<br/>cada 5 min] --> VER[Lambda Verificador]
  VER --> CW[CloudWatch<br/>métricas, alarma, dashboard]
  CW --> SNS
  LAPI --> S3E[S3 Object Lock<br/>manifiesto SHA-256 + línea base]
  BK[AWS Backup<br/>bóveda con Vault Lock] --> DDB
```

### Servicios de AWS y su función

| Servicio | Función en la solución | Por qué este servicio |
|---|---|---|
| **S3 + CloudFront (OAC)** | Hospeda la web (bucket privado, HTTPS) | Sin servidores, HTTPS gratis, el bucket no es público |
| **API Gateway (HTTP API)** | Expone la API con CORS y *throttling* (25 req/s, ráfaga 50) | Frena ataques masivos por la API; más barato y rápido que REST API |
| **Lambda: API** | CRUD; **firma HMAC** cada escritura legítima; valida reglas de negocio; borrado **lógico** | Lógica sin servidores, paga por uso |
| **Secrets Manager** | Guarda la clave HMAC (generada por CloudFormation, nadie la ve) y las claves de los roles Elfo/Santa (fuera de las variables de entorno) | El Grinch con acceso a DynamoDB **no puede** firmar |
| **DynamoDB `Solicitudes`** | Fuente de verdad. **PITR** (35 días, al segundo), **deletion protection**, **Streams** | Streams captura *toda* escritura, venga de donde venga |
| **DynamoDB Streams → Lambda Guardián** | Clasifica cada cambio (firma + reglas), audita, alerta y auto-repara | Detección en ~1 s sin depender de que el atacante use la app |
| **DynamoDB `Auditoría`** | Historial inmutable con imagen anterior/nueva y **hash encadenado por registro** | Base de la restauración granular; se detecta si se manipula el historial |
| **DynamoDB `Incidentes`** | Agrupa los eventos de un ataque (ventana de 2 min); guarda MTTD/MTTR e informe | Permite "rebobinar" un ataque completo |
| **S3 con Object Lock** | Manifiesto SHA-256 (por registro + raíz) y línea base, en modo WORM | Prueba de integridad que ni un administrador puede alterar |
| **EventBridge Scheduler + Lambda Verificador** | Cada 5 min recalcula firmas y hashes y publica métricas | Red de seguridad si alguien desactivara el Guardián |
| **CloudWatch** | Métricas `EventosMaliciosos`, `RegistrosComprometidos`, `IntegridadPct`, alarmas y dashboard | Observabilidad y alertas sin código extra (EMF) |
| **SNS** | Correo de alerta inmediato a Santa | Notificación desacoplada |
| **SES** | "Carta del Guardián": correo HTML navideño con la guirnalda de luces, cifras del incidente, eventos y botón al Centro anti-Grinch (`src/lib/correo.mjs`). Sale desde un remitente del dominio propio verificado con DKIM (`REMITENTE=guardian@navidad.daynetlabs.com`). Si SES no puede enviar, la alerta sale por SNS en texto plano | Alerta clara para personas no técnicas, con respaldo automático |
| **AWS Backup** | Plan diario + backup bajo demanda en una bóveda con **Vault Lock** | Recuperación ante destrucción total, protegida contra borrado |
| **Amazon Bedrock (Claude)** | **Agente "Elfo Forense"** (Converse API con *tool use*, Claude Sonnet 4.6): investiga por su cuenta con 7 herramientas de solo lectura sobre DynamoDB, la auditoría encadenada y la línea base de S3, cita los registros y propone restauraciones que Santa aprueba. También redacta el informe del incidente (Claude Haiku 4.5) | Responde preguntas de Santa con evidencias verificables, sin que nadie escriba consultas |
| **ACM** (opcional) | Certificado TLS del dominio propio en CloudFront | Gratuito y con renovación automática |
| **IAM** | Mínimo privilegio por función: la auditoría es *append-only* (nadie tiene Update/Delete sobre ella), la API no puede borrar evidencias de S3, Bedrock limitado a modelos de Anthropic y el simulador del Grinch **no** puede leer la clave de firma | Demuestra el modelo de amenaza |
| **CloudFront (cabeceras de seguridad)** | CSP, HSTS, X-Frame-Options DENY, nosniff y Permissions-Policy en cada respuesta de la web | Bloquea scripts inyectados y el *clickjacking* |
| **X-Ray** | Trazas de todas las Lambdas | Diagnóstico |

---

### Seguridad de la aplicación
- **Claves de rol en Secrets Manager**, comparadas en tiempo constante. Una clave incorrecta recibe `401` con retardo (freno a la fuerza bruta) y la métrica `ClaveInvalida` en CloudWatch.
- **CORS cerrado** a la web propia (CloudFront / dominio) en lugar de `*`.
- **Validación de entrada:** nombres solo con letras (bloquea HTML/scripts), cuerpo máximo 8 KB, reglas de negocio en cada escritura.
- **Errores sin detalles internos:** el cliente recibe una referencia; el detalle queda en CloudWatch Logs.
- **En el navegador** la clave vive solo en `sessionStorage` (se borra al cerrar la pestaña) y todo texto se escapa antes de mostrarse.

## 2. Cómo responde al sabotaje

### 2.1 Detección: ¿cómo sabemos que fue el Grinch?
1. **Firma de elfo (HMAC-SHA256).** Cada escritura que pasa por la API se firma con una clave que solo vive en Secrets Manager. La firma cubre los 10 campos de negocio, la versión, el actor, la hora, el borrado lógico y el origen.
   - Si alguien cambia un campo desde la consola o la CLI, la firma ya no coincide → **modificación indebida**.
   - Copiar la firma de otro registro no sirve (incluye el ID).
   - Reinyectar una versión antigua firmada tampoco (la versión debe avanzar) → **replay**.
2. **La app nunca borra físicamente.** Usa un borrado lógico firmado. Por eso cualquier `DeleteItem` real es, por definición, un ataque → **eliminación indebida**.
3. **Inyección:** un registro nuevo sin firma.
4. **Registros canario** (`NAV-9001…9003`): señuelos que ningún elfo usa. Si alguien los toca, alerta **crítica**: alguien está explorando la base.
5. **Reglas de negocio aprendidas del dataset:** ciudad ↔ país (44 ciudades, 12 países), cantidad 1-3, rango de edad por regalo, estados que solo avanzan (`Pendiente → En preparación → Listo para envío → Enviado → Entregado`) y "Entregado" inmodificable.
   - La API las usa para **prevenir** (rechaza el cambio).
   - El Guardián las usa para **detectar** cambios firmados pero sospechosos, por ejemplo con credenciales de elfo robadas.

### 2.2 Recuperación en tres niveles

| Nivel | Escenario | Mecanismo | Tiempo | Demo |
|---|---|---|---|---|
| 1. Registro | Un registro alterado | "Restaurar último estado legítimo" (auditoría → línea base S3) | < 1 s | En vivo |
| 2. Incidente | Ataque masivo (N cambios/borrados) | **Auto-reparación** del Guardián o botón **"Rebobinar incidente"** | Segundos | En vivo |
| 3. Desastre | Tabla destruida o corrupta | **PITR** a tabla nueva / **AWS Backup** | Minutos | Evidencia grabada (`scripts/evidencia-pitr.sh`) |

### 2.3 Comprobación de integridad
- Al cargar los datos se genera `manifest.json`: SHA-256 de cada registro (JSON canónico) y un **hash raíz** del conjunto. Se guarda en **S3 con Object Lock**.
- El verificador recalcula todo y clasifica cada registro: idéntico al original, cambio legítimo firmado, alterado, eliminado, inyectado o canario.
- **Prueba final:** después de recuperar, *hash raíz recalculado = hash raíz del manifiesto*. Si coinciden, los 1000 registros son bit a bit los originales.

---

## 3. Funcionalidad adicional: "Escudo anti-Grinch"
Responde a la pregunta del reto: *¿qué pasa cuando el Grinch vuelva a intentarlo?*
1. **Guardián con auto-reparación:** se pasa de *recuperar* a *autocurarse*. Se puede activar o desactivar desde la web; desactivada, queda en modo forense y un humano decide.
2. **Firma de elfo HMAC + borrado lógico:** detección casi sin falsos positivos, incluso de ataques hechos fuera de la app.
3. **Registros canario:** alerta temprana de reconocimiento.
4. **Rebobinar incidente:** revierte un ataque completo con un clic y muestra el antes/después.
5. **Simulador del Grinch:** *chaos engineering* controlado. Permite practicar la respuesta y muestra el comando de AWS CLI equivalente a cada acción.
6. **Agente Elfo Forense (Amazon Bedrock con *tool use*):** en el Centro anti-Grinch, Santa o un elfo preguntan en lenguaje natural ("¿qué hizo el Grinch en el último ataque?", "¿queda algo alterado?", "¿a qué niños menores de 8 años afectó?"). El agente (`src/lib/agente.mjs`, Claude Sonnet 4.6 por la Converse API) decide qué investigar y llama herramientas en paralelo:

   | Herramienta | Qué consulta |
   |---|---|
   | `listar_incidentes` · `ver_incidente` | Incidentes del Guardián y qué campos cambió el atacante |
   | `historial_registro` | Cadena de auditoría SHA-256 de una solicitud y si algún eslabón fue manipulado |
   | `estado_actual` | Firma HMAC y diferencias con la línea base de S3 Object Lock |
   | `buscar_solicitudes` | Filtros por país, ciudad, edad, estado, regalo o firma inválida |
   | `verificar_integridad` | Verificación completa contra el manifiesto SHA-256 |
   | `proponer_restauracion` | Prepara la reparación; **no la ejecuta**: Santa la aprueba con un clic |

   La web muestra cada paso de la investigación, la respuesta con los IDs citados (al hacer clic se abre su historial) y, si hay propuesta, el botón de aprobación. Medido en vivo: 3 a 4 rondas, 7 a 11 s. El agente solo tiene permisos de lectura, trata el contenido de los registros como datos (un nombre con instrucciones se reporta como intento de inyección) y requiere clave de Elfo o Santa. Si Sonnet no está disponible, usa Haiku 4.5.
7. **Informe forense con Amazon Bedrock:** informe del incidente para Santa (impacto por país, detección, acciones, recomendaciones). Usa Claude Haiku 4.5. Si Bedrock no responde (sin acceso al modelo o límite de cuota), la API genera el mismo informe con una plantilla local y lo indica en pantalla: la IA nunca bloquea la recuperación.
8. **Panel de salud y métricas:** MTTD y MTTR por incidente, integridad %, dashboard de CloudWatch.

---

## 4. Despliegue (desde AWS CloudShell, sin instalar nada)

```bash
git clone https://github.com/rSamCod/Reto-AWS-Megathlon.git
cd Reto-AWS-Megathlon
ALERT_EMAIL=correo@ejemplo.com bash scripts/desplegar.sh
```
El script:
1. Ejecuta las pruebas de la lógica de detección.
2. Despliega la plantilla SAM.
3. Publica la web en S3.
4. Carga los 1000 registros firmados y genera el manifiesto.
5. Lanza un backup bajo demanda (AWS Backup y backup nativo).

Al terminar muestra la URL y las claves de **Elfo** y **Santa**. Las claves se guardan en `~/.navidad-claves` y **no se suben a git**. Hay que **confirmar la suscripción SNS** en el correo.

### Dominio propio (opcional, DNS en Cloudflare)
Para usar `navidad.sudominio.com` en lugar de la URL de CloudFront:
1. `DOMINIO=navidad.sudominio.com bash scripts/certificado.sh`: pide un certificado TLS gratuito en **AWS Certificate Manager** y muestra el CNAME de validación que hay que crear en Cloudflare.
2. `bash scripts/desplegar.sh`: CloudFront queda con el alias y el certificado.
3. En Cloudflare: `CNAME navidad → dxxxx.cloudfront.net`, con **DNS only (nube gris)**, para que el tráfico lo sirva AWS de extremo a extremo.

Detalle y justificación en [docs/BITACORA.md](docs/BITACORA.md#6-dominio-propio-con-cloudflare-en-lugar-de-la-url-genérica-de-cloudfront).

Otros scripts:
- `node scripts/probar-logica.mjs`: 19 pruebas de la lógica de detección (sin AWS).
- `bash scripts/ataque-cli.sh`: ataque real con la AWS CLI, fuera de la app.
- `MINUTOS=10 bash scripts/evidencia-pitr.sh`: restaura con PITR a una tabla nueva y verifica su hash raíz contra el manifiesto.

### Estructura
```
template.yaml            Infraestructura completa (SAM/CloudFormation)
src/api.mjs              API: CRUD firmado, verificador, restauración, incidentes, Bedrock
src/guardian.mjs         Consumidor de DynamoDB Streams: detecta, audita, alerta, repara
src/grinch.mjs           Simulador de ataques (rol IAM sin acceso a la clave)
src/verificador.mjs      Verificación programada + métricas CloudWatch
src/lib/puro.mjs         Hash, firma HMAC, reglas y clasificación (probado localmente)
src/lib/aws.mjs          Auditoría encadenada, restauración, manifiesto, incidentes
web/                     Frontend estático (HTML + JS, sin dependencias)
scripts/                 Despliegue, pruebas y evidencias
docs/BITACORA.md         Registro de todo lo realizado y estado
docs/DEFENSA.md          Justificación de decisiones, guion de demo y preguntas del jurado
```

### API
| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| GET | `/solicitudes` | público | Lista con `firma_valida` por registro |
| POST / PUT / DELETE | `/solicitudes[/{id}]` | elfo | Crear / editar (control de versión) / borrado lógico, todo firmado |
| GET | `/solicitudes/{id}/historial` | público | Auditoría con verificación de la cadena |
| GET | `/verificar` | público | Verificación completa contra el manifiesto |
| POST | `/restaurar/{id}` · `/restaurar/todo` | santa | Restauración granular o total |
| GET | `/incidentes[/{id}]` | público | Incidentes y sus eventos |
| POST | `/incidentes/{id}/rebobinar` · `/informe` | santa | Revertir el incidente · informe con Bedrock |
| POST | `/agente` | elfo, santa | Pregunta al agente Elfo Forense (`{pregunta, conversacion}`) |
| PUT | `/config` | santa | Activa o desactiva la auto-reparación |
| POST | `/grinch/{modificar\|eliminar\|inyectar\|canario}` | santa | Simulador de ataques |
| POST | `/admin/reiniciar` | santa | Recarga el dataset firmado y regenera la línea base |

---

## 5. Costos
Todo es serverless y de pago por uso: con el volumen del reto, el costo es de centavos (estimado USD 0,10 a 0,50 por los dos días de vida de la app; detalle en `docs/BITACORA.md`) (sin cargos fijos salvo Secrets Manager, USD 0,40 al mes). Bedrock cobra por token: cerca de USD 0,01 por informe y USD 0,03 por pregunta al agente (unos 8.000 tokens de entrada y 600 de salida con Sonnet 4.6).

## 6. Limpieza
```bash
aws cloudformation delete-stack --stack-name navidad-en-la-nube
```
Las tablas tienen `DeletionPolicy: Retain` y *deletion protection*: se conservan a propósito, y hay que borrarlas manualmente. El bucket de evidencias tiene Object Lock en modo governance, con 1 día de retención.

## Equipo
<<Integrantes>>
