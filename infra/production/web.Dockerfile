FROM node:22-bookworm-slim AS frontend
WORKDIR /src
COPY apps/web/package*.json ./
RUN npm ci
COPY apps/web/ ./
ENV VITE_SOUL_AUTH_REQUIRED=true VITE_BASEMAP_STYLE=offline VITE_PHOTON_URL=""
# Optional public XYZ source settings. Never pass credentials as build arguments.
ARG VITE_SATELLITE_TILE_URL=""
ARG VITE_SATELLITE_ATTRIBUTION=""
ARG VITE_SATELLITE_TILE_SIZE=""
ARG VITE_SATELLITE_MAX_ZOOM=""
RUN npm run build

FROM caddy:2.11.9-alpine
COPY infra/production/Caddyfile /etc/caddy/Caddyfile
COPY --from=frontend /src/dist/ /srv/
