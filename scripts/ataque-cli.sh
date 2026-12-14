#!/usr/bin/env bash
# Ataque REAL desde la AWS CLI (fuera de la aplicacion y del simulador), para
# demostrar que el Guardian lo detecta venga de donde venga.
#   bash scripts/ataque-cli.sh
set -euo pipefail
STACK="${STACK:-navidad-en-la-nube}"; REGION="${AWS_REGION:-us-east-1}"
TABLA=$(aws cloudformation describe-stacks --stack-name "$STACK" --region "$REGION" --query "Stacks[0].Outputs[?OutputKey=='TablaSolicitudes'].OutputValue" --output text)
set -x
aws dynamodb update-item --region "$REGION" --table-name "$TABLA" --key '{"id_solicitud":{"S":"NAV-0010"}}' \
  --update-expression "SET regalo = :r, estado_entrega = :e" --expression-attribute-values '{":r":{"S":"Carbon"},":e":{"S":"Pendiente"}}'
aws dynamodb update-item --region "$REGION" --table-name "$TABLA" --key '{"id_solicitud":{"S":"NAV-0020"}}' \
  --update-expression "SET cantidad = :c" --expression-attribute-values '{":c":{"N":"0"}}'
aws dynamodb delete-item --region "$REGION" --table-name "$TABLA" --key '{"id_solicitud":{"S":"NAV-0030"}}'
aws dynamodb delete-item --region "$REGION" --table-name "$TABLA" --key '{"id_solicitud":{"S":"NAV-0040"}}'
set +x
echo "Listo. Revise el Centro anti-Grinch de la web y su correo: el Guardian debio detectarlo en segundos."
