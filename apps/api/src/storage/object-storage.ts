import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { S3Config } from "../config.ts";

export interface StoredObject {
  readonly body: Buffer;
  readonly contentType: string;
}

export interface ObjectStorage {
  ensureBucket(): Promise<void>;
  putObject(input: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<void>;
  getObject(key: string): Promise<StoredObject | null>;
  deleteObject(key: string): Promise<void>;
}

export class S3ObjectStorage implements ObjectStorage {
  readonly #client: S3Client;
  readonly #bucket: string;
  #bucketReady = false;

  constructor(config: S3Config) {
    this.#bucket = config.bucket;
    this.#client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
    });
  }

  async ensureBucket(): Promise<void> {
    if (this.#bucketReady) return;
    try {
      await this.#client.send(new HeadBucketCommand({ Bucket: this.#bucket }));
      this.#bucketReady = true;
    } catch {
      try {
        await this.#client.send(
          new CreateBucketCommand({ Bucket: this.#bucket }),
        );
      } catch (createError) {
        const name = (createError as { name?: string })?.name;
        if (
          name !== "BucketAlreadyOwnedByYou" &&
          name !== "BucketAlreadyExists"
        ) {
          throw createError;
        }
      }
      this.#bucketReady = true;
    }
  }

  async putObject(input: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<void> {
    await this.ensureBucket();
    await this.#client.send(
      new PutObjectCommand({
        Bucket: this.#bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
      }),
    );
  }

  async getObject(key: string): Promise<StoredObject | null> {
    try {
      const response = await this.#client.send(
        new GetObjectCommand({
          Bucket: this.#bucket,
          Key: key,
        }),
      );
      if (!response.Body) return null;
      const bytes = await response.Body.transformToByteArray();
      return {
        body: Buffer.from(bytes),
        contentType: response.ContentType ?? "application/octet-stream",
      };
    } catch (error) {
      const status = error as {
        $metadata?: { httpStatusCode?: number };
        name?: string;
      };
      if (
        status.name === "NoSuchKey" ||
        status.$metadata?.httpStatusCode === 404
      ) {
        return null;
      }
      throw error;
    }
  }

  async deleteObject(key: string): Promise<void> {
    await this.#client.send(
      new DeleteObjectCommand({
        Bucket: this.#bucket,
        Key: key,
      }),
    );
  }
}

export class InMemoryObjectStorage implements ObjectStorage {
  readonly #objects = new Map<string, StoredObject>();

  async ensureBucket(): Promise<void> {
    // No-op for in-memory storage.
  }

  async putObject(input: {
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<void> {
    this.#objects.set(input.key, {
      body: Buffer.from(input.body),
      contentType: input.contentType,
    });
  }

  async getObject(key: string): Promise<StoredObject | null> {
    const item = this.#objects.get(key);
    if (!item) return null;
    return {
      body: Buffer.from(item.body),
      contentType: item.contentType,
    };
  }

  async deleteObject(key: string): Promise<void> {
    this.#objects.delete(key);
  }
}
