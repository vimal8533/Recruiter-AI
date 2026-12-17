FROM node:20-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

RUN mkdir -p /var/data/uploads/resumes

ENV NODE_ENV=production
ENV PORT=5000
ENV SERVE_FRONTEND=true
ENV VITE_API_BASE_URL=/api
ENV DB_PATH=/var/data/recruiter-ai.db
ENV RESUME_UPLOAD_DIR=/var/data/uploads/resumes

EXPOSE 5000

CMD ["npm", "start"]
