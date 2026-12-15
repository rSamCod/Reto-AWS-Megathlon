// Simulador del Grinch (chaos engineering controlado).
// Esta Lambda tiene un rol IAM que SOLO permite leer/escribir la tabla de
// solicitudes: NO tiene acceso a la clave de firma (Secrets Manager) ni pasa
// por la API del taller. Es exactamente lo que podria hacer alguien con
// credenciales robadas usando la consola o la AWS CLI.
import { timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, ScanCommand, UpdateCommand, DeleteCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const sm = new SecretsManagerClient({});
// Solo lee el secreto de ROLES (para comprobar que quien lanza el simulador es Santa).
// NO tiene permiso sobre el secreto de FIRMA: por eso sus escrituras nunca salen firmadas.
let _santa;
async function claveSanta() {
  if (_santa === undefined) {
    _santa = process.env.SECRETO_ROLES
      ? JSON.parse((await sm.send(new GetSecretValueCommand({ SecretId: process.env.SECRETO_ROLES }))).SecretString).santa
      : process.env.CLAVE_SANTA;
  }
  return _santa;
}
const TABLA = process.env.TABLA_SOLICITUDES;
const CANARIOS = ['NAV-9001', 'NAV-9002', 'NAV-9003'];

const resp = (code, body) => ({ statusCode: code, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const igual = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const barajar = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const cli = {
  update: (id, campo, valor) => `aws dynamodb update-item --table-name ${TABLA} --key '{"id_solicitud":{"S":"${id}"}}' --update-expression "SET ${campo} = :v" --expression-attribute-values '{":v":{"${typeof valor === 'number' ? 'N' : 'S'}":"${valor}"}}'`,
  delete: (id) => `aws dynamodb delete-item --table-name ${TABLA} --key '{"id_solicitud":{"S":"${id}"}}'`,
  put: (item) => `aws dynamodb put-item --table-name ${TABLA} --item '${JSON.stringify(Object.fromEntries(Object.entries(item).map(([k, v]) => [k, typeof v === 'number' ? { N: String(v) } : { S: v }])))}'`,
};

async function victimas(n) {
  const items = [];
  let ExclusiveStartKey;
  do {
    const r = await ddb.send(new ScanCommand({ TableName: TABLA, ExclusiveStartKey }));
    items.push(...r.Items);
    ExclusiveStartKey = r.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  const vivos = items.filter((i) => !CANARIOS.includes(i.id_solicitud) && !i.eliminado && /^NAV-\d{4}$/.test(i.id_solicitud) && i.id_solicitud < 'NAV-9000');
  // Preferimos solicitudes avanzadas: el dano es mayor si el Grinch "retrocede" entregas
  const avanzados = barajar(vivos.filter((i) => ['Enviado', 'Entregado', 'Listo para envio'].includes(i.estado_entrega)));
  const resto = barajar(vivos.filter((i) => !avanzados.includes(i)));
  return [...avanzados, ...resto].slice(0, n);
}

const SABOTAJES = [
  { campo: 'regalo', valor: () => 'Carbon', descripcion: 'Cambia el regalo por carbon' },
  { campo: 'estado_entrega', valor: () => 'Pendiente', descripcion: 'Retrocede la entrega a Pendiente' },
  { campo: 'cantidad', valor: () => 0, descripcion: 'Pone la cantidad en 0' },
  { campo: 'ciudad', valor: () => 'Villa Quien', descripcion: 'Desvia el envio a otra ciudad' },
  { campo: 'nombre', valor: () => 'Grinch', descripcion: 'Suplanta al destinatario' },
];

async function modificar(n) {
  const acciones = [];
  for (const [i, v] of (await victimas(n)).entries()) {
    const s = SABOTAJES[i % SABOTAJES.length];
    const valor = s.valor();
    await ddb.send(new UpdateCommand({
      TableName: TABLA, Key: { id_solicitud: v.id_solicitud },
      UpdateExpression: 'SET #c = :v', ExpressionAttributeNames: { '#c': s.campo }, ExpressionAttributeValues: { ':v': valor },
    }));
    acciones.push({ id: v.id_solicitud, tipo: 'MODIFICAR', descripcion: s.descripcion, campo: s.campo, antes: v[s.campo], despues: valor, comando: cli.update(v.id_solicitud, s.campo, valor) });
  }
  return acciones;
}

async function eliminar(n) {
  const acciones = [];
  for (const v of await victimas(n)) {
    await ddb.send(new DeleteCommand({ TableName: TABLA, Key: { id_solicitud: v.id_solicitud } }));
    acciones.push({ id: v.id_solicitud, tipo: 'ELIMINAR', descripcion: `Borra la solicitud de ${v.nombre} ${v.apellido} (${v.pais})`, comando: cli.delete(v.id_solicitud) });
  }
  return acciones;
}

async function canario() {
  const id = CANARIOS[Math.floor(Math.random() * CANARIOS.length)];
  await ddb.send(new UpdateCommand({ TableName: TABLA, Key: { id_solicitud: id }, UpdateExpression: 'SET regalo = :v', ExpressionAttributeValues: { ':v': 'Carbon' } }));
  return [{ id, tipo: 'MODIFICAR', descripcion: 'Explora la base y toca un registro senuelo (canario)', campo: 'regalo', despues: 'Carbon', comando: cli.update(id, 'regalo', 'Carbon') }];
}

async function inyectar() {
  const item = { id_solicitud: 'NAV-6666', nombre: 'Grinch', apellido: 'Verde', edad: 17, pais: 'Mexico', ciudad: 'Monterrey', regalo: 'Tableta', cantidad: 3, fecha_solicitud: '2026-12-13', estado_entrega: 'Listo para envio' };
  await ddb.send(new PutCommand({ TableName: TABLA, Item: item }));
  return [{ id: item.id_solicitud, tipo: 'INYECTAR', descripcion: 'Crea una solicitud falsa para quedarse con regalos', comando: cli.put(item) }];
}

export async function handler(event) {
  if (!igual(event.headers?.['x-clave'], await claveSanta())) return resp(403, { error: 'Solo Santa puede lanzar el simulador' });
  const tipo = event.pathParameters?.tipo;
  const n = Math.min(Number(event.queryStringParameters?.n) || (tipo === 'eliminar' ? 30 : 8), 100);
  const inicio = Date.now();
  let acciones;
  if (tipo === 'modificar') acciones = await modificar(n);
  else if (tipo === 'eliminar') acciones = await eliminar(n);
  else if (tipo === 'canario') acciones = await canario();
  else if (tipo === 'inyectar') acciones = await inyectar();
  else if (tipo === 'combinado') acciones = [...await modificar(5), ...await eliminar(10), ...await inyectar()];
  else return resp(400, { error: 'tipo invalido: modificar | eliminar | canario | inyectar | combinado' });
  return resp(200, {
    tipo, ejecutado: new Date(inicio).toISOString(), duracion_ms: Date.now() - inicio, total: acciones.length,
    como: 'Escrituras directas en DynamoDB con el SDK (equivalentes a los comandos de la AWS CLI mostrados). No pasan por la API ni conocen la clave de firma.',
    rol_iam: 'GrinchFunction: solo dynamodb:Scan/GetItem/UpdateItem/DeleteItem/PutItem sobre la tabla de solicitudes',
    acciones,
  });
}
