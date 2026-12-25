FROM node:20-bookworm-slim AS build
WORKDIR /app

# OpenSSL, so Prisma fetches its engines for OpenSSL 3 while installing, which is what the runtime
# image has. Without it Prisma prepared its migration engine for OpenSSL 1.1 here, and every fresh
# container downloaded the right one at start-up: start-up depended on Prisma's download site, and
# it fails outright now that the app can't write to its own files (see the runtime stage).
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
COPY prisma ./prisma/
# `npm ci` runs postinstall, which now calls scripts/prisma-generate-if-needed.cjs.
# Copy that helper before install so Docker builds do not fail on a missing file.
COPY scripts/prisma-generate-if-needed.cjs ./scripts/prisma-generate-if-needed.cjs
# The lockfile was made with --legacy-peer-deps, so it has to be installed that way
# too. Without the flag npm adds about 80 peer packages nobody asked for.
RUN npm ci --legacy-peer-deps
# Generate Prisma client after npm ci (reads prisma/schema.prisma).
RUN ./node_modules/.bin/prisma generate

COPY . .
RUN npm run build && ./node_modules/.bin/prisma generate && npm prune --omit=dev --legacy-peer-deps --ignore-scripts

FROM node:20-bookworm-slim AS runtime
WORKDIR /app

# These defaults match the bundled OCR runtime inside the container. Compose or
# `docker run -e ...` can override them when operators mount a custom OCR stack.
ENV NODE_ENV=production
ENV PORT=27015
ENV HOST=0.0.0.0
ENV HOME=/home/node
ENV OCR_PYTHON_BIN=/opt/ocr-venv/bin/python
ENV PADDLE_HOME=/app/.paddleocr
ENV PADDLE_PDX_MODEL_SOURCE=BOS
ENV PATH=/opt/ocr-venv/bin:${PATH}

# openssl is listed rather than left to arrive with the Python packages: Prisma's engines in this image
# are built for OpenSSL 3 (see the build stage), and with read-only code it can't fetch others.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends openssl python3 python3-pip python3-venv libglib2.0-0 libgl1 libgomp1 libsm6 libxext6 libxrender1 \
	&& python3 -m venv /opt/ocr-venv \
	&& /opt/ocr-venv/bin/pip install --no-cache-dir --upgrade pip setuptools wheel \
	&& /opt/ocr-venv/bin/pip install --no-cache-dir paddlepaddle==3.2.0 -i https://www.paddlepaddle.org.cn/packages/stable/cpu/ \
	&& /opt/ocr-venv/bin/pip install --no-cache-dir paddleocr==3.2.0 \
	&& rm -rf /var/lib/apt/lists/*

# Where DEBUG_LOGGING writes (server/debugLogger.js). Set after the OCR install so changing it
# doesn't throw away that slow layer's cache.
ENV DEBUG_LOG_DIR=/app/logs

# The app runs as `node` and can READ its own code but not change it: the code stays owned by root.
# If anything ever got to run code inside the container, it couldn't quietly rewrite the server
# for next time. The only places in /app it may write are the uploads, the OCR model cache and
# the debug logs (DEBUG_LOG_DIR); everything else it writes goes to /tmp or its home folder.
RUN mkdir -p /app/uploads /app/.paddleocr /app/logs /home/node/.paddlex \
	&& chown -R node:node /app/uploads /app/.paddleocr /app/logs /home/node

COPY --from=build /app/package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.js ./server.js
COPY --from=build /app/server ./server
COPY --from=build /app/prisma ./prisma
COPY docker-entrypoint.sh ./docker-entrypoint.sh

RUN chmod 755 /app/docker-entrypoint.sh

USER node

# Preload the runtime OCR model cache during the image build so the first user
# upload does not trigger large downloads in production.
RUN "$OCR_PYTHON_BIN" /app/server/ocrRunner.py --self-check

EXPOSE 27015

# The server.js boot sequence automatically:
#   1. Creates the database if it does not exist.
#   2. Runs `prisma migrate deploy` (production) to apply committed migrations.
# No separate migration step is required — just start the server.
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "server.js"]