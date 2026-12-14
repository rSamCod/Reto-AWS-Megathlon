#!/usr/bin/env bash
# Pide un certificado TLS gratuito de AWS Certificate Manager (ACM) para el
# dominio propio de la web. CloudFront exige que el certificado este en us-east-1.
# La validacion es por DNS: el script muestra el registro CNAME que hay que crear
# en Cloudflare y espera a que ACM lo emita.
#   DOMINIO=navidad.midominio.com bash scripts/certificado.sh
set -euo pipefail
: "${DOMINIO:?Defina DOMINIO=subdominio.sudominio.com}"
CLAVES="$HOME/.navidad-claves"
R=us-east-1

ARN=$(aws acm list-certificates --region $R --certificate-statuses PENDING_VALIDATION ISSUED \
  --query "CertificateSummaryList[?DomainName=='$DOMINIO'].CertificateArn | [0]" --output text)
if [ "$ARN" = "None" ] || [ -z "$ARN" ]; then
  ARN=$(aws acm request-certificate --region $R --domain-name "$DOMINIO" --validation-method DNS \
    --idempotency-token navidad --query CertificateArn --output text)
  echo "Certificado solicitado: $ARN"
  sleep 8
fi

read -r NOMBRE VALOR < <(aws acm describe-certificate --region $R --certificate-arn "$ARN" \
  --query 'Certificate.DomainValidationOptions[0].ResourceRecord.[Name,Value]' --output text)

cat <<EOF

================== PASO EN CLOUDFLARE (DNS > Records > Add record) ==================
 1) Validacion del certificado (se puede dejar para siempre; permite la renovacion automatica):
      Tipo: CNAME   Nombre: ${NOMBRE%.}
      Destino: ${VALOR%.}
      Proxy: DNS only (nube GRIS)
=====================================================================================
Esperando a que ACM emita el certificado (suele tardar 1-5 min tras crear el registro)...
EOF
aws acm wait certificate-validated --region $R --certificate-arn "$ARN"
echo "Certificado EMITIDO: $ARN"

touch "$CLAVES"; grep -v -E '^(DOMINIO|CERT_ARN)=' "$CLAVES" > "$CLAVES.tmp" || true
printf 'DOMINIO=%q\nCERT_ARN=%q\n' "$DOMINIO" "$ARN" >> "$CLAVES.tmp"; mv "$CLAVES.tmp" "$CLAVES"; chmod 600 "$CLAVES"
echo "Guardado en $CLAVES. Ahora ejecute: bash scripts/desplegar.sh"
