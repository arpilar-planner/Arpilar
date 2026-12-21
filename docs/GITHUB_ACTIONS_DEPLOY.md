# Guía de configuración inicial — Despliegue seguro por GitHub Actions

Esta guía documenta la configuración única en Google Cloud y GitHub para publicar **Arpilar Planner** en el servicio existente de Cloud Run (`arpilar-planner`, proyecto `gen-lang-client-0991797460`, región `us-west1`) mediante **GitHub Actions + Workload Identity Federation (OIDC)**, sin claves JSON permanentes y sin depender del botón `Republish` de AI Studio.

> Ninguno de estos pasos crea nuevas bases Cloud SQL, ni nuevos buckets, ni modifica datos, ni conecta el entorno de desarrollo/preview (`ais-dev-*`) con producción.

---

## 1. Archivos incorporados

- `.github/workflows/deploy-prod.yml`: flujo manual (`workflow_dispatch`) exclusivo de la rama `main` con:
  - Verificación de TypeScript (`bun run lint`), compilación (`bun run build`) y **todas** las pruebas existentes (incluyendo integración real contra un PostgreSQL 16 efímero en `127.0.0.1:5432`).
  - Construcción de imagen Docker inmutable etiquetada por commit SHA y subida a Artifact Registry.
  - Despliegue de una revisión **sin tráfico** (`--no-traffic --tag=candidate`) con configuración explícita mediante `--set-env-vars`, `--set-secrets`, `--set-cloudsql-instances` y `--service-account`.
  - Validación real de PostgreSQL (`verifyRuntimeReadiness`) y Cloud Storage (`checkReadiness`) vía `/api/auth/me` y metadatos de revisión antes de mover el tráfico.
  - Transferencia de tráfico al 100% solo si todo aprueba, etiqueta `prev-stable` en la revisión anterior, smoke test en vivo y rollback automático si falla el smoke test posterior al cambio de tráfico.
  - Modo `action=rollback` manual para volver a la revisión anterior (o a una específica).
- `Dockerfile`: imagen multi-stage (`oven/bun:1` para compilar `dist/` e instalar dependencias de producción con `bun.lock` congelado; `node:22-slim` sin usuario root ejecutando `node server.ts` en puerto `3000`).
- `.dockerignore`: impide empaquetar `.env*`, claves, bases SQLite locales, respaldos y adjuntos internos de AI Studio.

---

## 2. Verificar la configuración actual de producción (solo lectura)

Antes de la primera publicación, verificá el estado actual de `arpilar-planner`:

```bash
gcloud run services describe arpilar-planner \
  --project=gen-lang-client-0991797460 \
  --region=us-west1 \
  --format=yaml
```

Confirmá que coincida con:
- Cuenta de ejecución: `arpilar-planner-runtime@gen-lang-client-0991797460.iam.gserviceaccount.com`
- Instancia Cloud SQL: `gen-lang-client-0991797460:us-west1:arpilar-planner-db`
- Base / usuario SQL: `arpilar_planner` / `arpilar_app`
- Bucket GCS: `arpilar-planner-files-prod-629136629886`
- Secret Manager: `arpilar-sql-password:2`, `arpilar-session-secret:2`, `arpilar-invite-signing-secret:2`
- Puerto: `3000`

> La revisión reemplaza las variables y referencias anteriores. Antes de desplegar, verificá el inventario completo frente a la revisión funcional y las versiones de los tres secretos. Configurá la variable de entorno de GitHub production `GEMINI_SECRET_REF` con el nombre y versión numérica del secreto de Gemini en Secret Manager (por ejemplo `arpilar-gemini:3`). Nunca pegues el valor de la clave. La cuenta de ejecución necesita acceso al secreto. Si falta la referencia, la publicación se detiene. El asistente requiere una prueba independiente.

---

## 3. Habilitar APIs y crear el repositorio de Artifact Registry (si aún no existe)

```bash
export PROJECT_ID="gen-lang-client-0991797460"
export REGION="us-west1"
export AR_REPO="arpilar-planner"

gcloud services enable \
  artifactregistry.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  run.googleapis.com \
  --project="${PROJECT_ID}"

# Solo si el repositorio Docker aún no existe en us-west1:
gcloud artifacts repositories create "${AR_REPO}" \
  --project="${PROJECT_ID}" \
  --location="${REGION}" \
  --repository-format=docker \
  --description="Imágenes de producción de Arpilar Planner"
```

---

## 4. Configurar Workload Identity Federation (OIDC) para GitHub Actions

Reemplazá `TU_ORG/TU_REPO` por el propietario y nombre exacto del repositorio de GitHub (por ejemplo `arpilar/arpilar-planner`):

```bash
export PROJECT_ID="gen-lang-client-0991797460"
# Verificá el número exacto del proyecto (coincide con el sufijo del bucket):
gcloud projects describe "${PROJECT_ID}" --format="value(projectNumber)"
export PROJECT_NUMBER="629136629886"
export GITHUB_REPO="TU_ORG/TU_REPO"
export POOL_ID="github-actions-pool"
export PROVIDER_ID="github-actions-provider"
export BUILD_SA="arpilar-planner-build@${PROJECT_ID}.iam.gserviceaccount.com"

# 1. Crear Workload Identity Pool
gcloud iam workload-identity-pools create "${POOL_ID}" \
  --project="${PROJECT_ID}" \
  --location="global" \
  --display-name="GitHub Actions Pool"

# 2. Crear OIDC Provider restringido al repositorio exacto y a la rama main
gcloud iam workload-identity-pools providers create-oidc "${PROVIDER_ID}" \
  --project="${PROJECT_ID}" \
  --location="global" \
  --workload-identity-pool="${POOL_ID}" \
  --display-name="GitHub Actions OIDC" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository == '${GITHUB_REPO}' && assertion.ref == 'refs/heads/main'"

# 3. Permitir que solo ese repositorio en la rama main impersonice a arpilar-planner-build
gcloud iam service-accounts add-iam-policy-binding "${BUILD_SA}" \
  --project="${PROJECT_ID}" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/attribute.repository/${GITHUB_REPO}"
```

Verificá el identificador completo del proveedor para cargarlo luego en GitHub:

```bash
gcloud iam workload-identity-pools providers describe "${PROVIDER_ID}" \
  --project="${PROJECT_ID}" \
  --location="global" \
  --workload-identity-pool="${POOL_ID}" \
  --format="value(name)"
```

Tendrá el formato:
`projects/629136629886/locations/global/workloadIdentityPools/github-actions-pool/providers/github-actions-provider`

---

## 5. Permisos mínimos IAM

### A. Cuenta de compilación y despliegue (`arpilar-planner-build`)

No necesita acceso a los datos de Cloud SQL ni a los objetos del bucket ni al contenido de los secretos:

```bash
export PROJECT_ID="gen-lang-client-0991797460"
export REGION="us-west1"
export AR_REPO="arpilar-planner"
export BUILD_SA="arpilar-planner-build@${PROJECT_ID}.iam.gserviceaccount.com"
export RUNTIME_SA="arpilar-planner-runtime@${PROJECT_ID}.iam.gserviceaccount.com"

# Subir imágenes únicamente al repositorio de Artifact Registry de la app
gcloud artifacts repositories add-iam-policy-binding "${AR_REPO}" \
  --project="${PROJECT_ID}" \
  --location="${REGION}" \
  --member="serviceAccount:${BUILD_SA}" \
  --role="roles/artifactregistry.writer"

# Desplegar revisiones y actualizar tráfico en Cloud Run
gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:${BUILD_SA}" \
  --role="roles/run.developer"

# Permitir asignar únicamente la cuenta de ejecución de producción a las nuevas revisiones
gcloud iam service-accounts add-iam-policy-binding "${RUNTIME_SA}" \
  --project="${PROJECT_ID}" \
  --member="serviceAccount:${BUILD_SA}" \
  --role="roles/iam.serviceAccountUser"
```

### B. Verificar permisos de la cuenta de ejecución (`arpilar-planner-runtime`)

Ya deberían estar asignados en tu proyecto; podés verificar que cumplan principio de mínimo privilegio:

- `roles/cloudsql.client` en el proyecto (para abrir el socket Unix hacia `arpilar-planner-db`).
- `roles/storage.objectUser` **acotado** únicamente al bucket `gs://arpilar-planner-files-prod-629136629886` (y `storage.buckets.get` para `checkReadiness`).
- `roles/secretmanager.secretAccessor` **acotado** únicamente a los secretos:
  - `arpilar-sql-password`
  - `arpilar-session-secret`
  - `arpilar-invite-signing-secret`

> Si en el futuro rotás alguno de estos secretos a una versión nueva (por ejemplo `:3`), actualizá la referencia `SECRET_*_REF` en `.github/workflows/deploy-prod.yml` antes de ejecutar la publicación.

---

## 6. Configuración en GitHub

En el repositorio de GitHub:

1. **Variables de repositorio** (`Settings → Secrets and variables → Actions → Variables`):
   - `GCP_WORKLOAD_IDENTITY_PROVIDER`: valor obtenido en el paso 4 (no es secreto).
   - `AR_REPOSITORY` *(opcional)*: `arpilar-planner` (valor por defecto si se omite).
   - `VITE_PUBLIC_APP_URL` *(opcional)*: dominio público de producción para enlaces de invitación (por ejemplo `https://...`, sin secretos).
   - **No** cargues claves JSON ni contraseñas en GitHub.
2. **Entorno protegido `production`** (`Settings → Environments → New environment` → `production`):
   - Restringí el despliegue únicamente a la rama `main` (*Deployment branches and tags → Selected branches → `main`*).
   - Opcionalmente, activá **Required reviewers** para exigir una aprobación humana adicional antes de mover tráfico en producción.

---

## 7. Cómo publicar y cómo hacer rollback

### Publicar una nueva versión
1. Verificá que el código esté fusionado en la rama `main`.
2. En GitHub: **Actions → Deploy Production (Cloud Run) → Run workflow**.
3. Seleccioná:
   - Branch: `main`
   - `action`: `deploy`
   - `confirm_production`: marcado (`true`)
4. El workflow ejecutará pruebas TypeScript/build/PostgreSQL 16 aislado, subirá la imagen, desplegará una revisión `--no-traffic`, verificará la conexión real a Cloud SQL y GCS vía `/api/auth/me`, moverá el tráfico al 100% y dejará la revisión anterior etiquetada como `prev-stable`.

### Volver a la versión anterior (rollback)
- **Desde GitHub Actions:** **Actions → Deploy Production (Cloud Run) → Run workflow**, rama `main`, `action=rollback`, `confirm_production=true` (y dejá `rollback_revision` vacío para volver automáticamente a `prev-stable`, o pegá el nombre exacto de una revisión `Ready`).
- **Desde CLI (alternativa de emergencia):**
  ```bash
  gcloud run services update-traffic arpilar-planner \
    --project=gen-lang-client-0991797460 \
    --region=us-west1 \
    --to-revisions="<NOMBRE_REVISION_ANTERIOR>=100"
  ```

---

## 8. Separación de entornos (regla operativa)

- **Desarrollo / Preview en AI Studio (`ais-dev-*`):** continúa aislado y sin credenciales de producción.
- **No volver a usar el botón `Republish` de AI Studio sobre `arpilar-planner` (`us-west1`):** todas las publicaciones productivas salen únicamente desde GitHub Actions en la rama `main`.
