import { z } from 'zod';

export const mobile = z
  .string()
  .transform((v) => v.replace(/[\s-]/g, '').replace(/^(\+91|91(?=\d{10}$)|0(?=\d{10}$))/, ''))
  .pipe(z.string().regex(/^[6-9]\d{9}$/, 'must be a 10-digit Indian mobile number'));

export const password = z.string().min(10, 'must be at least 10 characters').max(128);
export const email = z.string().trim().toLowerCase().pipe(z.email().max(200));
export const stateCode = z.string().regex(/^\d{2}$/, 'must be the 2-digit GST state code');
export const gstin = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(z.string().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'is not a valid GSTIN format'));
export const code = z
  .string()
  .trim()
  .toUpperCase()
  .pipe(z.string().regex(/^[A-Z0-9_-]{1,20}$/, 'letters, numbers, - or _ only'));
export const required = (max: number) => z.string().trim().min(1, 'is required').max(max);
