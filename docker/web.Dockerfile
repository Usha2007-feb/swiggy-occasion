FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN pnpm install --filter @swiggy-occasion/shared --filter @swiggy-occasion/web --frozen-lockfile

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
RUN node -e "const u = new URL(process.env.NEXT_PUBLIC_API_URL); if (u.origin + '/api/v1' !== process.env.NEXT_PUBLIC_API_URL || !(u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost','127.0.0.1'].includes(u.hostname)))) throw Error('Set NEXT_PUBLIC_API_URL to the public HTTPS API base ending in /api/v1')"
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @swiggy-occasion/shared build \
 && pnpm --filter @swiggy-occasion/web build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app/apps/web/public ./apps/web/public
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
