FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
COPY backend/package*.json backend/
COPY packages/shared/package*.json packages/shared/
RUN npm ci
COPY packages/shared packages/shared
COPY backend backend
RUN npm run --workspace @ae-global/shared build && npm run --workspace @ae-global/backend build
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build /app/backend/package.json ./backend/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
CMD ["node", "backend/dist/server.js"]
