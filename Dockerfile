FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base

# ── DEPS stage ──
FROM base AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit

# ── BUILD stage ──
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Pass public Firebase config at build time (safe to embed; these ship to browsers anyway)
ARG NEXT_PUBLIC_FIREBASE_API_KEY
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
ARG NEXT_PUBLIC_FIREBASE_PROJECT_ID
ARG NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
ARG NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
ARG NEXT_PUBLIC_FIREBASE_APP_ID
ARG NEXT_PUBLIC_FIRESTORE_DATABASE_ID
ARG NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID
ARG NEXT_PUBLIC_SITE_URL
ENV NEXT_TELEMETRY_DISABLED=1

ENV NEXT_PUBLIC_FIREBASE_API_KEY=$NEXT_PUBLIC_FIREBASE_API_KEY
ENV NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=$NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
ENV NEXT_PUBLIC_FIREBASE_PROJECT_ID=$NEXT_PUBLIC_FIREBASE_PROJECT_ID
ENV NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=$NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
ENV NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=$NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
ENV NEXT_PUBLIC_FIREBASE_APP_ID=$NEXT_PUBLIC_FIREBASE_APP_ID
ENV NEXT_PUBLIC_FIRESTORE_DATABASE_ID=$NEXT_PUBLIC_FIRESTORE_DATABASE_ID
ENV NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID=$NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL

# Build-time validation: fail the build if the Firestore database ID is missing.
# This prevents a silently broken browser bundle that throws at runtime.
RUN if [ -z "$NEXT_PUBLIC_FIRESTORE_DATABASE_ID" ]; then \
        echo "ERROR: NEXT_PUBLIC_FIRESTORE_DATABASE_ID is required for the build." >&2; \
        echo "       Pass it as --build-arg NEXT_PUBLIC_FIRESTORE_DATABASE_ID=<id>" >&2; \
        echo "       (e.g. (default) for production, default-clone for local dev)" >&2; \
        exit 1; \
    fi

RUN npm run build

# ── RUNNER stage ──
FROM base AS runner
# The runtime executes node directly. Do not ship the npm CLI's dependency tree.
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client && apk add --no-cache ffmpeg \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app

ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8080 HOSTNAME=0.0.0.0

# Create non-root user (Cloud Run best practice)
RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy only the standalone server bundle + static assets
COPY --from=builder /app/public ./public
RUN mkdir .next && chown nextjs:nodejs .next
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

COPY --from=builder /app/scripts/check-runtime.mjs ./check-runtime.mjs

USER nextjs

EXPOSE 8080

# The Next.js standalone server.js binds to 0.0.0.0; Cloud Run sets PORT automatically.
CMD ["node", "--import", "./check-runtime.mjs", "server.js"]
