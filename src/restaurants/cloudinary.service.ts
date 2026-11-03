import { Injectable, Logger } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { envs } from '../config/envs.js';

export interface UploadedRestaurantImage {
  secureUrl: string;
  publicId: string;
}

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  constructor() {
    cloudinary.config({
      cloud_name: envs.CLOUDINARY_CLOUD_NAME,
      api_key: envs.CLOUDINARY_API_KEY,
      api_secret: envs.CLOUDINARY_API_SECRET,
      secure: true,
    });
  }

  async uploadRestaurantImage(
    restaurantId: string,
    image: Buffer,
  ): Promise<UploadedRestaurantImage> {
    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: `ristio/restaurants/${restaurantId}`,
          resource_type: 'image',
          overwrite: false,
          unique_filename: true,
        },
        (error, result) => {
          if (error || !result?.secure_url || !result.public_id) {
            reject(error ?? new Error('Cloudinary did not return image data.'));
            return;
          }

          resolve({
            secureUrl: result.secure_url,
            publicId: result.public_id,
          });
        },
      );

      uploadStream.end(image);
    });
  }

  async uploadProductImage(
    restaurantId: string,
    image: Buffer,
  ): Promise<UploadedRestaurantImage> {
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `ristio/restaurants/${restaurantId}/products`,
          resource_type: 'image',
          overwrite: false,
          unique_filename: true,
        },
        (error, result) => {
          if (error || !result?.secure_url || !result.public_id)
            return reject(
              error ?? new Error('Cloudinary did not return image data.'),
            );
          resolve({ secureUrl: result.secure_url, publicId: result.public_id });
        },
      );
      stream.end(image);
    });
  }

  async removeRestaurantImage(
    restaurantId: string,
    publicId: string,
  ): Promise<boolean> {
    if (!this.belongsToRestaurant(restaurantId, publicId)) {
      this.logger.warn(
        'Refused to remove an image outside the restaurant folder.',
      );
      return false;
    }

    try {
      const result = await cloudinary.uploader.destroy(publicId, {
        resource_type: 'image',
        invalidate: true,
      });

      const removed = result.result === 'ok' || result.result === 'not found';
      if (!removed) {
        this.logger.warn(
          'Cloudinary did not confirm restaurant image deletion.',
        );
      }

      return removed;
    } catch {
      this.logger.warn('Unable to remove an orphaned restaurant image.');
      return false;
    }
  }

  private belongsToRestaurant(restaurantId: string, publicId: string): boolean {
    return publicId.startsWith(`ristio/restaurants/${restaurantId}/`);
  }
}
