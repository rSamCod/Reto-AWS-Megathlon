# Bitácora del proyecto: Navidad en la Nube (MEGATHLON 2026)

Registro de lo que se hizo, en qué orden y por qué. Sirve para que todo el equipo entienda la solución y pueda defenderla.

- **Repositorio:** https://github.com/rSamCod/Reto-AWS-Megathlon
- **Entrega:** lunes 14/12/2026, 23:59 (UTC-5) · **Presentación:** 15/12/2026

---

## 1. Análisis inicial

### 1.1 Material del reto
- **Enunciado y guía** (`Guia_competidores_MEGATHLON_2026.pdf`, no se sube al repo):
  - Aplicación web desplegada en AWS.
  - Responder a la **modificación indebida** y a la **eliminación** de registros.
  - Recuperar los datos **sin reconstruirlos a mano** y **comprobar su integridad**.
  - Funcionalidad adicional con AWS.
  - Entregar repo con README y URL antes de las 23:59. Cualquier commit posterior resta 5 puntos.
- **Dataset** (`dataset_navidad_2026.csv`), verificado registro por registro:
  - 1000 solicitudes, 10 columnas, sin vacíos ni IDs duplicados (`NAV-0001…NAV-1000`).
  - 12 países y 44 ciudades; cada ciudad pertenece a un solo país.
  - 28 regalos, cada uno con un rango de edad fijo (p. ej. Sonajero 1-2, Tableta 12-17).
  - Cantidad: solo 1, 2 o 3. Fechas entre el 01/11 y el 13/12/2026.
  - Estados: Pendiente 250 · En preparación 300 · Listo para envío 250 · Enviado 150 · Entregado 50.
  - **Uso:** estas propiedades se convirtieron en las **reglas de negocio** que validan los cambios y detectan sabotajes.

### 1.2 Revisión del plan original (`PLAN.md`)
El plan era correcto en lo conceptual. Se corrigieron estos fallos técnicos antes de programar:

| Problema detectado en el plan | Solución aplicada |
|---|---|
| El auto-revert del Guardián se volvería a disparar con sus propias escrituras (bucle) | Las restauraciones van firmadas con `origen=restauracion` y una versión mayor; el Guardián las reconoce como legítimas |
| La firma HMAC no sirve para detectar borrados (un REMOVE no trae imagen nueva) | La app usa **borrado lógico firmado**; cualquier borrado físico es un ataque |
| La carga inicial sin firma dispararía 1000 falsas alarmas | La carga inicial se **firma** (`origen=seed`) |
| Un verificador que compare contra el CSV marcaría como "alterados" los cambios legítimos | El verificador comprueba **firmas** y distingue "idéntico al original" de "cambio legítimo firmado" |
| Una cadena de hashes global se rompe con Streams en paralelo | Cadena de hashes **por registro** (Streams garantiza el orden por clave) |
| Los canarios descuadran el conteo de 1000 | Se excluyen del conteo y de la vista de los elfos; se verifican aparte |
| Object Lock y Vault Lock en modo compliance son irreversibles | Modo **governance** con 1 día de retención (compliance en producción) |
| El backup "diario" no existiría antes de la demo | Backup **bajo demanda** en cada despliegue |
| La API no permitía crear solicitudes | Se agregó el **alta** al CRUD |

### 1.3 Verificación de la cuenta AWS (en el navegador y en CloudShell)
| Punto | Resultado |
|---|---|
| Identidad | Usuario **root** de la cuenta `743191620308` |
| Plan | **Pagado (PAID)**, activo, con **USD 142,71 en créditos** |
| Región | `us-east-1` |
| Restricciones | Ninguna: no es AWS Academy, así que todos los servicios están disponibles |
| Bedrock | Modelos de Anthropic disponibles; se eligió **`us.anthropic.claude-haiku-4-5`** (Haiku 5.5 figura en el catálogo pero la cuenta no tiene acceso: se comprobó con `converse`) |
| CloudShell | AWS CLI, **SAM CLI 1.171** y **Node 24** ya instalados |
| Equipo local | Node y Git sí; AWS CLI no (no hace falta: se despliega desde CloudShell) |

Recomendación de seguridad: activar MFA en el root y no crear claves de acceso de root. El despliegue desde CloudShell usa la sesión de la consola, sin claves.

---

## 2. Decisiones de ejecución (cómo hacerlo rápido y bien)
1. **Todo como código con AWS SAM:** una plantilla (`template.yaml`) crea toda la arquitectura con un comando. Es reproducible y suma en el criterio de arquitectura.
2. **Despliegue desde CloudShell clonando el repo de GitHub:** no hacen falta claves de acceso, y el repo es también la entrega.
3. **Frontend sin frameworks** (HTML + JS): sin paso de compilación, menos riesgo de fallos.
4. **Lambdas en Node.js 22 (arm64)** sin dependencias externas: el SDK de AWS v3 viene incluido en el runtime.
5. **Roles con clave (Elfo/Santa)** en lugar de Cognito, por tiempo. Cognito queda documentado como mejora inmediata.
6. **Simulador de ataques en la web**: así la demo no depende de escribir comandos, pero cada acción muestra el **comando de AWS CLI equivalente** para que el jurado vea exactamente qué se ejecuta.

La justificación completa de cada decisión, el guion de demo y las respuestas al jurado están en [`DEFENSA.md`](DEFENSA.md).

---

## 3. Lo que se construyó

### 3.1 Infraestructura (`template.yaml`)
| Recurso | Configuración clave |
|---|---|
| DynamoDB `Solicitudes` | On-demand, **PITR**, **deletion protection**, **Streams NEW_AND_OLD_IMAGES**, `Retain` |
| DynamoDB `Auditoria` | PK registro + SK `hora#secuencia`; GSI `porIncidente`; PITR; deletion protection |
| DynamoDB `Incidentes` y `Config` | Agrupación de ataques; interruptor de auto-reparación y ventana de mantenimiento |
| Secrets Manager | Clave HMAC de 48 caracteres generada por CloudFormation (nadie la conoce) |
| S3 `Evidencias` | **Object Lock** (governance, 1 día), versionado, cifrado, sin acceso público |
| SNS | Tema de alertas con suscripción por correo |
| API Gateway HTTP API | CORS, *throttling* 25 req/s (ráfaga 50) |
| Lambda `ApiFunction` | CRUD firmado, verificación, restauración, incidentes, Bedrock |
| Lambda `GuardianFunction` | Disparada por Streams (lotes de 100, reintentos, bisección de lotes con error) |
| Lambda `GrinchFunction` | Simulador; su rol IAM **solo** puede tocar la tabla, **sin acceso al secreto** |
| Lambda `VerificadorFunction` | EventBridge Scheduler cada 5 min; publica métricas |
| CloudWatch | Alarmas `RegistrosComprometidos` (→ SNS) y `EventosMaliciosos`, dashboard "salud de la Navidad" |
| AWS Backup | Bóveda con **Vault Lock**, plan diario (retención 7 días), rol de servicio |
| S3 web + CloudFront | Bucket privado con **OAC**, HTTPS, caché desactivada (la demo siempre muestra lo último) |
| ACM + dominio propio | Opcional: certificado TLS y alias en CloudFront para el subdominio de Cloudflare (sección 5) |
| X-Ray | Trazas en todas las Lambdas |

### 3.2 Código
| Archivo | Qué hace |
|---|---|
| `src/lib/puro.mjs` | Hash SHA-256 canónico, firma HMAC, reglas de negocio aprendidas del dataset, clasificación de cada evento, hash raíz, hash encadenado. **Sin AWS**: se prueba localmente |
| `src/lib/aws.mjs` | Auditoría encadenada, último estado legítimo, restauración, verificador, manifiesto en S3, incidentes, SNS, métricas |
| `src/guardian.mjs` | Procesa Streams: clasifica → audita → abre o actualiza el incidente → auto-repara → alerta |
| `src/api.mjs` | Rutas de la API (ver README), validación de reglas, control optimista de versión, informe con Bedrock (con un respaldo de plantilla si Bedrock fallara) |
| `src/grinch.mjs` | Ataques: modificar 8, eliminar 30, inyectar, tocar canario; devuelve el comando de CLI equivalente |
| `src/verificador.mjs` | Verificación programada y métricas |
| `web/` | Panel, gestión de solicitudes (crear, editar, borrar, historial), Centro anti-Grinch (simulador, flujo animado, incidentes, rebobinar, informe IA), Integridad (verificar, restaurar todo, evidencia de Object Lock, reiniciar demo) |
| `scripts/desplegar.sh` | Pruebas → `sam deploy` → web a S3 → carga firmada → backup bajo demanda; muestra la URL y las claves |
| `scripts/certificado.sh` | Pide el certificado ACM para el dominio propio y muestra el registro a crear en Cloudflare |
| `scripts/ataque-cli.sh` | Ataque real con la AWS CLI (evidencia de que no depende del simulador) |
| `scripts/evidencia-pitr.sh` + `hash-tabla.mjs` | Restauración PITR a una tabla nueva y comprobación de su hash raíz contra el manifiesto |
| `scripts/probar-logica.mjs` | 19 pruebas automáticas de la lógica de detección |

### 3.3 Verificaciones realizadas
- `node scripts/probar-logica.mjs` → **19/19 pruebas superadas**, en el equipo local y en CloudShell. Cubren:
  - Los 1000 registros cumplen las reglas.
  - La firma se invalida al cambiar un campo o copiarla a otro registro.
  - Se detectan modificación, borrado, inyección, canario y *replay*.
  - Los cambios legítimos no generan alertas y el Guardián no entra en bucle.
  - El hash raíz vuelve a coincidir tras restaurar.
  - La cadena de auditoría detecta manipulación.
- `sam validate --lint` en CloudShell → **plantilla válida**. Se corrigieron las advertencias W3011.
- Sintaxis de todos los `.mjs` y scripts `.sh` revisada (`node --check`, `bash -n`).

### 3.4 Historial de commits
| Commit | Descripción |
|---|---|
| `ec93eeb` | Infraestructura SAM, Guardián, simulador, web y documentación de defensa |
| `eacc912` | Finales de línea LF (para que los scripts funcionen en CloudShell) |
| `1f180a5` | `UpdateReplacePolicy` en los recursos retenidos (lint) |
| `420582b` | Bedrock: Claude Haiku 5.5 por defecto |
| `df0dba7` | Dominio propio (ACM + CloudFront + Cloudflare), bitácora, carga inicial más robusta |
| `c83af6a` | `desplegar.sh`: no enviar parámetros vacíos a SAM (falló el primer intento) |
| `8c90930` | API: responder al *preflight* CORS (OPTIONS) en la ruta proxy (detectado al probar la web) |
| `a6ed8a0` | Bedrock con Claude Haiku 4.5; URL pública en el README; bitácora del despliegue |
| `ed7eec6` | Permiso `s3:GetObjectRetention` para mostrar el bloqueo de Object Lock |
| `fa0ba97` | `desplegar.sh` pasa siempre `BedrockModelId` |
| `7d89b40` | Bitácora: prueba de punta a punta en producción y estado de Bedrock |
| `3768227` | Web: rediseño navideño (árbol de integridad, aurora reactiva, nieve) |
| `ee5774b` | Web: informe de Bedrock en Markdown seguro; bitácora del rediseño |

---

## 4. Despliegue realizado (14/12/2026)

| Elemento | Valor |
|---|---|
| Stack CloudFormation | `navidad-en-la-nube` (us-east-1), creado 17:28-17:32 (UTC-5) |
| Web | **https://navidad.daynetlabs.com** · respaldo `https://d1y5c574a5iclu.cloudfront.net` |
| API | `https://2vw6rcuqq9.execute-api.us-east-1.amazonaws.com` |
| CloudFront | Distribución `E3UAGW9D95WJ8Y` |
| Certificado ACM | `navidad.daynetlabs.com`, estado **ISSUED** |
| Carga inicial | 1003 registros firmados (1000 + 3 canarios) en 2,2 s; manifiesto en S3 Object Lock |
| Hash raíz del manifiesto | `f113940020b231c8b85836cdcad6c7de3449b4e488ed27cd893096bb924517bc` |
| Backups | Trabajo de AWS Backup y backup nativo de DynamoDB lanzados tras la carga |
| Alertas SNS | `samuel.rodriguez214a@gmail.com` (hay que confirmar la suscripción) |
| Claves Elfo / Santa | En `~/.navidad-claves` de CloudShell (no se suben a git) |

**Registros creados en Cloudflare (`daynetlabs.com`, ambos en DNS only):**
| Nombre | Tipo | Destino | Para qué |
|---|---|---|---|
| `_3d7a8d19c35fe781aef84d19c746cd7a.navidad` | CNAME | `_32982b7f95d6909d3efc1bb087d5385c.wzccmgtwzk.acm-validations.aws` | Validar y renovar el certificado ACM |
| `navidad` | CNAME | `d1y5c574a5iclu.cloudfront.net` | Servir la web con el dominio propio |

No se modificó ningún registro existente (`api`, `app` y `mail` siguen apuntando a Azure).

**Correo de alertas:** se descartó `alertas@mail.daynetlabs.com` porque `mail.daynetlabs.com` solo está configurado para **enviar** correo (Azure Communication Services: SPF y DKIM) y no tiene MX, así que no podría recibir la confirmación de SNS. Activar la recepción ahí habría añadido un segundo SPF y podía romper el envío de Azure.

**Incidencias durante el despliegue:**
1. SAM rechaza parámetros vacíos (`DominioWeb=`) → el script solo envía los del dominio cuando existen.
2. CORS: la ruta `ANY /{proxy+}` también recibe las peticiones OPTIONS del navegador y la Lambda respondía 404 → la API responde 204 al *preflight*.
3. La pestaña de evidencias mostraba "Bloqueo: —": `HeadObject` solo devuelve el modo y la fecha de Object Lock si el rol tiene `s3:GetObjectRetention` → permiso añadido. Ahora se ve **GOVERNANCE hasta el 15/12/2026 17:32**.
4. Bedrock: `claude-haiku-5-5` aparece en el catálogo pero la cuenta no tiene acceso (`AccessDeniedException`) → se cambió a **Claude Haiku 4.5**. Además, CloudFormation reutilizaba el valor anterior del parámetro, así que `desplegar.sh` ahora pasa `BedrockModelId` siempre.
5. Bedrock exige además el **formulario de caso de uso de Anthropic** a nivel de cuenta (`ResourceNotFoundException: Model use case details have not been submitted`). Mientras no se envíe, el informe se genera con la **plantilla local** y la pantalla lo indica ("Plantilla local (Bedrock no disponible…)"). Es el comportamiento diseñado: la IA es un complemento y nunca bloquea la recuperación.

6. **Bedrock activado (14/12, ~17:55):** se envió el formulario de caso de uso de Anthropic con los datos aprobados por el equipo (empresa: AWS Student Builder Group UCSG, equipo MEGATHLON 2026; industria: Education; usuarios internos; proyecto académico con datos sintéticos). Unos 10 minutos después, Claude Haiku 4.5 respondió y el informe del incidente `INC-20261214-223929` se generó con **Amazon Bedrock**.

### Rediseño del frontend (14/12, noche)
| Decisión | Por qué |
|---|---|
| **Árbol de integridad**: 1000 luces, una por solicitud (NAV-0001 en la punta, NAV-1000 en la base); la estrella son los 3 canarios | Convierte la integridad en algo que se ve de un vistazo en la demo: luz roja = firma inválida, luz apagada = borrada. No es decoración: se pinta con los datos reales de `/solicitudes` y `/verificar` |
| Al recuperar, las luces se reencienden en una ola de abajo hacia arriba y el cielo destella | Es el momento "wow" y, a la vez, la prueba visual de que la restauración funcionó |
| Aurora boreal que pasa a lima y rojo y cinta de alerta mientras haya un ataque | El estado de seguridad se percibe aunque nadie lea los números |
| Lima "Grinch" (`#B7D433`) solo para lo que hace el atacante (botones de ataque, terminal) | El color dice quién actúa: dorado = acciones de Santa, aurora = íntegro, arándano = comprometido |
| *IM Fell English* para títulos (libro de registro de Santa) y *Atkinson Hyperlegible* para datos | Personalidad navideña sin sacrificar legibilidad en un proyector |
| Canvas con *sprites* pre-renderizados y `prefers-reduced-motion` | 1000 luces a 60 fps sin librerías; quien desactiva animaciones ve el árbol estático |
| Informe de Bedrock renderizado como Markdown seguro (se escapa el HTML antes de dar formato) | El texto generado por IA nunca puede inyectar HTML en la página |

### Prueba de punta a punta en producción (14/12/2026, ~17:36-17:40 UTC-5)
| Paso | Resultado |
|---|---|
| Verificación inicial | 1000/1000 íntegros, 3/3 canarios intactos, hash raíz = manifiesto, **INTEGRO 100 %** |
| Ataque "modificar 8" con auto-reparación | Incidente `INC-20261214-223651`: 8 eventos, 8 reparados, **MTTD 1,6 s · MTTR 1,0 s**; verificación posterior INTEGRO 100 % |
| Modo forense (auto-reparación apagada) + eliminar 30 + inyectar 1 + tocar canario | `INC-20261214-223929` severidad **crítica**: 30 eliminados, 1 inyectado, canario NAV-9001 comprometido; integridad **97 %**, hash raíz **no coincide** |
| "Rebobinar incidente" | 32 registros restaurados en **1,2 s** |
| Verificación final | **INTEGRO 100 %**, 3/3 canarios, hash raíz vuelve a coincidir con el manifiesto |
| Informe forense | Generado (plantilla local; Bedrock pendiente del formulario de Anthropic) |
| Web en `https://navidad.daynetlabs.com` | Carga por HTTPS con el certificado ACM; panel, incidentes y evidencias muestran los datos reales |

### Costos reales (consultado el 14/12 en Billing)
- Factura estimada de diciembre: **USD 0,00** (los créditos de la cuenta, USD 142,71, cubren el consumo). El uso del día tarda hasta 24 h en aparecer.
- Estimación para los 2 días que vive la app: **USD 0,10 a 0,50**. Único cargo fijo: Secrets Manager (USD 0,40/mes, prorrateado por horas ≈ USD 0,03). DynamoDB, Lambda, API Gateway, CloudFront, S3, SNS, EventBridge y CloudWatch quedan en céntimos o dentro de la capa gratuita. Bedrock ≈ USD 0,01 por informe.

### Limpieza después de la presentación (no antes del 15/12 17:32, cuando vence Object Lock)
`delete-stack` **no** borra lo que se protegió a propósito contra el Grinch:
1. Tablas DynamoDB (`Retain` + *deletion protection*): quitar la protección y borrarlas.
2. Bucket de evidencias (Object Lock GOVERNANCE hasta el 15/12 17:32): vaciar versiones y borrar.
3. Bóveda de AWS Backup: los puntos de recuperación caducan a los 7 días (o borrarlos pasado 1 día) y luego la bóveda.
4. Backups nativos de DynamoDB creados por cada despliegue (6).
5. Bucket `aws-sam-cli-managed-default`, certificado ACM (gratis) y los dos CNAME de Cloudflare (`navidad` y el de validación).

### Claves de la demo
Las claves Elfo y Santa se generaron en el primer despliegue y viven solo en `~/.navidad-claves` de CloudShell (fuera de git). El equipo las tiene por chat. Para verlas: `cat ~/.navidad-claves`.

## 5. Estado y pendientes
| Pendiente | Responsable | Nota |
|---|---|---|
| Confirmar la suscripción SNS en el correo | Equipo | Si no, no llegan las alertas |
| Completar `<<Integrantes>>` en el README | Equipo | Antes de las 23:30 |
| Ensayo completo de la demo y grabar el video plan B | Equipo | Seguir `DEFENSA.md`; incluir un ataque real desde la web con la clave de Santa para ver el árbol |
| Grabar la evidencia de PITR (`scripts/evidencia-pitr.sh`) | Equipo | Tarda minutos; video acelerado |
| **Último commit antes de las 23:30** y no tocar el repo después | Todos | Un commit posterior resta 5 puntos |

---

## 6. Dominio propio con Cloudflare (en lugar de la URL genérica de CloudFront)

**Sí se puede.** La URL `dxxxx.cloudfront.net` se reemplaza por un subdominio propio, por ejemplo `navidad.sudominio.com`, manteniendo HTTPS. Cómo funciona:

```
Navegador → navidad.sudominio.com (DNS en Cloudflare, CNAME) → CloudFront (certificado ACM) → S3 privado
```

1. **Certificado TLS gratuito de AWS Certificate Manager (ACM)** en `us-east-1` (CloudFront lo exige en esa región). Se valida por DNS con un registro CNAME en Cloudflare:
   ```bash
   DOMINIO=navidad.sudominio.com bash scripts/certificado.sh
   ```
   El script muestra el CNAME de validación y espera a que ACM emita el certificado (1-5 minutos después de crear el registro).
2. **Desplegar** con el dominio. El script recuerda el dominio y el certificado:
   ```bash
   ALERT_EMAIL=correo@dominio bash scripts/desplegar.sh
   ```
3. **En Cloudflare**, crear el registro que indica el script al final:
   `CNAME  navidad  →  dxxxx.cloudfront.net`, con proxy **DNS only (nube gris)**.

**¿Por qué "DNS only" y no el proxy naranja de Cloudflare?** Con el proxy activo, Cloudflare termina el TLS y vuelve a conectarse a CloudFront. Eso añade un segundo CDN, complica los certificados y los encabezados, y saca a AWS del camino del tráfico. Con "DNS only", **AWS sirve todo** (CloudFront + ACM): es la arquitectura que se defiende ante el jurado y suma un servicio más (ACM). Cloudflare solo resuelve el nombre.

**Solo la web usa el dominio.** La API sigue en la URL de API Gateway: el usuario no la ve, porque solo la usa el JavaScript de la página.
