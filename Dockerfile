# Stage 1: install everything and build the React app.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: runtime image with server dependencies only.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev --workspace server
COPY server server
COPY db db
COPY --from=build /app/client/dist client/dist
USER node
EXPOSE 4000
CMD ["sh", "-c", "node server/scripts/migrate.js && node server/src/index.js"]
