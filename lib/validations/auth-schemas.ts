// lib/validations/auth-schemas.ts
import * as z from 'zod';
import { normalizeEmail } from '@/lib/email-address';

// Same strict single-address rule as the server: no angle brackets,
// lists, semicolons or quotes that parsers could disagree about.
const strictEmail = () =>
  z.string().min(1, 'Email is required')
    .refine((value) => normalizeEmail(value) !== null, 'Invalid email format')
    .transform((value) => normalizeEmail(value) as string);

// Signup schema. No password here: the mailbox owner sets it during
// first email verification (pre-hijacking defence).
export const signupSchema = z.object({
  name: z
    .string()
    .min(1, 'Name is required')
    .min(2, 'Name must be at least 2 characters').trim(),
  email: strictEmail(),
});

export type SignupFormData = z.infer<typeof signupSchema>;

// Login schema (password mode)
export const loginPasswordSchema = z.object({
  email: strictEmail(),
  password: z
    .string()
    .min(1, 'Password is required'),
  rememberMe: z.boolean().default(false),
});

export type LoginPasswordFormData = z.input<typeof loginPasswordSchema>;

// Login schema (OTP request)
export const loginOTPRequestSchema = z.object({
  email: strictEmail(),
});

export type LoginOTPRequestFormData = z.infer<typeof loginOTPRequestSchema>;

// Login schema (OTP verify)
export const loginOTPVerifySchema = z.object({
  email: strictEmail(),
  otp: z
    .string()
    .min(1, 'OTP is required')
    .regex(/^\d{6}$/, 'OTP must be 6 digits'),
  rememberMe: z.boolean().default(false),
});

export type LoginOTPVerifyFormData = z.input<typeof loginOTPVerifySchema>;

// Forgot password schema
export const forgotPasswordSchema = z.object({
  email: strictEmail(),
});

export type ForgotPasswordFormData = z.infer<typeof forgotPasswordSchema>;

// Reset password schema
export const resetPasswordSchema = z.object({
  newPassword: z
    .string()
    .min(1, 'Password is required')
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number'),
  confirmPassword: z
    .string()
    .min(1, 'Please confirm your password'),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword'],
});

export type ResetPasswordFormData = z.infer<typeof resetPasswordSchema>;
