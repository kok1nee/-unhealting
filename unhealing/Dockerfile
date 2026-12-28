FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates python3 python3-pil fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --include=dev
COPY prisma ./prisma
COPY tsconfig*.json ./
COPY src ./src
COPY assets/social ./assets/social
COPY assets/panels ./assets/panels
COPY assets/welcome ./assets/welcome
COPY assets/dashboard ./assets/dashboard
RUN printf %s '{"displayName":"Build check","username":"test","server":"UNHEALING","count":1}' | python3 -I assets/welcome/render.py > /tmp/welcome-check.gif && test -s /tmp/welcome-check.gif && rm /tmp/welcome-check.gif
RUN python3 -I assets/welcome/test-cat-render.py
COPY lavalink/nodes.json ./lavalink/nodes.json
RUN npm run build && npm prune --omit=dev
# Applies pending migrations, then starts the bot.
CMD ["npm", "start"]
