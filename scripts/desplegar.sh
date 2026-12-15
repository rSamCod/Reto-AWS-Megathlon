#!/usr/bin/env bash
# Despliegue completo desde AWS CloudShell (ya trae AWS CLI, SAM CLI y Node).
#   git clone https://github.com/rSamCod/Reto-AWS-Megathlon.git && cd Reto-AWS-Megathlon
#   ALERT_EMAIL=correo@ejemplo.com bash scripts/desplegar.sh
set -euo pipefail
cd "$(dirname "$0")/.."

STACK="${STACK:-navidad-en-la-nube}"
REGION="${AWS_REGION:-us-east-1}"
CLAVES="$HOME/.navidad-claves"

# Claves estables entre despliegues (se guardan en el $HOME de CloudShell, NO en git)
if [ -f "$CLAVES" ]; then source "$CLAVES"; fi
: "${ALERT_EMAIL:?Defina ALERT_EMAIL=correo@dominio para las alertas}"
CLAVE_ELFO="${CLAVE_ELFO:-elfo-$(openssl rand -hex 4)}"
CLAVE_SANTA="${CLAVE_SANTA:-santa-$(openssl rand -hex 6)}"
DOMINIO="${DOMINIO:-}"; CERT_ARN="${CERT_ARN:-}"; REMITENTE="${REMITENTE:-}"
printf 'ALERT_EMAIL=%q\nCLAVE_ELFO=%q\nCLAVE_SANTA=%q\nDOMINIO=%q\nCERT_ARN=%q\nREMITENTE=%q\n' "$ALERT_EMAIL" "$CLAVE_ELFO" "$CLAVE_SANTA" "$DOMINIO" "$CERT_ARN" "$REMITENTE" > "$CLAVES"
chmod 600 "$CLAVES"

echo "==> 1/5 Pruebas de la logica de deteccion"
node scripts/probar-logica.mjs | tail -1

# El modelo se pasa siempre: si no, CloudFormation reutiliza el valor del despliegue anterior
PARAMS=("AlertEmail=$ALERT_EMAIL" "ClaveElfo=$CLAVE_ELFO" "ClaveSanta=$CLAVE_SANTA" "BedrockModelId=${BEDROCK_MODEL_ID:-us.anthropic.claude-haiku-4-5-20251001-v1:0}" "RemitenteAlertas=$REMITENTE")
if [ -n "$DOMINIO" ] && [ -n "$CERT_ARN" ]; then PARAMS+=("DominioWeb=$DOMINIO" "CertificadoArn=$CERT_ARN"); fi

echo "==> 2/5 Desplegando infraestructura con SAM ($STACK en $REGION). CloudFront tarda ~5 min la primera vez."
sam deploy --template-file template.yaml --stack-name "$STACK" --region "$REGION" \
  --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --no-fail-on-empty-changeset \
  --parameter-overrides "${PARAMS[@]}"

out() { aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
API_URL=$(out ApiUrl); WEB_URL=$(out WebUrl); WEB_BUCKET=$(out BucketWeb)
TABLA=$(out TablaSolicitudes); VAULT=$(out BackupVault); ROL_BACKUP=$(out BackupRoleArn)
EVIDENCIAS=$(out BucketEvidencias); CF_DOMINIO=$(out CloudFrontDominio)

echo "==> 3/5 Publicando la web en S3 (servida por CloudFront)"
echo "window.CONFIG = { API_URL: '$API_URL' };" > web/config.js
aws s3 sync web "s3://$WEB_BUCKET" --delete --region "$REGION"

echo "==> 4/5 Carga inicial firmada de los 1000 registros + manifiesto SHA-256 en S3 Object Lock"
if [ "${FORZAR_CARGA:-0}" = "1" ] || ! aws s3api head-object --bucket "$EVIDENCIAS" --key linea-base/manifest.json --region "$REGION" >/dev/null 2>&1; then
  curl -sS -X POST "$API_URL/admin/reiniciar" -H "x-clave: $CLAVE_SANTA" -H 'content-type: application/json' -d '{"limpiar_incidentes":true}'; echo
else
  echo "   Ya existe la linea base (datos cargados). Use FORZAR_CARGA=1 para recargar."
fi

echo "==> 5/5 Respaldo bajo demanda en AWS Backup (boveda con Vault Lock) + backup nativo de DynamoDB"
TABLA_ARN=$(aws dynamodb describe-table --table-name "$TABLA" --region "$REGION" --query 'Table.TableArn' --output text)
aws backup start-backup-job --backup-vault-name "$VAULT" --resource-arn "$TABLA_ARN" --iam-role-arn "$ROL_BACKUP" \
  --lifecycle DeleteAfterDays=7 --region "$REGION" --query BackupJobId --output text || echo "   (AWS Backup: reintente mas tarde)"
aws dynamodb create-backup --table-name "$TABLA" --backup-name "linea-base-$(date +%Y%m%d-%H%M)" --region "$REGION" \
  --query 'BackupDetails.BackupArn' --output text || true

cat <<EOF

=====================================================================
 Aplicacion web : $WEB_URL
 API            : $API_URL
 Clave Elfo     : $CLAVE_ELFO
 Clave Santa    : $CLAVE_SANTA
 Claves guardadas en $CLAVES (no se suben a git)
 IMPORTANTE: confirme la suscripcion SNS en el correo $ALERT_EMAIL
$( [ -n "$DOMINIO" ] && [ -n "$CERT_ARN" ] && printf '%s\n' " CLOUDFLARE: CNAME  $DOMINIO  ->  $CF_DOMINIO  (DNS only, nube GRIS)" )
=====================================================================
EOF
