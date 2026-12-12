FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY prisma ./prisma
COPY prisma7.config.ts tsconfig.json ./
COPY src ./src
COPY scripts ./scripts

RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" \
    npx prisma generate

RUN npm run build

ENV NODE_ENV=production

USER node

EXPOSE 3000

CMD ["node", "dist/server.js"]