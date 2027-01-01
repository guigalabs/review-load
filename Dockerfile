FROM node:22-slim
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
RUN mkdir data && chown node data
USER node
CMD ["node_modules/.bin/tsx", "--disable-warning=ExperimentalWarning", "src/main.ts"]
