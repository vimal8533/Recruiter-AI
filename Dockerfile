FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update && apt-get install -y python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci

COPY . .

ENV VITE_API_BASE_URL=/api

RUN npm run build

RUN mkdir -p /var/data/uploads/resumes

ENV NODE_ENV=production
ENV PORT=5000
ENV SERVE_FRONTEND=true
ENV DB_PATH=/var/data/recruiter-ai.db
ENV RESUME_UPLOAD_DIR=/var/data/uploads/resumes

EXPOSE 5000

CMD ["npm", "start"]