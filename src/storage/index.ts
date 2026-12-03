import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { AppConfig } from '../config.js';

export interface SignedDownloadResult {
  url: string;
  expiresAt: number;
  provider: 'r2' | 'local-signed';
}

export interface StorageService {
  provider: 'r2' | 'local';
  putObject(key: string, body: Buffer, contentType: string): Promise<void>;
  getLocalFile(key: string): Promise<Buffer | null>;
  createSignedDownloadUrl(params: {
    storageKey: string;
    filename: string;
    requestId: string;
    photoId: string;
    ttlSeconds?: number;
  }): Promise<SignedDownloadResult>;
  verifyLocalDownloadToken(token: string): { requestId: string; photoId: string; storageKey: string; filename: string } | null;
}

export function createStorageService(config: AppConfig): StorageService {
  const useR2 = Boolean(
    config.r2.accessKeyId && config.r2.secretAccessKey && config.r2.bucketName && (config.r2.endpoint || config.r2.accountId)
  );

  const s3Client = useR2
    ? new S3Client({
        region: 'auto',
        endpoint: config.r2.endpoint || `https://${config.r2.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: config.r2.accessKeyId,
          secretAccessKey: config.r2.secretAccessKey,
        },
      })
    : null;

  const baseDir = config.storageDir;

  function safeLocalPath(key: string): string {
    const clean = key.replace(/^\/+/, '').replace(/\.\./g, '');
    return path.join(baseDir, clean);
  }

  return {
    provider: useR2 ? 'r2' : 'local',

    async putObject(key, body, contentType) {
      if (s3Client) {
        await s3Client.send(
          new PutObjectCommand({
            Bucket: config.r2.bucketName,
            Key: key,
            Body: body,
            ContentType: contentType,
          })
        );
        return;
      }
      const target = safeLocalPath(key);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, body);
    },

    async getLocalFile(key) {
      try {
        return await fs.readFile(safeLocalPath(key));
      } catch {
        return null;
      }
    },

    async createSignedDownloadUrl({ storageKey, filename, requestId, photoId, ttlSeconds = 300 }) {
      const expiresAt = Date.now() + ttlSeconds * 1000;
      if (s3Client) {
        const cmd = new GetObjectCommand({
          Bucket: config.r2.bucketName,
          Key: storageKey,
          ResponseContentDisposition: `attachment; filename="${filename.replace(/"/g, '')}"`,
        });
        const url = await getSignedUrl(s3Client, cmd, { expiresIn: ttlSeconds });
        return { url, expiresAt, provider: 'r2' };
      }

      const payload = Buffer.from(
        JSON.stringify({ requestId, photoId, storageKey, filename, exp: expiresAt })
      ).toString('base64url');
      const sig = crypto
        .createHmac('sha256', config.downloadSecret)
        .update(payload)
        .digest('base64url');
      const token = `${payload}.${sig}`;
      return {
        url: `/api/download/file/${token}`,
        expiresAt,
        provider: 'local-signed',
      };
    },

    verifyLocalDownloadToken(token: string) {
      const parts = token.split('.');
      if (parts.length !== 2) return null;
      const [payload, sig] = parts;
      const expected = crypto
        .createHmac('sha256', config.downloadSecret)
        .update(payload)
        .digest('base64url');
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
          requestId: string;
          photoId: string;
          storageKey: string;
          filename: string;
          exp: number;
        };
        if (!data.exp || Date.now() > data.exp) return null;
        return data;
      } catch {
        return null;
      }
    },
  };
}

