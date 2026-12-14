// Calcula el hash raiz de un `aws dynamodb scan --output json` y lo compara con el manifiesto.
//   node scripts/hash-tabla.mjs scan.json manifest.json
import { readFileSync } from 'node:fs';
import { hashNegocio, hashRaiz, CANARIOS } from '../src/lib/puro.mjs';

const [scanF, manF] = process.argv.slice(2);
const scan = JSON.parse(readFileSync(scanF, 'utf8'));
const man = JSON.parse(readFileSync(manF, 'utf8'));
const val = (a) => (a.S ?? (a.N !== undefined ? Number(a.N) : a.BOOL));
const items = scan.Items.map((it) => Object.fromEntries(Object.entries(it).map(([k, v]) => [k, val(v)])));
const actual = {};
const porId = Object.fromEntries(items.map((i) => [i.id_solicitud, i]));
let iguales = 0; const distintos = []; const faltan = [];
for (const id of Object.keys(man.registros)) {
  const it = porId[id];
  if (!it) { faltan.push(id); actual[id] = 'FALTA'; continue; }
  actual[id] = hashNegocio(it);
  if (actual[id] === man.registros[id]) iguales++; else distintos.push(id);
}
const raiz = hashRaiz(actual);
console.log(`Registros en la tabla: ${items.length} (incluye ${items.filter((i) => CANARIOS.includes(i.id_solicitud)).length} canarios)`);
console.log(`Identicos al manifiesto: ${iguales}/${man.total} | distintos: ${distintos.length} | faltan: ${faltan.length}`);
console.log(`Raiz manifiesto : ${man.raiz}`);
console.log(`Raiz calculada  : ${raiz}`);
console.log(raiz === man.raiz ? 'RESULTADO: COINCIDEN - la tabla restaurada es identica a la linea base' : `RESULTADO: difieren (${[...distintos, ...faltan].slice(0, 20).join(', ')})`);
