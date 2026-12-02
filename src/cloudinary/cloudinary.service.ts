import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { Readable } from 'stream';

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  constructor(private configService: ConfigService) {
    cloudinary.config({
      cloud_name: this.configService.get<string>('CLOUDINARY_CLOUD_NAME'),
      api_key: this.configService.get<string>('CLOUDINARY_API_KEY'),
      api_secret: this.configService.get<string>('CLOUDINARY_API_SECRET'),
    });
  }

  async uploadImage(
    file: Express.Multer.File,
    folder: string = 'netah',
  ): Promise<{ url: string; publicId: string }> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder,
          resource_type: 'image',
          transformation: [
            { width: 1000, height: 1000, crop: 'limit' },
            { quality: 'auto' },
          ],
        },
        (error, result) => {
          if (error || !result) {
            this.logger.error('Cloudinary upload failed', error);
            return reject(error || new Error('Upload failed'));
          }
          resolve({
            url: result.secure_url,
            publicId: result.public_id,
          });
        },
      );

      const readableStream = new Readable();
      readableStream.push(file.buffer);
      readableStream.push(null);
      readableStream.pipe(uploadStream);
    });
  }

  async deleteImage(publicId: string): Promise<void> {
    try {
      await cloudinary.uploader.destroy(publicId);
      this.logger.log(`Deleted image: ${publicId}`);
    } catch (error) {
      this.logger.error('Failed to delete image', error);
    }
  }

  /**
   * Upload a file as `authenticated` (not publicly reachable). Reads must go
   * through signedDownloadUrl().
   */
  async uploadPrivate(
    file: Express.Multer.File,
    folder: string,
  ): Promise<{
    key: string;
    resourceType: 'image' | 'video' | 'raw';
    format?: string;
  }> {
    const resourceType = file.mimetype.startsWith('video/')
      ? 'video'
      : file.mimetype.startsWith('image/')
        ? 'image'
        : 'raw';
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder, resource_type: resourceType, type: 'authenticated' },
        (error, result) => {
          if (error || !result) {
            this.logger.error('Cloudinary private upload failed', error);
            return reject(error || new Error('Upload failed'));
          }
          resolve({
            key: result.public_id,
            resourceType,
            format: result.format,
          });
        },
      );
      const readable = new Readable();
      readable.push(file.buffer);
      readable.push(null);
      readable.pipe(stream);
    });
  }

  /** Short-lived signed download URL for a privately stored asset. */
  signedDownloadUrl(
    key: string,
    resourceType: 'image' | 'video' | 'raw',
    format: string | undefined,
    ttlSeconds: number,
  ): string {
    return cloudinary.utils.private_download_url(key, format ?? '', {
      resource_type: resourceType,
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
    });
  }

  async deletePrivate(
    key: string,
    resourceType: 'image' | 'video' | 'raw',
  ): Promise<void> {
    try {
      await cloudinary.uploader.destroy(key, {
        resource_type: resourceType,
        type: 'authenticated',
      });
    } catch (error) {
      this.logger.error('Failed to delete private asset', error);
    }
  }
}
