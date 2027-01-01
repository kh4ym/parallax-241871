FROM node:22-bookworm-slim AS build
WORKDIR /opt/parallax
COPY package*.json ./
RUN npm ci --ignore-scripts && npm rebuild esbuild
COPY . .
RUN npm run build && npm run test:unit && npm prune --omit=dev --ignore-scripts
FROM node:22-bookworm-slim
ARG RELEASE=local
ENV NODE_ENV=production HOST=0.0.0.0 RELEASE=$RELEASE
LABEL org.opencontainers.image.revision=$RELEASE
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/lib/node_modules/corepack /usr/local/bin/corepack
WORKDIR /opt/parallax
COPY --from=build /opt/parallax/node_modules node_modules
COPY --from=build /opt/parallax/dist dist
COPY --from=build /opt/parallax/public public
COPY data data
USER node
EXPOSE 3000
CMD ["node","dist/main.js"]
