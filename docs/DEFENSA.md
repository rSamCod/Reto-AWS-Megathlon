# Defensa técnica: decisiones, guion de demo y preguntas del jurado

Cada decisión tiene tres partes: **qué elegimos**, **por qué** (frente a la alternativa) y **cómo se demuestra** en la demo.

---

## 1. Decisiones de arquitectura

### D1. Serverless (Lambda + DynamoDB + API Gateway), no servidores (EC2/RDS)
- **Por qué:** no hay servidores que parchear (menos superficie de ataque), se paga por uso (centavos en el reto) y escala solo en Navidad. Además, DynamoDB trae de serie las tres piezas de la recuperación: **Streams**, **PITR** y **deletion protection**.
- **Alternativa descartada:** RDS. Tiene PITR, pero capturar cada cambio exige triggers o CDC adicionales, y tiene costo fijo.
- **Se demuestra:** la app funciona desde la URL de CloudFront. Toda la infraestructura está en `template.yaml`.

### D2. Detectar en la base de datos (Streams), no en la aplicación
- **Por qué:** el Grinch no va a usar nuestra app; entrará por la consola o la CLI con credenciales robadas. Un control dentro de la API no lo vería. **DynamoDB Streams registra toda escritura**, venga de donde venga.
- **Se demuestra:** el simulador escribe directo en DynamoDB, sin pasar por la API, y aun así el Guardián lo detecta en ~1 s. Como evidencia extra: `scripts/ataque-cli.sh` con la AWS CLI real.

### D3. Firma HMAC por registro (la "firma de elfo")
- **Por qué:** necesitamos distinguir *quién* escribió sin depender de reglas que pueden dar falsos positivos. La API firma con una clave en Secrets Manager. Quien no tenga la clave no puede producir una firma válida, aunque tenga permiso de escritura en DynamoDB.
- **Detalles que la hacen robusta:**
  - La firma incluye el ID, así que copiarla a otro registro no sirve.
  - Incluye la versión: reinyectar una versión vieja se detecta como *replay*.
  - La comparación es en tiempo constante (`timingSafeEqual`).
- **Mínimo privilegio:** el rol IAM del simulador del Grinch puede escribir en la tabla, pero **no** leer el secreto. Ese es exactamente el modelo de amenaza.
- **Se demuestra:** en la tabla, los registros atacados aparecen con ❌ "alterado". En el historial, el evento sale "no legítimo: firma_invalida".

### D4. Borrado lógico en la app → todo `DeleteItem` es sospechoso
- **Por qué:** si la app borrara físicamente, no podríamos distinguir un borrado legítimo de uno del Grinch, porque un evento REMOVE no trae firma nueva. Al borrar solo de forma lógica (`eliminado=true`, firmado), **cualquier borrado físico es un ataque por definición**. Además, el borrado legítimo también se puede deshacer.
- **Se demuestra:** "Eliminar 30 registros" → incidente con 30 `borrado_fisico_fuera_de_la_app`.

### D5. Restaurar el último estado legítimo, no la foto del CSV
- **Por qué:** si restauráramos el CSV original, perderíamos las entregas que los elfos avanzaron legítimamente después. La auditoría guarda cada imagen firmada; restauramos la **más reciente legítima**. Si no existiera, usamos la línea base inmutable de S3.
- **Se demuestra:**
  1. Un elfo avanza un estado (cambio legítimo).
  2. El Grinch lo retrocede.
  3. Se restaura al estado del elfo, no al del CSV.

### D6. Tres niveles de recuperación
- **Por qué:** cada escenario tiene su herramienta. PITR restaura a una tabla **nueva**, tarda minutos y descarta lo legítimo posterior. Usarlo para revertir 30 registros es excesivo. La reversión por eventos es quirúrgica (segundos) y PITR/Backup queda para la destrucción total.
- **Se demuestra:**
  - Niveles 1 y 2 en vivo.
  - Nivel 3 con el video de `scripts/evidencia-pitr.sh`: la tabla restaurada da el mismo hash raíz que el manifiesto.

### D7. Integridad verificable con SHA-256 + S3 Object Lock
- **Por qué:** "lo recuperamos" no basta, hay que **probar** que es lo original. El manifiesto guarda el hash de cada registro y un hash raíz. Está en S3 con **Object Lock**: ni con credenciales de administrador se puede sobrescribir o borrar durante la retención.
  - Usamos el modo governance en el reto para poder limpiar después; en producción sería compliance.
- **Se demuestra:** pestaña "Integridad": *raíz recalculada = raíz del manifiesto → ✅ COINCIDEN*.

### D8. Auditoría con hash encadenado por registro (no QLDB)
- **Por qué:** QLDB fue retirado por AWS (julio de 2025). Cada entrada de auditoría incluye el hash de la anterior del mismo registro. Si alguien edita o borra una entrada, la cadena se rompe y se ve en el historial.
- La cadena es **por registro** porque Streams garantiza el orden por clave, no global: una cadena global se rompería con varios shards en paralelo.
- **Se demuestra:** "Historial" de un registro → "Cadena de auditoría: ✅ íntegra" y un 🔗 por eslabón.

### D9. Auto-reparación configurable (auto vs. forense)
- **Por qué:** en un ataque masivo, segundos importan, así que el modo automático revierte solo. Pero a veces se quiere que un humano revise antes, por ejemplo para no "pelear" con un proceso legítimo mal configurado. Por eso es un interruptor.
- **Evitar bucles:** las restauraciones salen firmadas con `origen=restauracion` y una versión mayor. El Guardián las reconoce como legítimas y no reacciona otra vez (está cubierto por las pruebas).
- **Se demuestra:**
  - Ataque 1 con auto-reparación ON → se cura solo.
  - Ataque 2 con OFF → "Rebobinar incidente".

### D10. Defensa en profundidad
- **Prevención:** la API rechaza cambios inválidos (reglas de negocio, versión optimista, throttling).
- **Detección:** Guardián en tiempo real (Streams), verificador cada 5 min (EventBridge Scheduler), canarios y alarmas de CloudWatch.
- **Respuesta:** auto-reparación o rebobinado, más una alerta SNS.
- **Recuperación:** auditoría, línea base en S3, PITR y AWS Backup con Vault Lock.
- **Evidencia:** manifiesto inmutable, cadena de auditoría e informe forense con Bedrock.

### D11. Roles con clave (Elfo / Santa) en lugar de Cognito
- **Por qué:** prioridad de tiempo. El foco del reto es la integridad de los datos. Las claves viajan por HTTPS, viven en **Secrets Manager** (no en variables de entorno de Lambda) y se comparan en tiempo constante.
- **Endurecimiento:** una clave incorrecta recibe `401` con 400 ms de retardo y genera la métrica `ClaveInvalida`; API Gateway limita a 25 req/s. En el navegador la clave solo vive en `sessionStorage`.
- **Mejora inmediata:** Amazon Cognito con un autorizador JWT en API Gateway (grupos Santa/Elfo), sin cambiar el resto de la arquitectura.

### D12. Defensa en profundidad (si el Grinch entra por la web o roba una credencial)
- **IAM append-only:** ni la API ni el Guardián tienen `UpdateItem`/`DeleteItem` sobre la auditoría; la API no tiene `s3:DeleteObject` sobre las evidencias.
- **CloudFront** añade CSP (solo scripts propios), HSTS, `X-Frame-Options: DENY` y `nosniff`: un script inyectado no se ejecuta y la web no se puede incrustar.
- **CORS cerrado** a la web propia; **validación de entrada** (nombres solo con letras, cuerpo máximo 8 KB); errores 500 sin detalles internos.

### D13. Un agente de IA con herramientas, no un generador de texto
El informe de un solo prompt resume datos que le damos masticados. El **Elfo Forense** recibe herramientas y decide qué investigar: con la Converse API de Bedrock (*tool use*), Claude Sonnet 4.6 llama en paralelo a 7 funciones de solo lectura (incidentes, auditoría encadenada, firma HMAC, línea base de S3, búsqueda en DynamoDB, verificación) y responde citando IDs reales. Controles:
- **Mínimo privilegio:** ninguna herramienta escribe. `proponer_restauracion` solo prepara el plan; ejecutarlo exige el clic de Santa (*human in the loop*).
- **Contra la inyección de prompts:** el prompt de sistema declara que los resultados de las herramientas son datos. Si el Grinch escribe instrucciones en un nombre o regalo, el agente lo reporta como hallazgo en vez de obedecer.
- **Sin alucinar cifras:** cada número debe salir de una herramienta, y la web muestra qué consultó y cuánto tardó cada paso.
- **Tiempo acotado:** máximo 6 rondas y 21 s de presupuesto (la API HTTP corta a 30 s); si se acaba, responde con lo que encontró.
- **Costo:** unos USD 0,03 por pregunta; requiere clave de Elfo o Santa para que nadie lo use de forma anónima.
- **Respaldo:** si Sonnet 4.6 no está disponible usa Haiku 4.5; la recuperación nunca depende de la IA.

---

## 2. Guion de demo (4 minutos, 3 integrantes)

**Preparación (antes de entrar):**
- Pulsar "Reiniciar datos de la demo" y entrar con la clave de Santa.
- Tener la auto-reparación **ON** y la bandeja del correo abierta.
- Dejar abiertas las pestañas Panel, Centro anti-Grinch e Integridad, más el video de PITR.

| Tiempo | Quién | Qué se hace (clic) | Qué se dice (qué se está ejecutando) |
|---|---|---|---|
| 0:00–0:30 | A | Diagrama del README | "Serverless en AWS. La clave: detectamos en la base de datos con DynamoDB Streams, no en la app, porque el Grinch no usará nuestra app." |
| 0:30–1:00 | B | Panel → Solicitudes: filtrar por país y avanzar un estado | "Cada cambio pasa por API Gateway y Lambda, que valida reglas y **firma con HMAC** (la clave está en Secrets Manager). Fíjense en la columna Firma ✅." |
| 1:00–1:50 | C | Centro anti-Grinch → **Modificar 8 registros** (auto-reparación ON) | "Esta Lambda escribe **directo en DynamoDB**, sin la clave, como un atacante con credenciales robadas. Aquí está el comando CLI equivalente." Señalar cómo se ilumina el flujo: Streams → Guardián → auditoría/SNS → reparación → verificación. "Detectado en X ms, reparado en Y. Llegó el correo." |
| 1:50–2:50 | C | Apagar auto-reparación → **Eliminar 30 registros** → Ver eventos → **Rebobinar incidente** | "Modo forense: detecta y alerta, pero decide un humano. 30 borrados físicos: la app nunca borra físicamente, así que todo DeleteItem es ataque. Rebobinar: cada registro vuelve a su **último estado legítimo** desde la auditoría." |
| 2:50–3:20 | A | Integridad → **Verificar** | "Prueba de integridad: el hash SHA-256 raíz recalculado **coincide** con el manifiesto guardado en S3 con Object Lock. Los 1000 registros son idénticos al original." |
| 3:20–3:40 | B | Video de PITR (acelerado) | "Si destruyen la tabla: PITR, con granularidad de segundos, y AWS Backup en una bóveda bloqueada. La tabla restaurada da el mismo hash raíz." |
| 3:40–4:00 | A | **Informe forense (Bedrock)** | "Un paso por delante: el Guardián se autorrepara, los canarios avisan de exploración y Bedrock redacta el informe para Santa. Detectar, contener, recuperar y demostrar." |

**Plan B:** video completo de la demo grabado la noche anterior, por si falla la red.

---

## 3. Preguntas probables del jurado

1. **¿Por qué DynamoDB y no RDS?** Streams nativos para ver cada cambio, PITR al segundo, deletion protection y cero administración. En RDS habría que montar CDC o triggers.
2. **¿Qué pasa si el Grinch roba la clave de un elfo y usa la app?** El cambio sale firmado, pero pasa por las reglas: la API bloquea retrocesos de estado y cambios a "Entregado", y el Guardián marca los firmados sospechosos. Todo queda en la auditoría y se puede restaurar por registro. Mejora: Cognito con MFA y aprobación de dos personas (Step Functions) para cambios críticos.
3. **¿Y si roba credenciales de administrador de AWS y borra los backups?** El manifiesto está en S3 Object Lock y los backups en una bóveda con Vault Lock: no se pueden borrar durante la retención. En producción usaríamos modo compliance y copia a otra cuenta.
4. **¿Y si desactiva el Guardián o los Streams?** Tres respuestas:
   - El **verificador programado** (independiente) detecta igual las diferencias cada 5 min y dispara la alarma de CloudWatch.
   - La firma sigue inválida en el registro, así que la detección se puede hacer a posteriori.
   - En producción: SCP/IAM que niegue `UpdateTable`/`DeleteFunction` y alarma de CloudTrail.
5. **¿Cómo saben que lo restaurado es lo original?** Hash SHA-256 por registro contra el manifiesto inmutable, más el hash raíz de los 1000 registros. Si coinciden, son idénticos bit a bit.
6. **¿Qué RPO/RTO tienen?**
   - Niveles 1-2: **RPO ≈ 0**, porque Streams captura cada cambio, y RTO de segundos (se mide como MTTR en cada incidente).
   - Nivel 3: RPO de segundos (PITR) y RTO de minutos.
7. **¿Falsos positivos?** La firma es determinista: un cambio de la app siempre es válido y uno externo nunca lo es. Las reglas de negocio solo *marcan* los cambios firmados, no los revierten.
8. **¿Por qué no restaurar siempre con PITR?** Crea una tabla nueva, tarda minutos, la tabla restaurada no hereda Streams ni triggers, y descarta los cambios legítimos posteriores. La reversión por eventos es quirúrgica.
9. **¿Cuánto cuesta?** Centavos: todo es pago por uso. Lo único fijo es Secrets Manager (USD 0,40 al mes).
10. **¿Qué es un registro canario?** Un señuelo que ningún proceso legítimo toca. Cualquier acceso indica que alguien está explorando: es una alerta temprana, con severidad crítica.
11. **¿Cómo evitan que el Guardián se dispare a sí mismo?** Sus restauraciones van firmadas, con `origen=restauracion` y una versión mayor. El Guardián las clasifica como legítimas (está en las pruebas automatizadas).
12. **¿Qué pasa si llegan eventos repetidos del stream?** La auditoría usa escritura condicional por número de secuencia (idempotente) y la restauración compara hashes antes de escribir.
13. **¿La IA puede borrar o cambiar datos?** No. Sus 7 herramientas son de lectura; la única que "toca" la recuperación solo prepara una propuesta que Santa aprueba con su clave. Aunque el modelo fallara o lo manipularan, no tiene permisos para escribir.
14. **¿Y si el Grinch esconde instrucciones en un registro para engañar a la IA?** Es inyección de prompts. El agente trata todo lo que devuelven las herramientas como datos y lo reporta como hallazgo; y aun si obedeciera, no tiene herramientas de escritura.
