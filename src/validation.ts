import { BadRequestException } from '@nestjs/common';
import { isValidObjectId } from 'mongoose';

export function requireString(value: unknown, field: string, maxLength = 80): string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    throw new BadRequestException(`Campo inválido: ${field}`);
  }
  return value.trim();
}

export function optionalString(value: unknown, field: string, maxLength = 80): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return requireString(value, field, maxLength);
}

export function requireObjectId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isValidObjectId(value)) {
    throw new BadRequestException(`Campo inválido: ${field}`);
  }
  return value;
}

export function requireStringArray(value: unknown, field: string, maxItems = 20): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > maxItems) {
    throw new BadRequestException(`Campo inválido: ${field}`);
  }
  return value.map((item) => requireString(item, field));
}

export function requireDate(value: unknown, field: string): Date {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new BadRequestException(`Campo inválido: ${field}`);
  }
  const date = new Date(value);
  if (isNaN(date.getTime())) {
    throw new BadRequestException(`Campo inválido: ${field}`);
  }
  return date;
}

export function optionalImageUrl(value: unknown): string | undefined {
  const url = optionalString(value, 'image', 500);
  if (url === undefined) return undefined;
  if (!/^https:\/\//i.test(url)) {
    throw new BadRequestException('Campo inválido: image');
  }
  return url;
}
