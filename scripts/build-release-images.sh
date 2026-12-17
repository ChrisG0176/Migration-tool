#!/usr/bin/env sh
set -eu

: "${IMAGE_TAG:?IMAGE_TAG must be the Git commit SHA for the release}"
: "${IMAGE_REPOSITORY_PREFIX:?IMAGE_REPOSITORY_PREFIX must be the approved registry repository prefix}"
if ! printf '%s' "$IMAGE_TAG" | grep -Eq '^[0-9a-fA-F]{40,64}$'; then
  echo 'IMAGE_TAG must be the 40-64 character Git commit SHA.' >&2
  exit 1
fi
if [ "${PUSH_IMAGES:-false}" = 'true' ]; then
  : "${CI_COMMIT_SHA:?CI_COMMIT_SHA is required when publishing release images}"
  if [ "$CI_COMMIT_SHA" != "$IMAGE_TAG" ]; then
    echo 'IMAGE_TAG must exactly match CI_COMMIT_SHA when publishing release images.' >&2
    exit 1
  fi
fi

case "$IMAGE_REPOSITORY_PREFIX" in *' '*|*/|*:) echo 'IMAGE_REPOSITORY_PREFIX must not contain spaces or end with a separator.' >&2; exit 1 ;; esac
repo_prefix="$IMAGE_REPOSITORY_PREFIX"
backend_services='gateway discovery topology migration dns ad-migration vm-migration cloud-migration install-wizard ai-runbook troubleshoot reports auth hyperv-migration standalone-migration validation risk-analysis dependency planning migration-center'

for service in $backend_services; do
  image="$repo_prefix-$service:$IMAGE_TAG"
  echo "Building $repo_prefix-$service"
  docker build --pull -f "apps/backend/$service/Dockerfile" -t "$image" .
  if [ "${PUSH_IMAGES:-false}" = 'true' ]; then docker push "$image" >/dev/null; fi
done

web_image="$repo_prefix-web:$IMAGE_TAG"
echo "Building $repo_prefix-web"
docker build --pull -f apps/frontend/web/Dockerfile -t "$web_image" .
if [ "${PUSH_IMAGES:-false}" = 'true' ]; then docker push "$web_image" >/dev/null; fi

mkdir -p artifacts/release
{
  echo "commit=${CI_COMMIT_SHA:-local}"
  echo "release=${IMAGE_TAG}"
  for service in $backend_services web; do
    image="$repo_prefix-$service:$IMAGE_TAG"
    id=$(docker image inspect "$image" --format '{{.Id}}')
    digest=$(docker image inspect "$image" --format '{{join .RepoDigests " "}}')
    if [ "${PUSH_IMAGES:-false}" = 'true' ] && ! printf '%s' "$digest" | grep -Eq 'sha256:'; then
      echo "Published image has no registry digest: $image" >&2
      exit 1
    fi
    echo "image=$image id=$id repoDigests=${digest:-unpublished}"
  done
} > artifacts/release/image-manifest.txt

if [ "${PUSH_IMAGES:-false}" != 'true' ]; then
  echo 'Images were built locally only; PUSH_IMAGES=true is required for a publishable release.' >&2
  exit 2
fi
