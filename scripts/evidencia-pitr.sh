#!/usr/bin/env bash
# Evidencia del NIVEL 3 de recuperacion (desastre): restaura la tabla con
# Point-in-Time Recovery a una tabla NUEVA y comprueba su integridad contra
# el manifiesto SHA-256. Tarda varios minutos: grabar la pantalla como evidencia.
#   bash scripts/evidencia-pitr.sh            -> ultimo instante restaurable
#   MINUTOS=10 bash scripts/evidencia-pitr.sh -> estado de hace 10 minutos (antes del ataque)
set -euo pipefail
cd "$(dirname "$0")/.."
STACK="${STACK:-navidad-en-la-nube}"; REGION="${AWS_REGION:-us-east-1}"
out() { aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
TABLA=$(out TablaSolicitudes); BUCKET=$(out BucketEvidencias)
DESTINO="${TABLA}-pitr-$(date +%H%M%S)"

echo "==> Ventana restaurable de $TABLA:"
aws dynamodb describe-continuous-backups --table-name "$TABLA" --region "$REGION" \
  --query 'ContinuousBackupsDescription.PointInTimeRecoveryDescription.[PointInTimeRecoveryStatus,EarliestRestorableDateTime,LatestRestorableDateTime]' --output text

INICIO=$(date +%s)
if [ -n "${MINUTOS:-}" ]; then
  T=$(date -u -d "-${MINUTOS} minutes" +%Y-%m-%dT%H:%M:%SZ)
  echo "==> Restaurando el estado de $T en $DESTINO"
  aws dynamodb restore-table-to-point-in-time --source-table-name "$TABLA" --target-table-name "$DESTINO" --restore-date-time "$T" --region "$REGION" >/dev/null
else
  echo "==> Restaurando el ultimo instante restaurable en $DESTINO"
  aws dynamodb restore-table-to-point-in-time --source-table-name "$TABLA" --target-table-name "$DESTINO" --use-latest-restorable-time --region "$REGION" >/dev/null
fi
echo "==> Esperando a que la tabla este ACTIVE (date: $(date))..."
aws dynamodb wait table-exists --table-name "$DESTINO" --region "$REGION"
until [ "$(aws dynamodb describe-table --table-name "$DESTINO" --region "$REGION" --query Table.TableStatus --output text)" = "ACTIVE" ]; do sleep 15; done
echo "==> Restaurada en $(( $(date +%s) - INICIO )) s"

echo "==> Comprobando integridad de la tabla restaurada contra el manifiesto inmutable"
aws dynamodb scan --table-name "$DESTINO" --region "$REGION" --output json > /tmp/pitr-scan.json
aws s3 cp "s3://$BUCKET/linea-base/manifest.json" /tmp/manifest.json --region "$REGION" >/dev/null
node scripts/hash-tabla.mjs /tmp/pitr-scan.json /tmp/manifest.json

cat <<EOF

Siguiente paso (si se quisiera promover la tabla restaurada):
  - Una tabla restaurada NO hereda Streams, PITR, deletion protection ni el trigger del Guardian.
  - Para la demo basta con esta evidencia; para borrar la copia:
    aws dynamodb delete-table --table-name $DESTINO --region $REGION
EOF
