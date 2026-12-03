import 'dotenv/config';
import path from 'node:path';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  appBaseUrl: string;
  mongodbUri: string;
  redisUrl: string;
  jwtSecret: string;
  downloadSecret: string;
  inboundSecret: string;
  adminKey: string;
  allowSimulated: boolean;
  trustedAuthservId: string;
  inboundAliasDomain: string;
  storageDir: string;
  r2: {
    accountId: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucketName: string;
    endpoint: string;
  };
}

export function loadConfig(): AppConfig {
  return {
    port: Number(process.env.PORT ?? 3000),
    nodeEnv: process.env.NODE_ENV ?? 'development',
    appBaseUrl: process.env.APP_BASE_URL ?? 'http://localhost:3000',
    mongodbUri: process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/celebrare',
    redisUrl: process.env.REDIS_URL ?? '',
    jwtSecret: process.env.JWT_SECRET ?? 'celebrare-dev-jwt-secret-change-in-production',
    downloadSecret: process.env.DOWNLOAD_SECRET ?? 'celebrare-dev-download-secret-change-in-production',
    inboundSecret: process.env.INBOUND_SECRET ?? 'dev-secret',
    adminKey: process.env.ADMIN_KEY ?? 'dev-admin',
    allowSimulated: process.env.ALLOW_SIMULATED !== 'false' && (process.env.ALLOW_SIMULATED === 'true' || process.env.NODE_ENV !== 'production'),
    trustedAuthservId: (process.env.TRUSTED_AUTHSERV_ID ?? '').trim().toLowerCase(),
    inboundAliasDomain: (process.env.INBOUND_ALIAS_DOMAIN ?? 'inbound.celebrare.in').trim().toLowerCase(),
    storageDir: path.resolve(process.cwd(), 'storage'),
    r2: {
      accountId: process.env.R2_ACCOUNT_ID ?? '',
      accessKeyId: process.env.R2_ACCESS_KEY_ID ?? '',
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? '',
      bucketName: process.env.R2_BUCKET_NAME ?? '',
      endpoint: process.env.R2_ENDPOINT ?? '',
    },
  };
}

