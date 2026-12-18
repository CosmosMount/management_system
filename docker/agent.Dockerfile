FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci
COPY tsconfig.json tsconfig.scripts.json ./
COPY lib ./lib
COPY scripts ./scripts
ENV NODE_ENV=production
USER node
CMD ["npm", "run", "agent:runtime"]
