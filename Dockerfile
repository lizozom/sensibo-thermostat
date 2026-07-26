# --- build stage ---
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build

# --- runtime stage ---
FROM node:22-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# dist is a single bundled file — no node_modules needed at runtime.
COPY --from=build /app/dist ./dist
USER node
CMD ["node", "dist/index.cjs"]
